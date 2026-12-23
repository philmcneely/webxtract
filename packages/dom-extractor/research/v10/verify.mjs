import assert from "node:assert/strict";
import fs from "node:fs";
import { gzipSync } from "node:zlib";
import { lines } from "./lines.mjs";
import * as node from "../../research/v10/build/node.mjs";
import * as browser from "../../research/v10/build/browser.mjs";
for (const target of ["node", "browser"]) {
  const bytes = fs.readFileSync(
    new URL("../../research/v10/build/" + target + ".mjs", import.meta.url),
  );
  assert.ok(gzipSync(bytes, { level: 9 }).length < 100000);
  assert.ok(!bytes.includes("mw-parser-output|letter-body"));
  assert.ok(!bytes.includes("js-article-content"));
}
globalThis.fetch = async () => {
  throw Error("unexpected network");
};
let n = 0;
for (const f of process.argv.slice(2)) {
  for await (const l of lines(f)) {
    const { html, url } = JSON.parse(l);
    const { parseTime: a, ...x } = await node.extract(html, {
      formats: ["text", "markdown", "html"],
      url,
    });
    const { parseTime: b, ...y } = await browser.extract(html, {
      formats: ["text", "markdown", "html"],
      url,
    });
    assert.deepEqual(x, y);
    n++;
  }
}
console.log("Matched documents", n);
const total = ["node", "batch"].reduce(
  (v, k) =>
    v +
    gzipSync(
      fs.readFileSync(
        new URL("../../research/v10/build/" + k + ".mjs", import.meta.url),
      ),
      { level: 9 },
    ).length,
  0,
);
assert.ok(total < 100000);
