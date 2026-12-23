// Use the very same feature code at train and inference time.
import { reference } from "./reference.mjs";
import { resolve } from "node:path";
import { lines } from "./lines.mjs";

const words = (s) =>
  String(s || "")
    .normalize("NFKC")
    .toLowerCase()
    .match(/[\p{L}\p{N}]+/gu) || [];
const { features, key } = await reference("features.js");
const stream = lines(process.argv[2]);
const counts = {};
const teacher = process.argv[3] && (await import(resolve(process.argv[3])));
function emit(group, x, y, w = 1) {
  if (
    !Number.isFinite(y) ||
    !Number.isFinite(w) ||
    x.some((v) => !Number.isFinite(v))
  )
    throw Error(group + " invalid row");
  counts[group] = (counts[group] || 0) + 1;
  console.log(JSON.stringify([group, x, y, w]));
}
for await (const line of stream) {
  const y = JSON.parse(line);
  const f = features(y.html, true, y.url);

  if (y.source === "scope") {
    for (const c of f.roots())
      emit("root", c.x, +(c.node.attrs["data-label"] === "1"), 1);
    continue;
  }
  // Only the training job needs the old model. Gather page and block
  // decisions before the renderer projects content to HTML or Markdown.
  if (teacher) {
    const { isArticle: article, bodyBlockIds } = await teacher.extract(y.html, {
      mode: "document",
      url: y.url,
    });
    const ids = new Set(bodyBlockIds);
    emit("complete", f.doc, +!article);
    if (article)
      for (const [i, b] of f.body.entries())
        emit(
          "distill",
          b.x,
          +ids.has(i),
          Math.sqrt(Math.min(16, f.blocks[i].wordCount + 1)),
        );
  }
  const publisher = y.source === "rss";
  const fragment = y.source === "fragment";
  for (const group of ["title", "author", "date"]) {
    let gold = y[group];
    if (group === "author" && typeof gold === "string")
      gold = gold.replace(/^\S+@\S+\s*\((.+)\)$/, "$1");
    if (
      !gold &&
      !(
        group === "author" &&
        gold === null &&
        ["traf", "mozilla", "synthetic"].includes(y.source)
      )
    )
      continue;
    const labels = new Set(
      [gold]
        .flat()
        .filter(Boolean)
        .flatMap((s) =>
          group === "author"
            ? s.replace(/^by /i, "").split(/[,;|]|\s+(?:and|&)\s+/i)
            : [s],
        )
        .map(key),
    );
    // A missing feed alias is not evidence against every visible credit.
    const possible = f[group].some((c) => labels.has(key(c.value)));
    const scale = group === "author" && labels.size && !possible ? 0.22 : 1;
    for (const c of f[group])
      emit(
        group,
        c.x,
        +labels.has(key(c.value)),
        scale *
          (publisher ? 1.65 : 1) *
          (group === "title" && !possible ? 0.1 : 1),
      );
  }
  const ref = words(y.body);
  if (!fragment && ref.length < 35) continue;
  const tokens = new Set(ref);
  const pairs = new Set(ref.slice(1).map((v, i) => ref[i] + " " + v));
  const triples = new Set(
    ref.slice(2).map((v, i) => ref[i] + " " + ref[i + 1] + " " + v),
  );
  const hits = [0],
    lengths = [0];
  const weight = y.source === "traf" ? 0.45 : publisher ? 1.4 : 1;
  for (const b of f.body) {
    const t = words(b.value);
    let n = 0;
    for (let i = 0; i < t.length; i++) {
      if (
        t.length === 1
          ? tokens.has(t[i])
          : (i && pairs.has(t[i - 1] + " " + t[i])) ||
            pairs.has(t[i] + " " + t[i + 1])
      )
        n++;
    }
    // Long unrelated text shares many common word pairs with an article.
    if (t.length >= 6) {
      let tr = 0;
      for (let j = 2; j < t.length; j++)
        if (triples.has(t[j - 2] + " " + t[j - 1] + " " + t[j])) tr++;
      n = (n + (2 * t.length * tr) / (t.length - 2)) / 3;
    }
    hits.push(hits.at(-1) + n);
    lengths.push(lengths.at(-1) + t.length);
    if (t.length)
      emit(
        "body",
        b.x,
        +(n / t.length >= 0.65),
        weight * Math.min(4, Math.sqrt(t.length)),
      );
  }
  if (fragment || hits.at(-1) < 10) continue;
  for (const c of f.roots()) {
    const matched = hits[c.last + 1] - hits[c.first];
    const size = lengths[c.last + 1] - lengths[c.first];
    const f1 = (2 * matched) / (hits.at(-1) + size);
    const intact = f1 >= 0.97;
    emit("root", c.x, +intact, 1 + f1);
  }
}
console.error(counts);
