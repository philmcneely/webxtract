// Compare the label and the actual returned fields independently of timing.
// node page.mjs pages.jsonl baseline.mjs candidate.mjs
import { resolve } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { lines } from "../lines.mjs";
import { plain, tokens, f1Tokens } from "./compatibility.mjs";

const [file, before, after] = process.argv.slice(2);
if (!after) throw Error("Expected pages.jsonl baseline.mjs candidate.mjs");
const engines = await Promise.all([before, after].map(path => import(resolve(path))));
const counts = engines.map(() => ({ tp: 0, fp: 0, tn: 0, fn: 0, text: 0, markdown: 0 }));
const groups = new Set();
let references = 0, changedBodies = 0, changedMetadata = 0;
for await (const line of lines(file)) {
  const { html, url, article, group, body } = JSON.parse(line);
  if (typeof article !== "boolean" || !group) throw Error("Missing article label or publisher group");
  groups.add(group);
  const ref = article && body ? tokens(body) : null;
  if (ref) references++;
  const labels = [];
  for (const format of ["text", "markdown"]) {
    const bodies = [], metadata = [];
    for (const [i, engine] of engines.entries()) {
      const r = await engine.extract(html, { url, formats: [format] });
      if (format === "text") {
        labels[i] = r.isArticle;
        counts[i][article ? (r.isArticle ? "tp" : "fn") : (r.isArticle ? "fp" : "tn")]++;
      } else if (labels[i] !== r.isArticle) {
        throw Error("Article classification changed between formats");
      }
      const value = format === "text" ? r.bodyText : r.markdown;
      bodies.push(value);
      metadata.push([r.title, r.authors, r.publishedAt]);
      if (ref) {
        const text = format === "text" ? value : plain(value || "");
        counts[i][format] += f1Tokens(ref, tokens(text));
      }
    }
    changedBodies += Number(bodies[0] !== bodies[1]);
    changedMetadata += Number(!isDeepStrictEqual(metadata[0], metadata[1]));
  }
}
for (const row of counts) {
  for (const format of ["text", "markdown"]) {
    row[format] = references ? row[format] / references : null;
  }
}
console.log(JSON.stringify({
  groups: groups.size, references, before: counts[0], after: counts[1],
  changedBodies, changedMetadata,
}));
