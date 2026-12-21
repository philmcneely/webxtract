const fs = require("fs"),
  { getDomain } = require("tldts"),
  { createHash } = require("crypto"),
  { gunzipSync } = require("zlib");
const read = (p) => JSON.parse(fs.readFileSync(p)),
  sha = (v) => createHash("sha256").update(v).digest("hex"),
  hash = (v) => sha("v8-blind-1|" + v),
  host = (s) => getDomain(s, { allowPrivateDomains: false }),
  plan = read("plan.json"),
  reserve = new Set(plan.reserved);
const wc = [],
  andy = [],
  old = [],
  skipped = {};
const save = (name, obj) => fs.writeFileSync(name, JSON.stringify(obj));
const norm = (s) =>
  s
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ");
function add(pool, row) {
  const site = host(row.url);
  if (
    !site ||
    (!row.body?.trim() && !row.authorOnly) ||
    !fs.existsSync(row.path)
  ) {
    skipped[row.src] = (skipped[row.src] || 0) + 1;
    return;
  }
  const data = fs.readFileSync(row.path),
    raw = row.path.endsWith(".gz") ? gunzipSync(data) : data;
  if (!raw.length || raw.length > 10485760) throw Error(row.path);
  const bodyhash = sha(norm(row.body || row.url)),
    sha256 = sha(raw);
  pool.push({ ...row, site, sha256, bodyhash });
}
for (const part of ["dev", "test"]) {
  const folder = "wc/" + part + "/";
  for (const f of fs
    .readdirSync(folder)
    .filter((f) => f.endsWith(".json"))
    .sort()) {
    const v = read(folder + f),
      g = v.ground_truth,
      type = v._internal.page_type.primary;
    if (
      !["article", "documentation"].includes(type) ||
      (part === "test" && type !== "article")
    )
      continue;
    add(wc, {
      src: "wc-" + part,
      id: "wc-" + part + "-" + v.file_id,
      path: folder + f.replace(".json", ".html.gz"),
      url: v.url,
      body: g.main_content,
      author: g.author,
      title: g.title,
      date: g.publish_date,
      type,
      tags: v._internal.page_type.tags,
    });
  }
}
for (const [id, v] of Object.entries(read("andy/labels.json")))
  add(andy, {
    src: "andy",
    id: "andy-" + id,
    path: "andy/" + id + ".html",
    url: v.url,
    body: v.articleBody,
    author: v.authors,
    title: v.title,
    date: v.date,
    type: "article",
  });
for (const row of read("legacy.json")) add(old, row);
const train = [],
  valid = [],
  blind = [],
  used = new Set(),
  sites = new Set(),
  devsites = new Set();
const seen = (r) => used.has(r.sha256) || used.has(r.bodyhash);
const mark = (r) => {
  used.add(r.sha256);
  used.add(r.bodyhash);
};
for (const r of [...old, ...wc.filter((x) => x.src === "wc-dev")]) {
  if (reserve.has(r.site) || seen(r)) continue;
  const isValid =
    r.type === "article" &&
    r.src === "wc-dev" &&
    parseInt(hash("validate" + r.site).slice(0, 8), 16) % 5 === 0;
  const dest = isValid ? valid : train;
  dest.push(r);
  mark(r);
  devsites.add(r.site);
}
const sort = (l) => l.sort((a, b) => hash(a.id).localeCompare(hash(b.id)));
const pools = [
  wc.filter((r) => r.src === "wc-test"),
  andy,
  wc.filter(
    (r) =>
      r.src === "wc-dev" &&
      plan.supplement.includes(r.site) &&
      r.type === "article",
  ),
];
for (const pool of pools)
  for (const r of sort(pool)) {
    if (
      blind.length >= 500 ||
      sites.has(r.site) ||
      !reserve.has(r.site) ||
      seen(r) ||
      devsites.has(r.site)
    )
      continue;
    sites.add(r.site);
    mark(r);
    blind.push(r);
  }
for (const [n, arr] of Object.entries({ train, valid, blind }))
  console.log(
    n,
    arr.length,
    Array.from(new Set(arr.map((x) => x.src))).map((s) => [
      s,
      arr.filter((x) => x.src === s).length,
    ]),
    "uncredited",
    arr.filter((x) => !x.author?.length).length,
    "docs",
    arr.filter((x) => x.type === "documentation").length,
  );
console.log("skipped", skipped, "wc", wc.length, "andy", andy.length);
if (process.argv[2] === "lock") {
  if (
    blind.length !== 500 ||
    ["train", "valid", "blind"].some((s) => fs.existsSync(s + ".json"))
  )
    throw Error("incomplete or already frozen");
  const valsites = new Set(valid.map((x) => x.site));
  for (const n of ["train", "valid", "blind"])
    save(
      n + ".json",
      n === "train"
        ? train.filter((r) => !valsites.has(r.site))
        : n === "blind"
          ? blind
          : valid,
    );
}
