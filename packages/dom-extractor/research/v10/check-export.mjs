import * as forests from "./forest.js";
import { lines } from "./lines.mjs";
import assert from "node:assert/strict";
const groups = {};
for await (const line of lines(process.argv[2])) {
  const [name, x, ref] = JSON.parse(line),
    prob = forests[name](x);
  assert.ok(Number.isFinite(prob));
  const g = (groups[name] ??= { error: 0, changes: 0, n: 0 });
  g.error += Math.abs(prob - ref);
  g.changes += Number(prob >= 0.5 !== ref >= 0.5);
  g.n++;
}
const names = process.argv[3] === "--page-only" ? ["intent"] : process.argv[3] === "--passage-only" ? ["passage"] :
  ["title", "author", "date", "root", "semantic", "structure", "complete", "passage", "intent"];
assert.deepEqual(Object.keys(groups).sort(), names.sort());
for (const [k, g] of Object.entries(groups)) {
  console.log(
    k,
    g.n,
    "mean absolute difference",
    g.error / g.n,
    "crossed 0.5",
    g.changes,
  );
  assert.ok(g.error / g.n < 0.01);
}
