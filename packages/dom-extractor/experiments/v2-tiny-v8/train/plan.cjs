const fs = require("fs"),
  { getDomain } = require("tldts"),
  { createHash } = require("crypto");
const read = (f) => JSON.parse(fs.readFileSync(f));
const domain = (s) => getDomain(s, { allowPrivateDomains: false }) || s;
if (fs.existsSync("plan.json")) throw Error("Plan exists");
const prior = new Set(read("prior-domains.json"));
const testW = Object.values(read("meta.json").files)
  .filter((f) => f.split === "test" && f.page_type === "article")
  .map((x) => domain(x.domain));
const testA = Object.values(read("andy/labels.json")).map((x) => domain(x.url));
const reserved = new Set([...testW, ...testA].filter((d) => !prior.has(d)));
const hash = (v) =>
  createHash("sha256")
    .update("v8-blind-1|" + v)
    .digest("hex");
const dev = Object.entries(read("meta.json").files)
  .filter(
    ([id, f]) =>
      f.split === "dev" && f.page_type === "article" && Number(id) > 315,
  )
  .map(([id, f]) => domain(f.domain))
  .filter((d) => !prior.has(d) && !reserved.has(d));
const pool = [...new Set(dev)]
  .sort((a, b) => hash(a).localeCompare(hash(b)))
  .slice(0, 550 - reserved.size);
console.log(
  "prior, test W+A, dev reserve",
  prior.size,
  reserved.size,
  pool.length,
);
fs.writeFileSync(
  "plan.json",
  JSON.stringify(
    {
      prior: [...prior],
      reserved: [...reserved, ...pool],
      supplement: pool,
      protocol:
        "One eligible page per registrable domain. WCXB test, then Andy, then reserved WCXB dev by deterministic hash. Up to 500. Require URL, nonempty body, HTML under 10 MiB and no exact hash or duplicate body match. No filtering by author or score. Empty byline = no credit per source. Null date = no date per source. Token F1 >=0.90; author set exact; date day exact.",
    },
    null,
    1,
  ),
);
