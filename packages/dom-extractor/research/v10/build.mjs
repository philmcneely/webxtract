import fs from "node:fs";
import { brotliCompressSync, gzipSync } from "node:zlib";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { zlibAsync } from "@gfx/zopfli";
import { skipRuns } from "./tokenizer.mjs";
import { specialize, packedWeights, markdownCore } from "./compile.mjs";
import { generate } from "./entities.mjs";

const { version } = JSON.parse(fs.readFileSync(new URL("../../package.json", import.meta.url)));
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
      /^(?:state[A-Z]\w*|state|entityDecoder|decodeTree|emitNamedEntityData|emitNotTerminatedNamedEntity|emitNumericEntity|emitOpenTag|openTagStart|handleInAttributeValue|lowerCaseAttributeNames|lowerCaseTagNames|recognizeSelfClosing|isVoidElement|isTagStartChar|startSpecial|htmlMode|xmlMode|attribs|tagname|buffers|consumed|attrs|classes|readableText|sectionStart|sequenceIndex|currentSequence|startIndex|endIndex|treeIndex|baseState|runConsumed|entityStart|fastForwardTo|bufferOffset|foreignContext|decodeMode|startEntity|isSpecial|attribname|attribvalue|writeIndex|emitCodePoint|onclosetag|ontext|onopentag|onselfclosingtag|onprocessinginstruction|oncomment|oncdata|isHidden|isSrOnly|nodeId|rawMatch|inCode|inForm|findAll|ancestors|descendants|iterElements|charCount|linkCount|spacedText|entityType|pageTitleStripped|ogSiteName|twitterTitle|rawValue|inArticle|inMain|inHeader|inFooter|inNav|inButton|inAside|chromeClassFlags|extractionClassFlags|metaAuthors|metaDates|linkWordCount|jsonldArticles|isModifiedOnly|inRawBlock|inlineQueue|lastToken|inLink|inBlockquote|tokenizer|lexer|pedantic|getRegex|cbs|getSlice|running|inTagName|onattribname|onattribdata|onattribend|onopentagname|ontextentity|onattribentity|oncommentend|oncdatastart|oncdataend|onerror|onend|onattribute|onreset|onparserinit|onopentagend|oncdatasection|onclosetagname|onclosetagend|parent|context|element|stop|auxiliary|order|isRawText|blockId|domDepth|isArticleType|structuredBody|paragraphs|proseLayout|siblingVector|inHead|inTable|tag|ogTitle|ogType|ogUrl|pageTitle|canonicalUrl|isUrl|invisible|jsonld|ancestry|classNames|rawText|isHeading|isTable|isBlock|inList|endTag|startTag|preformatted|semanticBlocks|blockTokens|inlineTokens|startInline|backpedal|emStrongLDelim|emStrongRDelimAst|emStrongRDelimUnd)$/,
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
          b.onLoad({ filter: /[/\\]marked\.esm\.js$/ }, ({ path }) => ({
            contents: markdownCore(fs.readFileSync(path, "utf8")),
          }));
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
