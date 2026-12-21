import {fileURLToPath} from "node:url";
import { copyFile, mkdir, readFile, readdir, unlink, writeFile } from "node:fs/promises";
import { build } from "esbuild";

const dist = new URL("../dist/", import.meta.url);
await mkdir(dist, { recursive: true });

// Remove legacy V1 or Go runtime artifacts so dist stays clean and minimal.
for (const name of await readdir(dist)) {
  if (
    name === "model.weights.bin" ||
    name === "domprep.wasm" ||
    name === "wasm_exec.cjs" ||
    /^domprep-(?:darwin|linux|win32)-[a-z0-9]+$/u.test(name)
  ) {
    await unlink(new URL(name, dist));
  }
}

await build({
  entryPoints: [fileURLToPath(new URL("../src/index.js", import.meta.url))],
  outfile: fileURLToPath(new URL("index.js", dist)),
  bundle: true,
  minify: true,
  platform: "node",
  format: "esm",
  target: "node20",
  legalComments: "none",
});

await Promise.all([
  copyFile(
    new URL("../src/v2-model.weights.bin", import.meta.url),
    new URL("v2-model.weights.bin", dist)
  ),
  copyFile(
    new URL("../src/index.d.ts", import.meta.url),
    new URL("index.d.ts", dist)
  ),
]);

const bundledPackages = ["htmlparser2", "entities", "domhandler", "domutils", "domelementtype"];
const notices = [];
for (const name of bundledPackages) {
  const base = new URL(`../node_modules/${name}/`, import.meta.url);
  let metadata;
  try {
    metadata = JSON.parse(await readFile(new URL("package.json", base), "utf8"));
  } catch {
    continue;
  }
  let licenseText = "";
  for (const filename of ["LICENSE", "LICENSE.txt"]) {
    try {
      licenseText = await readFile(new URL(filename, base), "utf8");
      break;
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
  }
  notices.push(`${name} ${metadata.version} (${metadata.license})\n${licenseText}`);
}
await writeFile(new URL("THIRD_PARTY_LICENSES.txt", dist), notices.join("\n\n-----\n\n") + "\n");
