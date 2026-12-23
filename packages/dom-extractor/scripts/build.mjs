import { build } from "esbuild";
import { copyFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { gzipSync } from "node:zlib";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";

const base = fileURLToPath(new URL("../", import.meta.url));
const file = path => resolve(base, path);
const { name, version } = JSON.parse(readFileSync(file("package.json")));
mkdirSync(file("dist"), { recursive: true });

// Public checkouts ship the compiled inference bundles. Only maintainers
// rebuilding the model need the private, unspecialized training checkpoint.
if (existsSync(file("research/v10/weights.js"))) {
  await import("../research/v10/build.mjs");
  copyFileSync(file("research/v10/build/node.mjs"), file("dist/index.js"));
  copyFileSync(file("research/v10/build/browser.mjs"), file("../../site/webxtract.browser.mjs"));
}
copyFileSync(file("../../site/webxtract.browser.mjs"), file("dist/browser.js"));
for (const entry of ["index", "browser"]) {
  const path = "dist/" + entry + ".js";
  const js = readFileSync(file(path));
  const bytes = gzipSync(js, { level: 9 }).length;
  if (bytes >= 100000 || !js.includes(name + "-" + version)) {
    throw Error("Rebuild the " + entry + " bundle for " + version + " under 100 KB");
  }
  console.log(path, bytes, "bytes gzipped");
}
await build({
  entryPoints: [file("src/batch.js")],
  outfile: file("dist/batch.js"),
  platform: "node", target: "node20", format: "esm", minify: true,
});
for (const entry of ["index", "batch"]) {
  copyFileSync(file("src/" + entry + ".d.ts"), file("dist/" + entry + ".d.ts"));
}
