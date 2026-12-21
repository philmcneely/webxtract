// Run the frozen v7 model on training or development pages. Export the original
// scores for mining false positives. Never load pages from the blind partition.
import fs from "node:fs";
import path from "node:path";
import { gunzipSync } from "node:zlib";
import { pathToFileURL } from "node:url";
import { createHash } from "node:crypto";
import { geometry } from "../src/geometry.js";
const nm = path.resolve(process.env.V2_MODULES || "node_modules");
const { build } = await import(pathToFileURL(nm + "/esbuild/lib/main.js"));
const entities = fs.existsSync(nm + "/htmlparser2/node_modules/entities")
  ? nm + "/htmlparser2/node_modules/entities"
  : nm + "/entities";
const alias = {
  htmlparser2: nm + "/htmlparser2/dist/esm/Parser.js",
  entitiesDirect: entities + "/dist/esm/decode.js",
};
const fresh = process.env.RETRACE === "1";
const prev = fresh ? "./" : "../v2-tiny-v7/";
fs.mkdirSync("fit", { recursive: true });
fs.copyFileSync(prev + "tiny.bin", "fit/tiny.bin");
await build({
  entryPoints: [prev + "entry.mjs"],
  bundle: true,
  platform: "node",
  format: "esm",
  alias,
  outfile: "fit/trace.mjs",
  plugins: [
    {
      name: "training",
      setup(api) {
        api.onLoad(
          { filter: /v2-tiny-v[78]\/src\/index\.js$/ },
          ({ path: file }) => {
            let s = fs.readFileSync(file, "utf8");
            if (fresh) {
              const at = s.indexOf("  const candBlockIndices");
              if (at < 0) throw Error("v8 source changed");
              return {
                contents: (
                  s.slice(0, at) +
                  `globalThis.collect({blocks,bi,blockProbs,ai,s2Features,authors:[],keptIndices,isArticle,meta}); return {}
}`
                ).replace("if (!isArticle) {", "if(false){"),
                loader: "js",
              };
            }
            if (!s.includes("  const bylineConfidence ="))
              throw Error("v7 source changed");
            s = s.replace("  if (!isArticle) {", "  if (false) {").replace(
              "  const bylineConfidence =",
              `  globalThis.collect({blocks,bi,blockProbs,ai,s2Features,authorProbs,chosen,authors,keptIndices,isArticle,meta})
  const bylineConfidence =`,
            );
            return { contents: s, loader: "js" };
          },
        );
      },
    },
  ],
});
const { extractV2 } = await import("../fit/trace.mjs");
const root = path.resolve(process.argv[2]);
const permit = new Set(["train", "valid", "augment"]);
for (const split of process.argv.slice(3)) {
  if (!permit.has(split)) throw Error("Only development splits allowed");
  const rows = JSON.parse(fs.readFileSync(root + "/" + split + ".json"));
  const old = fresh
    ? fs
        .readFileSync("fit/" + split + ".jsonl", "utf8")
        .trim()
        .split("\n")
    : null;
  const dest = "fit/" + (fresh ? "new-" : "") + split;
  const out = fs.openSync(dest + ".jsonl", "w"),
    bin = fs.openSync(dest + ".f32", "w");
  let j = 0;
  let page, meta;
  globalThis.collect = ({
    blocks,
    bi,
    blockProbs,
    ai,
    s2Features,
    authorProbs,
    chosen,
    authors,
    keptIndices,
    isArticle,
  }) => {
    const write = (a) =>
      fs.writeSync(bin, Buffer.from(a.buffer, a.byteOffset, a.byteLength));
    const body = split !== "augment" && !!page.body;
    if (body) {
      write(bi.blockFeatures);
      write(bi.pageFeatures);
      write(new Float32Array(geometry(blocks).flat()));
    }
    write(s2Features);
    const before = fresh ? JSON.parse(old[j++]) : null;
    if (before && before.id !== page.id) throw Error("order");
    const predictions = new Map(before?.names.map((n) => [n[0], n]));
    meta = {
      body,
      oldA: before?.oldA || authors,
      article: isArticle,
      blocks: body
        ? blocks.map((b, i) => [b.blockId, b.text, blockProbs[i]])
        : [],
      names: ai.candidates.map((a, i) => [
        a.name,
        fresh ? predictions.get(a.name)?.[1] || 0 : authorProbs[i],
        fresh ? predictions.get(a.name)?.[2] || 0 : +chosen.has(i),
        a.blockIndices,
      ]),
      kept: body ? keptIndices : [],
    };
  };
  for (const r of rows) {
    page = r;
    meta = null;
    const raw = fs.readFileSync(path.resolve(root, r.path)),
      b = r.path.endsWith(".gz") ? gunzipSync(raw) : raw;
    if (createHash("sha256").update(b).digest("hex") !== r.sha256)
      throw Error("input changed");
    const y = await extractV2(b.toString(), { url: r.url });
    if (!meta) throw Error("missing trace");
    fs.writeSync(out, JSON.stringify({ id: r.id, ...meta }) + "\n");
  }
  fs.closeSync(out);
  fs.closeSync(bin);
  console.log("collected", split, rows.length);
}
