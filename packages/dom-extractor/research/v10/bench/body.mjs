// Compare two compiled versions on the same offline JSONL input. Each row
// needs html and either a plain body or reference markdown. URL is optional.
// node body.mjs pages.jsonl baseline.mjs candidate.mjs [--pairs]
import { resolve } from "node:path";
import { lines } from "../lines.mjs";
import { plain, tokens, f1Tokens } from "./compatibility.mjs";

const [file, before, after, option] = process.argv.slice(2);
if (!after || (option && option !== "--pairs"))
  throw Error("Expected pages.jsonl baseline.mjs candidate.mjs [--pairs]");
const engines = await Promise.all([before, after].map(path => import(resolve(path))));
function tokenize(text) {
  if (!option) return tokens(text);
  const s = text.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
  return Array.from({ length: s.length - 1 }, (_, i) => s.slice(i, i + 2));
}

for (const format of ["text", "markdown"]) {
  let count = 0, gained = 0, lost = 0, lower = 0, changedMetadata = 0;
  const stats = engines.map(() => ({ f1: 0, passed: 0, empty: 0 }));
  for await (const line of lines(file)) {
    const { html, url, body, markdown } = JSON.parse(line);
    if (typeof (markdown ?? body) !== "string") throw Error("Missing reference body");
    const ref = tokenize(markdown == null ? body : plain(markdown));
    const scores = [], metadata = [];
    for (const [i, engine] of engines.entries()) {
      const r = await engine.extract(html, { url, formats: [format] });
      const value = format === "markdown" ? plain(r.markdown) : r.bodyText || "";
      const predicted = tokenize(value);
      const score = f1Tokens(ref, predicted);
      stats[i].empty += Number(!predicted.length);
      stats[i].passed += Number(score >= 0.9);
      stats[i].f1 += score;
      scores.push(score);
      metadata.push(JSON.stringify([r.title, r.authors, r.publishedAt]));
    }
    if (scores[0] < 0.9 && scores[1] >= 0.9) gained++;
    if (scores[0] >= 0.9 && scores[1] < 0.9) lost++;
    if (scores[1] < scores[0]) lower++;
    if (metadata[0] !== metadata[1]) changedMetadata++;
    count++;
  }
  if (!count) throw Error("No benchmark pages");
  for (const row of stats) row.f1 /= count;
  console.log({ format, count, before: stats[0], after: stats[1],
    gained, lost, lower, changedMetadata });
}
