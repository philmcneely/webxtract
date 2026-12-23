import { bylines } from "./author.js";
import { parseHtml, extractBlocks } from "../../src/html-tree.js";
import { extractMetadata } from "../../src/metadata.js";
import { trimPage } from "../../src/prune.js";
import { parseDateString } from "../../src/dates.js";

const clean = (s) => s?.replace(/\s+/g, " ").trim() || "";
export const key = (s) =>
  !s
    ? ""
    : !/[^\x00-\x7f]/.test(s)
      ? s
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, " ")
          .trim()
      : clean(s)
          .normalize("NFKC")
          .toLowerCase()
          .replace(/[^\p{L}\p{N}]+/gu, " ")
          .trim();
const flags = (b) => b.context.extractionClassFlags;
const ratio = (n, d) => n / (d || 1);
function structural(n) {
  const c = n.context;
  return [
    n.depth,
    c.inMain,
    c.inArticle,
    c.inAside,
    c.inNav,
    c.inHeader,
    c.inFooter,
    c.inForm,
    c.chromeClassFlags.size,
    ...[
      "comment",
      "related",
      "sidebar",
      "promo",
      "share",
      "newsletter",
      "social",
      "recommend",
    ].map((k) => c.chromeClassFlags.has(k)),
    c.isHidden,
    c.isSrOnly,
    ...[
      "author",
      "byline",
      "publish",
      "title",
      "post-content",
      "entry-content",
      "article-body",
    ].map((k) => c.extractionClassFlags.has(k)),
  ];
}
// ASCII mismatch is usually clear before the end of long paragraphs.
// NFKC can compose with the preceding character, so keep that pair intact.
function equalKey(s, heading) {
  const nonASCII = s.search(/[^\x00-\x7f]/);
  const end = nonASCII < 0 ? s.length : nonASCII - 1;
  let pos = 0,
    space = false;
  for (let i = 0; i < end; i++) {
    let c = s.charCodeAt(i);
    if (c >= 65 && c <= 90) c += 32;
    if ((c >= 97 && c <= 122) || (c >= 48 && c <= 57)) {
      if (space && heading.charCodeAt(pos++) !== 32) return false;
      if (heading.charCodeAt(pos++) !== c) return false;
      space = false;
    } else if (pos) space = true;
  }
  return nonASCII < 0 ? pos === heading.length : key(s) === heading;
}
function sources(meta, root, blocks) {
  const t = new Map(),
    d = new Map();
  function add(map, value, col, n, raw) {
    const v = clean(value);
    if (!v || v.length > 500) return;
    const k = key(v);
    if (!k) return;
    if (!map.has(k))
      map.set(k, { value: v, raw: raw || v, bits: Array(12).fill(0), hits: 0 });
    const z = map.get(k);
    z.bits[col] = 1;
    z.hits++;
    if (n && !z.node) z.node = n;
  }
  const dates = new Map();
  function date(raw, col, n) {
    // Modification timestamps are revision metadata. Quoted dates and
    // literal code also cannot independently assert publication.
    if (
      !raw ||
      col === 2 ||
      col === 3 ||
      n?.context.inCode ||
      n?.ancestors().some((a) => a.tag === "blockquote")
    )
      return;
    if (!dates.has(raw)) dates.set(raw, parseDateString(raw));
    const r = dates.get(raw);
    if (r) add(d, r.iso, col, n, r.rawMatch);
  }
  add(t, meta.ogTitle, 0);
  add(t, meta.pageTitleStripped, 1);
  add(t, meta.pageTitle, 2);
  add(t, meta.twitterTitle, 3);
  for (const x of meta.jsonldArticles) {
    add(t, x.headline, 4);
    add(t, x.name, 5);
    date(x.datePublished, 0);
    date(x.dateCreated, 1);
    date(x.dateModified, 2);
  }
  for (const x of meta.metaDates) date(x.rawValue, x.isModifiedOnly ? 3 : 4);
  for (const n of root.order) {
    const at = n.attrs;
    if (n.tag === "time" || at.datetime)
      date(at.datetime || n.readableText(), 5, n);
    if (n.tag === "h1" || n.tag === "h2")
      add(t, n.readableText(), n.tag === "h1" ? 6 : 7, n);
  }
  for (const b of blocks) {
    if (b.text.length > 180) continue;
    const v = b.text,
      n = b.element,
      f = flags(b);
    if (/\d{4}/.test(v))
      date(v, f.has("publish") ? 6 : f.has("time") ? 7 : 8, n);
  }
  const h = root.find("h1")?.nodeId || 0,
    last = blocks.at(-1)?.element.nodeId || 1;
  const brand = key(meta.ogSiteName),
    page = key(meta.pageTitle),
    social = key(meta.ogTitle);
  function pack(map) {
    return [...map.entries()].map(([id, v], i) => {
      const n = v.node,
        s = v.value;
      return {
        ...v,
        x: [
          ...v.bits,
          v.hits,
          v.bits.reduce((a, b) => a + b, 0),
          i,
          map.size,
          s.length,
          s.split(" ").length,
          /\d/.test(s),
          /[|@/:]/.test(s),
          /^\p{Lu}/u.test(s),
          /^\p{Lu}[\p{L}’'-]+ \p{Lu}/u.test(s),
          id === brand,
          id === page,
          page.includes(id),
          id === social,
          /^\d+$/.test(s),
          n?.tag === "a",
          !!n,
          n ? ratio(n.nodeId, last) : -1,
          n ? Math.abs(n.nodeId - h) : -1,
          n ? +n.context.isHidden : 0,
          n?.context.chromeClassFlags.size || 0,
        ].map(Number),
      };
    });
  }
  return {
    title: pack(t),
    author: bylines(meta, root, blocks, key),
    date: pack(d),
  };
}

// Aggregate the evidence of each atomic block up its DOM path in one pass.
// Neither the URL, class strings, nor text identifiers enter the trees.
export function features(html, document = true) {
  const root = parseHtml(trimPage(html, true)),
    blocks = extractBlocks(root),
    schema = [],
    meta = extractMetadata(root, schema);
  const stats = new Map(),
    paths = [],
    counts = new Map();
  const end = root.find("body") ? root : null;
  const total = blocks.reduce((s, b) => s + b.wordCount, 0);
  const h1 = root.find("h1"),
    n = blocks.length;
  const headingKey = key(meta.ogTitle || meta.pageTitleStripped);
  const proseBefore = [0],
    proseAfter = [0];
  for (const b of blocks) {
    const len = b.wordCount - b.linkWordCount;
    proseBefore.push(Math.max(proseBefore.at(-1), len));
  }
  for (let j = n - 1; j >= 0; j--)
    proseAfter.push(
      Math.max(
        proseAfter.at(-1),
        blocks[j].wordCount - blocks[j].linkWordCount,
      ),
    );
  let longest = 0,
    links = 0;
  for (const [i, b] of blocks.entries()) {
    counts.set(b.text, (counts.get(b.text) || 0) + 1);
    links += b.linkWordCount;
    if (b.wordCount > blocks[longest].wordCount) longest = i;
    paths.push([]);
    for (let p = b.element; p && p !== end; p = p.parent) {
      if (!stats.has(p))
        stats.set(p, {
          node: p,
          first: i,
          last: i,
          count: 0,
          words: 0,
          linked: 0,
          prose: 0,
          longest: 0,
          paras: 0,
        });
      let z = stats.get(p);
      paths[i].push(z);
      z.last = i;
      z.count++;
      z.words += b.wordCount;
      z.linked += b.linkWordCount;
      z.prose += b.wordCount - b.linkWordCount;
      z.longest = Math.max(z.longest, b.wordCount);
      z.paras += +(b.tag === "p");
    }
  }
  const totalFree = total - links;
  const pathInfo = new Map();
  // Adjacent, repeated sibling elements often encode a thread or a list.
  for (const [p, z] of stats) {
    const k = p.parent;
    if (!k) continue;
    if (!pathInfo.has(k)) pathInfo.set(k, new Map());
    const siblings = pathInfo.get(k);
    const signature = p.tag + " " + (p.attrs.class || "");
    let g = siblings.get(signature);
    if (!g) {
      g = { n: 0, words: 0 };
      siblings.set(signature, g);
    }
    z.repeated = g;
    z.ordinal = g.n++;
    g.words += z.words;
  }
  const repeats = (z) =>
    !z
      ? [0, 0, 0]
      : (z.siblingVector ??= [
          z?.repeated?.n || 0,
          z?.ordinal || 0,
          ratio(z?.words || 0, z?.repeated?.words),
        ]);
  const labels = new Map();
  const depthStats = (path) => {
    let sig = "";
    for (let j = 0; j < path.length && j < 5; j++) {
      const a = path[j].node.attrs;
      if (j) sig += " ";
      sig += (a.class || "") + " " + (a.id || "") + " " + (a.role || "");
    }
    if (labels.has(sig)) return labels.get(sig);
    const value = [
      /comment|repl(?:y|ies)|discussion|thread/i.test(sig),
      /recommend|related|popular|trending|suggest|newsletter|widget|social|sidebar|promo|carousel|breadcrumb/i.test(
        sig,
      ),
      /byline|author|posted|dateline|meta[-_ ]|timestamp/i.test(sig),
      /entry.?content|post.?body|post.?content|article.?body|article.?text|article.?content|prose|rich.?text/i.test(
        sig,
      ),
      /figure|caption|photo|credit|image/i.test(sig),
      /menu|nav|share|footer|banner|advert/i.test(sig),
    ];
    labels.set(sig, value);
    return value;
  };
  const doc = [
    n,
    total,
    ratio(links, total),
    blocks[longest]?.wordCount || 0,
    blocks.filter((b) => b.tag === "h1").length,
    blocks.filter((b) => b.tag === "p").length,
    root.findAll("article").length,
    meta.jsonldArticles.length,
    +(meta.ogType === "article"),
    meta.metaDates.length,
    meta.metaAuthors.length,
    +!!meta.ogTitle,
    ratio(total, n),
  ];
  const summary = (z) =>
    (z.vector ??= [
      z.count,
      z.words,
      ratio(z.linked, z.words),
      ratio(z.prose, totalFree),
      z.longest,
      z.paras,
      ratio(z.words, z.count),
      ratio(z.first, n),
      ratio(z.last + 1, n),
      z.first <= longest && z.last >= longest,
    ]);
  const roots = [];
  if (document)
    for (const [p, z] of stats) {
      if (
        !/^(#document|main|body|div|article|section|form|td|blockquote)$/.test(
          p.tag,
        )
      )
        continue;
      const parent = stats.get(p.parent);
      const signature = (p.attrs.class || "") + " " + (p.attrs.id || "");
      z.x = [
        ...summary(z),
        ...repeats(z),
        ...repeats(parent),
        ...depthStats([z]),
        parent?.paras === z.paras,
        parent?.count === z.count,
        z.node.attrs.role === "article",
        p.attrs.hidden != null,
        ...structural(p),
        p.tag === "article",
        p.tag === "main",
        p.tag === "body" || p === root,
        p.tag === "div",
        p.attrs.role === "main",
        p.attrs.itemprop === "articleBody",
        /content|body|text|prose|markdown/i.test(signature),
        /post|article|story/i.test(signature),
        ratio(z.words, parent?.words),
        ratio(z.count, parent?.count),
        ratio(z.count, n),
        ratio(z.words, total),
        p.children.length,
        !!h1 && p.nodeId < h1.nodeId,
        ratio(z.prose, z.count),
        proseBefore[z.first],
        proseAfter[n - 1 - z.last],
        ratio(z.prose, totalFree - z.prose + 1),
        z.first,
        z.last === n - 1,
        parent?.longest === z.longest,
        parent?.words === z.words,
        ...doc,
      ].map(Number);
      roots.push(z);
    }
  const prefix = [0];
  for (const b of blocks)
    prefix.push(prefix.at(-1) + b.wordCount - b.linkWordCount);
  const body = blocks.map((b, i) => {
    const p = b.element,
      c = b.context;
    const f = [
      ...structural(p),
      ...depthStats(paths[i]),
      ...repeats(paths[i][1]),
      ...repeats(paths[i][2]),
      b.tag === "blockquote",
      b.element.attrs.itemprop === "text",
      /^(?:related|recommended|subscribe|you may|read (?:more|next)|more (?:from|like)|share|leave a|sign up)|\brepl(?:y|ies)\b/i.test(
        b.text,
      ),
      /[.!?”’"。]$/.test(b.text),
      i,
      n - 1 - i,
      ratio(i, n),
      b.wordCount,
      b.linkWordCount,
      b.linkCount,
      ratio(b.linkWordCount, b.wordCount),
      b.tag === "p",
      b.tag === "h1",
      /^h[2-6]$/.test(b.tag),
      b.tag === "li",
      b.tag === "table",
      b.tag === "pre",
      b.tag === "div",
      b.tag === "a",
      c.inCode,
      counts.get(b.text),
      ratio(prefix[i], totalFree),
      ratio(prefix[i + 1], totalFree),
      p.nodeId - (h1?.nodeId || 0),
      b.text.match(/[,.:;?!]/g)?.length || 0,
      equalKey(b.text, headingKey),
      paths[i].length,
      proseBefore[i],
      proseAfter[n - i - 1],
      p.parent?.tag === "article",
      p.parent?.tag === "main",
      b.tag === "figcaption",
      c.inButton,
      c.inForm,
      b.text.length,
      b.text.endsWith("."),
      p.attrs.role === "heading",
      p.attrs.itemprop === "articleBody",
    ];
    for (const j of [-2, -1, 1, 2]) {
      const q = blocks[i + j];
      f.push(
        q ? q.wordCount : -1,
        q ? q.linkWordCount : -1,
        q?.element.parent === p.parent,
        q?.tag === "p",
      );
    }
    for (const w of [3, 10])
      f.push(
        prefix[i] - prefix[Math.max(0, i - w)],
        prefix[Math.min(n, i + w + 1)] - prefix[i + 1],
      );
    for (const pos of [1, 2]) {
      const z = paths[i][Math.min(pos, paths[i].length - 1)];
      f.push(...(z ? summary(z) : Array(10).fill(0)));
    }
    f.push(...doc);
    return { x: f.map(Number), value: b.text };
  });
  return {
    root,
    meta,
    blocks,
    schema,
    roots,
    body,
    doc,
    ...sources(meta, root, blocks),
  };
}
