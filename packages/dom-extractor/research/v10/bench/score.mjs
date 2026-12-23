import fs from "node:fs";
import assert from "node:assert/strict";
import { plain } from "./compatibility.mjs";
export const words = (s) =>
  String(s || "")
    .normalize("NFKC")
    .toLowerCase()
    .match(/[\p{L}\p{N}]+/gu) || [];
function f1(a, b) {
  let x = words(a),
    y = words(b),
    m = new Map(),
    hit = 0;
  for (let t of x) m.set(t, (m.get(t) || 0) + 1);
  for (let t of y)
    if (m.get(t) > 0) {
      hit++;
      m.set(t, m.get(t) - 1);
    }
  return (2 * hit) / (x.length + y.length || 1);
}
const names = (a) =>
  [
    ...new Set(
      [a]
        .flat()
        .filter(Boolean)
        .flatMap((v) => v.split(/,|;|\s+and\s+|\s+&\s+/i))
        .map((v) => words(v.replace(/^by /i, "")).join(" "))
        .filter(Boolean),
    ),
  ]
    .sort()
    .join("|");

const [file, dir, siteOutput] = process.argv.slice(2);
const read = (path) =>
  fs.readFileSync(path, "utf8").trimEnd().split("\n").map(JSON.parse);
const pages = read(file);
const pct = (a, b) => (b ? Number(((100 * a) / b).toFixed(2)) : null);
const day = (s) => {
  if (!s) return "";
  const iso = String(s).match(/^\d{4}-\d{2}-\d{2}/);
  if (iso) return iso[0];
  const t = Date.parse(s);
  return isNaN(t) ? "" : new Date(t).toISOString().slice(0, 10);
};
const results = {}, sites = {};
for (const name of fs
  .readdirSync(dir)
  .filter((f) => f.endsWith(".jsonl"))
  .sort()) {
  const items = read(dir + "/" + name);
  assert.equal(items.length, pages.length);
  const times = items.map((row) => row[1]).sort((a, b) => a - b);
  const q = (p) => Number(times[Math.ceil(times.length * p) - 1].toFixed(3));
  const counts = {};
  const groups = (sites[name.slice(0, -6)] = Object.create(null));
  let group;
  function add(k, v) {
    let a = (counts[k] ??= [0, 0]);
    a[0] += Number(v);
    a[1]++;
    if (group) {
      const pair = (group[k] ??= [0, 0]);
      pair[0] += Number(v);
      pair[1]++;
    }
  }
  for (const [i, [id, ms, x]] of items.entries()) {
    const ref = pages[i];
    if (siteOutput) {
      assert(ref.site);
      group = (groups[ref.site] ??= {});
    }
    assert.equal(id, ref.id ?? i);
    assert(Number.isFinite(ms) && ms >= 0);
    const [title, author, date, content, text, md] = x || [];
    const body = content ? plain(content, true) : text ?? (md ? plain(md) : "");
    const t = f1(ref.title, title) >= 0.9;
    const a = names(ref.author) === names(author);
    const d = ref.date === day(date);
    const b = f1(ref.body, body) >= 0.9;
    if (ref.title) add("title", t);
    if (ref.author) add("author", a);
    if (ref.date) add("date", d);
    if (ref.body) add("body", b);
    if (ref.title && ref.author && ref.date && ref.body)
      add("all", t && a && d && b);
    if (ref.markdown) {
      add("exact", ref.markdown.trim() === (md || "").trim());
      add("rendered", f1(ref.body, plain(md || "")) >= 0.9);
    }
  }
  results[name.slice(0, -6)] = {
    p50: q(0.5),
    p90: q(0.9),
    p95: q(0.95),
    empty: items.filter((x) => !x[2]).length,
    ...Object.fromEntries(
      Object.entries(counts).map(([k, [n, total]]) => [
        k,
        { correct: n, n: total, pct: pct(n, total) },
      ]),
    ),
  };
}
console.log(JSON.stringify(results, null, 2));
if (siteOutput) fs.writeFileSync(siteOutput, JSON.stringify(sites), {flag: "wx"});
