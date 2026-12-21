import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { gzipSync, brotliCompressSync } from "node:zlib";
const nm = path.resolve(process.env.V2_MODULES || "node_modules");
const { build } = await import(pathToFileURL(nm + "/esbuild/lib/main.js"));
const entities = fs.existsSync(nm + "/htmlparser2/node_modules/entities")
  ? nm + "/htmlparser2/node_modules/entities"
  : nm + "/entities";
const alias = {
  htmlparser2: nm + "/htmlparser2/dist/esm/Parser.js",
  entitiesDirect: entities + "/dist/esm/decode.js",
};
const built = await build({
  entryPoints: ["entry.mjs"],
  bundle: true,
  mangleProps:
    /^(?:sectionStart|sequenceIndex|currentSequence|startIndex|endIndex|treeIndex|baseState|runConsumed|entityStart|fastForwardTo|bufferOffset|foreignContext|decodeMode|startEntity|isSpecial|attribname|attribvalue|writeIndex|emitCodePoint|onclosetag|ontext|onopentag|onattrib|onselfclosingtag|onprocessinginstruction|oncomment|oncdata|tokenizer|isHidden|isSrOnly|nodeId|blockIdx|rawMatch|inCode|inForm|findAll|ancestry|candidates|ancestors|descendants|iterElements|charCount|linkCount|overallLinkWordRatio|normKey|nameQuality|contextFlags|spacedText|displayRank|formatKind|fullmatch|filteredChunks|entityType|canonicalUrl|pageTitleStripped|ogSiteName|twitterTitle|rawValue|sourceKey|structuredBody|visible(?:In|Is|Mentions)|block(?:Features|InCard|IsProse|NodeIds|TextTokens)|dateBlockIndices|pageFeatures|nameTokens|nearProseEnd|is(?:Ambiguous|ArticleType|EpochMs|FirstHeading|InsideLink|LinkToHome|ModifiedOnly|PressDateline|TextlessTime)|rawExamples|timeTagCount|totalVisibleWords|matchesUrlDate|nodeToBlockIdx|bestHeadingIdx|contextTokens|has[A-NP-Z]|had[A-Z]|in(?:Article|Main|Meta|Header|Footer|Nav|Related|Jsonld|Twitter|Button|Repeated|Avatar|Heading|Head|Address|Comment|Time|Editors|Aside|Body)|seen(?:In|Visible)|jsonld|best(?:Heading|Title|Tag)|before(?:Title|Main)|after(?:Title|Main)|min(?:Abs|Prose|Dist|Rel|Dom)|max(?:Group|Contiguous)|prose(?:Start|End)|chromeClass|extractionClass|meta(?:Authors|InHead|Dates)|blockIndices|wordCount|linkWordCount|visibleSightings|is(?:OrgLike|CategoryOrTagHref|PureSecondaryRoleCard))/,
  alias,
  platform: "node",
  target: "node20",
  format: "esm",
  charset: "utf8",
  minify: true,
  write: false,
  legalComments: "none",
});
fs.writeFileSync("tiny.mjs", built.outputFiles[0].contents);
function size(f) {
  const b = fs.readFileSync(f);
  return [
    b.length,
    gzipSync(b, { level: 9 }).length,
    brotliCompressSync(b).length,
  ];
}
const a = size("tiny.mjs"),
  b = size("tiny.bin");
console.log(
  "raw, gzip, brotli",
  a.map((x, i) => x + b[i]),
);
