// Compile an isolated copy of the v5 selector with a training-only output.
// All generated files stay under fit/. The runtime has no training hooks.
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
const nm = path.resolve(process.env.V2_MODULES || "node_modules");
const { build } = await import(pathToFileURL(nm + "/esbuild/lib/main.js"));
const entities = fs.existsSync(nm + "/htmlparser2/node_modules/entities")
  ? nm + "/htmlparser2/node_modules/entities"
  : nm + "/entities";
const alias = {
  htmlparser2: nm + "/htmlparser2/dist/esm/Parser.js",
  entitiesDirect: entities + "/dist/esm/decode.js",
};
const input = path.resolve(process.argv[2]);
const rows = JSON.parse(fs.readFileSync(input));
if (rows.some((r) => r.split !== "train" || !Array.isArray(r.authors)))
  throw Error("Expected labeled training rows");
fs.mkdirSync("fit", { recursive: true });
fs.copyFileSync("tiny.bin", "fit/tiny.bin");
await build({
  entryPoints: ["../v2-tiny-v5/entry.mjs"],
  bundle: true,
  platform: "node",
  target: "node20",
  format: "esm",
  alias,
  outfile: "fit/selector.mjs",
  plugins: [
    {
      name: "candidate-features",
      setup(api) {
        api.onLoad(
          { filter: /v2-tiny-v5\/src\/index\.js$/ },
          ({ path: file }) => {
            const s = fs.readFileSync(file, "utf8"),
              at = s.indexOf("  const bylineConfidence =");
            if (at < 0) throw Error("v5 selector has changed");
            return {
              contents:
                s.slice(0, at) +
                "  return {training:ai.candidates.map((a,i)=>[a.name,authorProbs[i],chosen.has(i),Array.from(s2Features.slice(i*80,i*80+80)),a.blockIndices])}\n}",
              loader: "js",
            };
          },
        );
      },
    },
  ],
});
const { extractV2 } = await import("../fit/selector.mjs");
for (const r of rows) {
  const res = await extractV2(
    fs.readFileSync(path.resolve(path.dirname(input), r.path), "utf8"),
    { url: r.url },
  );
  if (res.isArticle && !res.training) throw Error("Training hook failed");
  r.c = res.training || [];
}
fs.writeFileSync("fit/features.json", JSON.stringify(rows));
