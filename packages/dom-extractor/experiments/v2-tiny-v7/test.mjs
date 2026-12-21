import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { gzipSync } from "node:zlib";
import { extractV2 } from "./tiny.mjs";
import { chooseAuthors } from "./src/selection.js";
test("combined gzip budget", () => {
  const n = ["tiny.bin", "tiny.mjs"].map(
    (file) =>
      gzipSync(readFileSync(new URL(file, import.meta.url)), { level: 9 })
        .length,
  );
  assert.ok(n[0] + n[1] < 100000);
});
test("keep a credited person while excluding high scoring topics", () => {
  const x = new Float32Array(160);
  x[2] = 1;
  x[80 + 4] = 1;
  const names = ["Tae Kim", "#Productivity"].map((name) => ({
    name,
    normKey: name.toLowerCase(),
    blockIndices: [1],
  }));
  assert.deepEqual([...chooseAuthors(names, x, [0.9, 0.95], 0.55)], [0]);
});
test("a high score without credit evidence can return no authors", () => {
  assert.equal(
    chooseAuthors([{ name: "Open Source" }], new Float32Array(80), [0.9], 0.55)
      .size,
    0,
  );
});
test("recover a corroborated person despite a low score", () => {
  const x = new Float32Array(80);
  for (const i of [0, 16, 19]) x[i] = 1;
  assert.deepEqual(
    [...chooseAuthors([{ name: "Tae Kim" }], x, [0.01], 0.55)],
    [0],
  );
});
test("one document, no mutable state across calls", async () => {
  const html =
    '<html><head><title>Testing the article extractor</title></head><body><article><h1>Testing the article extractor</h1><time datetime="2024-03-14">March 14, 2024</time><p>By Ada Lovelace</p>' +
    "<p>We built a new system to run these tests and evaluate the results under load. This is the first published set of results.</p>".repeat(
      12,
    ) +
    "</article></body></html>";
  const a = await extractV2(html);
  assert.equal(a.isArticle, true);
  assert.equal(a.title, "Testing the article extractor");
  assert.ok(a.bodyText.includes("under load"));
  await extractV2("<nav>Back</nav>");
  assert.deepEqual(await extractV2(html), a);
  await assert.rejects(extractV2(""));
});
import { refine } from "./src/refine.js";
test("a shared byline keeps both people even if metadata credits just one", () => {
  const names = ["Tae Kim", "Alice Park"];
  const f = new Float32Array(160);
  for (const i of [0, 80]) for (const j of [4, 5, 46, 55]) f[i + j] = 1;
  f[24] = 1;
  const ids = refine(
    names.map((name) => ({ name, blockIndices: [0] })),
    f,
    [0.98, 0.91],
    new Set([0]),
    [{ text: "By Tae Kim, Alice Park" }],
    { jsonldArticles: [] },
  );
  assert.deepEqual([...ids], [0, 1]);
});
test("menu items that start with By are not article credits", () => {
  const f = new Float32Array(160);
  for (const i of [0, 80]) for (const j of [41, 46, 56]) f[i + j] = 1;
  const ids = refine(
    ["Genre", "Series"].map((name) => ({ name, blockIndices: [0] })),
    f,
    [0.94, 0.94],
    new Set([0, 1]),
    [{ text: "By Genre By Series", context: { chromeClassFlags: new Set() } }],
    { jsonldArticles: [] },
  );
  assert.equal(ids.size, 0);
});
