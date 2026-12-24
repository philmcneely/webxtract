import { readFileSync as readManifest } from "node:fs";
const { version } = JSON.parse(readManifest(new URL("../../package.json", import.meta.url)));
import { skipRuns } from "./tokenizer.mjs";
import { zlibAsync } from "@gfx/zopfli";
import { brotliCompressSync } from "node:zlib";

import { specialize, packedWeights } from "./compile.mjs";
import { build } from "esbuild";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import fs from "node:fs";
import { generate } from "./entities.mjs";
const base = fileURLToPath(new URL("../../", import.meta.url));
const output = base + "research/v10/build/";
fs.mkdirSync(output, { recursive: true });
const alias = {
  htmlparser2: base + "node_modules/htmlparser2/dist/esm/Parser.js",
  entitiesDirect: base + "node_modules/entities/dist/esm/decode.js",
};
for (const platform of ["node", "browser"]) {
  const r = await build({
    entryPoints: [base + "research/v10/index.js"],
    platform,
    bundle: true,
    define: { __WEBXTRACT_VERSION__: JSON.stringify("webxtract-" + version) },
    write: false,
    alias,
    format: "esm",
    // Only shorten private parser, tree and feature fields. Keep the public
    // result schema, input attributes and structured metadata intact.
    mangleProps:
      /^(?:state[A-Z]\w*|state|entityDecoder|decodeTree|emitNamedEntityData|emitNotTerminatedNamedEntity|emitNumericEntity|emitOpenTag|openTagStart|handleInAttributeValue|lowerCaseAttributeNames|lowerCaseTagNames|recognizeSelfClosing|isVoidElement|isTagStartChar|startSpecial|htmlMode|xmlMode|attribs|tagname|buffers|consumed|attrs|classes|readableText|sectionStart|sequenceIndex|currentSequence|startIndex|endIndex|treeIndex|baseState|runConsumed|entityStart|fastForwardTo|bufferOffset|foreignContext|decodeMode|startEntity|isSpecial|attribname|attribvalue|writeIndex|emitCodePoint|onclosetag|ontext|onopentag|onattrib|onselfclosingtag|onprocessinginstruction|oncomment|oncdata|isHidden|isSrOnly|nodeId|blockIdx|rawMatch|inCode|inForm|findAll|ancestors|descendants|iterElements|charCount|linkCount|spacedText|entityType|pageTitleStripped|ogSiteName|twitterTitle|rawValue|inArticle|inMain|inHeader|inFooter|inNav|inButton|inAside|chromeClassFlags|extractionClassFlags|metaAuthors|metaDates|linkWordCount|jsonldArticles|isModifiedOnly)$/,
    minify: true,
    charset: "utf8",
    target: "es2022",
    legalComments: "none",
    plugins: [
      specialize,
      skipRuns,
      {
        name: "entities",
        setup(b) {
          const browser = platform === "browser";
          b.onLoad({ filter: /generated[/\\]decode-data-html\.js$/ }, () =>
            generate(browser),
          );
          b.onLoad({ filter: /[/\\]weights\.js$/ }, async () => {
            const raw = packedWeights;
            const encoded = (
              browser
                ? Buffer.from(await zlibAsync(raw, {}))
                : brotliCompressSync(raw)
            ).toString("base64");
            return {
              contents: browser
                ? `const stream=new Response(Uint8Array.from(atob("${encoded}"),c=>c.charCodeAt(0))).body.pipeThrough(new DecompressionStream("deflate"));
               export default new Uint8Array(await new Response(stream).arrayBuffer())`
                : `import {brotliDecompressSync} from "node:zlib";
               export default brotliDecompressSync(Buffer.from("${encoded}","base64"))`,
            };
          });
        },
      },
    ],
  });
  const js = r.outputFiles[0].contents;
  const gzip = gzipSync(js, { level: 9 }).length;
  console.log(platform, js.length, gzip);
  fs.writeFileSync(output + platform + ".mjs", js);
  if (gzip >= 100000) process.exitCode = 1;
}
// Optional Node worker adapter imports the same inlined checkpoint.
const batch = fs
  .readFileSync(base + "src/batch.js", "utf8")
  .replace('"./index.js"', '"./node.mjs"');
const adapter = await build({
  stdin: { contents: batch },
  platform: "node",
  format: "esm",
  minify: true,
  write: false,
});
fs.writeFileSync(output + "batch.mjs", adapter.outputFiles[0].contents);
console.log(
  "worker gzip",
  gzipSync(adapter.outputFiles[0].contents, { level: 9 }).length,
);
for (const target of ["node", "browser"]) {
  fs.copyFileSync(base + "src/index.d.ts", output + target + ".d.mts");
}
fs.writeFileSync(
  output + "batch.d.mts",
  fs
    .readFileSync(base + "src/batch.d.ts", "utf8")
    .replace("./index.js", "./node.mjs"),
);
