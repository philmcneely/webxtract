// Run after packing the release candidate. Only use the development split.
import fs from "node:fs";
import { execFileSync } from "node:child_process";
const run = (...args) =>
  execFileSync(process.execPath, args, {
    stdio: ["ignore", "inherit", "ignore"],
  });
const main = fs.readFileSync("src/index.js", "utf8"),
  builder = fs.readFileSync("build.mjs", "utf8");
const prev = "../../v2-tiny-v7/src/";
const oldBlocks = main.replace(
  '"./selection.js"',
  '"' + prev + 'selection.js"',
);
const oldAuthors =
  'import {chooseAuthors} from "' +
  prev +
  'selection.js";import {refine} from "' +
  prev +
  'refine.js";\n' +
  main
    .replace(
      "const authors = [];",
      "const authors = [];const keep=refine(ai.candidates,s2Features,authorProbs,chooseAuthors(ai.candidates,s2Features,authorProbs,authorThresh),blocks,meta);",
    )
    .replace(/authorProbs\[i\]\s*>=\s*threshold/, "keep.has(i)");
const noGate = main.replace(
  /const threshold\s*=[^;\n]+/,
  "const threshold=authorThresh;",
);
fs.copyFileSync("tiny.bin", "fit/tiny.bin");
for (const [variant, source] of Object.entries({
  oldBlocks,
  oldAuthors,
  noGate,
})) {
  if (source === main) throw Error("source changed");
  console.log(variant);
  fs.writeFileSync("fit/variant.js", source.replaceAll('"./', '"../src/'));
  fs.writeFileSync(
    "fit/variant.mjs",
    fs
      .readFileSync("entry.mjs", "utf8")
      .replace("./src/index.js", "./variant.js")
      .replace("./src/compact.js", "../src/compact.js"),
  );
  fs.writeFileSync(
    "fit/build.mjs",
    builder
      .replace('"entry.mjs"', '"fit/variant.mjs"')
      .replaceAll('"tiny.mjs"', '"fit/tiny.mjs"'),
  );
  run("fit/build.mjs");
  fs.writeFileSync(
    "fit/compare.mjs",
    fs
      .readFileSync("train/run.mjs", "utf8")
      .replace("../tiny.mjs", "./tiny.mjs"),
  );
  run("fit/compare.mjs", process.argv[2], "valid", "fit/" + variant + ".json");
}
