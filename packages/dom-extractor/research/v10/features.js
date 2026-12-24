import { bylines } from "./author.js";
import { parseHtml, extractBlocks } from "../../src/html-tree.js";
import { extractMetadata } from "../../src/metadata.js";
import { trimPage } from "../../src/prune.js";
import { MONTH_YEAR_RE, parseDateString } from "../../src/dates.js";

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
// Only compare candidates to visible evidence. Never pass a literal host,
// slug or class name to the estimator.
function sources(meta, root, blocks, url, datelines) {
  const address = meta.canonicalUrl || meta.ogUrl || url || "";
  let path = address.split(/[?#]/)[0].replace(/^(?:https?:)?\/\/[^/]+/i, "");
  try {
    path = decodeURIComponent(path);
  } catch {}
  const slug = new Set(key(path).split(" "));
  const heading = key(root.find("h1")?.readableText());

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
  const months = new Map();
  function date(raw, col, n, linked = false) {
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
    if (!r) return;
    if (r.formatKind === "month_year") {
      // Archive links are not datelines. Prefer a day supplied by the page.
      if (linked || n?.tag === "a" || n?.context.inNav || n?.context.inFooter) return;
      add(months, r.iso, col, n, r.rawMatch);
    } else add(d, r.iso, col, n, r.rawMatch);
  }
  add(t, meta.ogTitle, 0);
  add(t, meta.pageTitleStripped, 1);
  add(t, meta.pageTitle, 2);
  add(t, meta.twitterTitle, 3);
  // Separate document and publication names even when the site suffix
  // appears first. The ranker decides whether the split is justified.
  const parts = meta.pageTitle?.split(/\s+[|:•·»«‹›<>–—~\-]\s+|\s*[»«›‹|]\s*/);
  if (parts?.length > 1) {
    add(t, parts[0], 8);
    add(t, parts.at(-1), 9);
  }
  for (const x of meta.jsonldArticles) {
    add(t, x.headline, 4);
    add(t, x.name, 5);
    date(x.datePublished, 0);
    date(x.dateCreated, 1);
    date(x.dateModified, 2);
  }
  for (const x of meta.metaDates) date(x.rawValue, x.isModifiedOnly ? 3 : 4);
  const pathDate =
    /(?:^|\/)((?:19|20)\d\d)[/-](\d\d?)[/-](\d\d?)(?:[-/]|$)/.exec(path);
  if (pathDate) date(pathDate.slice(1).join("-"), 9);
  for (const n of root.order) {
    const at = n.attrs;
    if (
      at.itemprop === "datePublished" ||
      at.itemprop === "dateCreated" ||
      (n.tag === "meta" &&
        /^(?:date|firstpublishedtime|publish(?:ed)?[-_]?time|pub[-_]?date|published|dc.date.published)$/i.test(
          at.name,
        ))
    )
      date(at.content || at.datetime || n.readableText(), 10, n);
    if (at.itemprop === "headline")
      add(t, at.content || n.readableText(), 10, n);
    if (n.tag === "h3") add(t, n.readableText(), 11, n);
    if (n.tag === "time" || at.datetime)
      date(at.datetime || n.readableText(), 5, n);
    if (n.tag === "h1" || n.tag === "h2")
      add(t, n.readableText(), n.tag === "h1" ? 6 : 7, n);
  }
  for (const b of blocks) {
    // A dateline may share a paragraph with the body after a line break.
    const end = b.text.indexOf("\n");
    if (end > 0 && end < 180 && MONTH_YEAR_RE.test(b.text.slice(0, end)))
      date(b.text.slice(0, end), 8, b.element);
    if (b.text.length > 180) continue;
    const v = b.text,
      n = b.element,
      f = flags(b);
    if (/\d{4}|\d\/\d{1,2}\/\d{2}/.test(v))
      date(v, f.has("publish") ? 6 : f.has("time") ? 7 : 8, n, b.linkWordCount > 0);
  }
  for (const b of datelines) date(b.text, 8, b.element);
  const h = root.find("h1")?.nodeId || 0,
    last = blocks.at(-1)?.element.nodeId || 1;
  const brand = key(meta.ogSiteName),
    page = key(meta.pageTitle),
    social = key(meta.ogTitle);
  function pack(map) {
    return [...map.entries()].map(([id, v], i) => {
      const n = v.node,
        s = v.value;
      const terms = id.split(" ");
      let wordsInPath = 0;
      for (const token of terms) if (slug.has(token)) wordsInPath++;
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
          id === heading,
          wordsInPath / terms.length,
          wordsInPath,
          !!brand && id.includes(brand),
          n?.context.inArticle || false,
          n?.context.inHeader || false,
          n?.context.inMain || false,
          n?.context.inFooter || false,
          !!n && n.context.chromeClassFlags.has("comment"),
          v.bits[5] && n?.tag === "time",
          n?.attrs.itemprop === "datePublished",
          n?.attrs.itemprop === "headline",
          map === d && !!pathDate && v.bits[9] === 1,
          !!id && social.includes(id),
          terms.length / Math.max(1, page.length),
        ].map(Number),
      };
    });
  }
  return {
    title: pack(t),
    author: bylines(meta, root, blocks, key),
    date: pack(d.size ? d : months),
  };
}

// Aggregate the evidence of each atomic block up its DOM path in one pass.
// Neither the URL, class strings, nor text identifiers enter the trees.
export function features(html, document = true, url = null) {
  const root = parseHtml(trimPage(html, true)),
    datelines = [],
    blocks = extractBlocks(root, datelines),
    schema = [],
    meta = extractMetadata(root, schema);
  // Preorder IDs are dense within this parse. Keep the discovery order
  // separately because equal root scores are resolved by first encounter.
  const byNode = new Array(root.order.length + 1),
    stats = [],
    paths = [],
    counts = new Map();
  const end = root.find("body") ? root : null;
  let total = 0, headings = 0, paragraphs = 0;
  const h1 = root.find("h1"),
    n = blocks.length;
  const headingKey = key(meta.ogTitle || meta.pageTitleStripped);
  // Build both prefix statistics together. Keep the suffix indexed by
  // distance from the end for the shared block and document features.
  const proseBefore = [0], proseAfter = [0], prefix = [0];
  for (let i = 0; i < n; i++) {
    const b = blocks[i], last = blocks[n - 1 - i];
    total += b.wordCount;
    headings += +(b.tag === "h1");
    paragraphs += +(b.tag === "p");
    const len = b.wordCount - b.linkWordCount;
    prefix.push(prefix[i] + len);
    proseBefore.push(Math.max(proseBefore[i], len));
    proseAfter.push(Math.max(proseAfter[i], last.wordCount - last.linkWordCount));
  }
  let longest = 0,
    links = 0;
  for (let i = 0; i < n; i++) {
    const b = blocks[i];
    counts.set(b.text, (counts.get(b.text) || 0) + 1);
    links += b.linkWordCount;
    if (b.wordCount > blocks[longest].wordCount) longest = i;
    // Long unlinked passages support their closest containers most.
    // Use the existing ancestry walk. A sidebar must not win simply by
    // contributing many short links.
    const c = b.context;
    const evidence = b.isHidden || c.inNav || c.inFooter || c.inAside ||
      c.chromeClassFlags.size ? 0 : (b.wordCount - b.linkWordCount) ** 2 / b.wordCount;
    const path = paths[i] = [];
    for (let p = b.element; p && p !== end; p = p.parent) {
      let z = byNode[p.nodeId];
      if (!z) {
        z = byNode[p.nodeId] = {
          node: p,
          first: i,
          last: i,
          density: 0,
          count: 0,
          words: 0,
          linked: 0,
          prose: 0,
          longest: 0,
          paras: 0,
        };
        stats.push(z);
      }
      if (path.length && path.length <= 5) z.density += evidence / path.length;
      path.push(z);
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
  const pathInfo = new Array(byNode.length);
  // Adjacent, repeated sibling elements often encode a thread or a list.
  for (const z of stats) {
    const p = z.node, k = p.parent;
    if (!k) continue;
    const siblings = pathInfo[k.nodeId] ??= new Map();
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
          z.repeated?.n || 0,
          z.ordinal || 0,
          ratio(z.words || 0, z.repeated?.words),
        ]);
  const labels = new Map();
  const depthStats = (path) => {
    let sig = "";
    for (let j = 0; j < path.length && j < 5; j++) {
      const z = path[j],
        a = z.node.attrs;
      if (j) sig += " ";
      sig += z.label ??=
        (a.class || "") + " " + (a.id || "") + " " + (a.role || "");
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
    headings,
    paragraphs,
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
  function roots() {
    const intros = [];
    const rows = [];
    if (document)
      for (const z of stats) {
        const p = z.node;
        if (
          !/^(#document|main|body|div|article|section|form|td|blockquote)$/.test(
            p.tag,
          )
        )
          continue;
        const a = p.attrs;
        const signature =
          (a.class || "") + " " + (a.id || "") + " " + (a["data-testid"] || "");
        // Rank intact subtrees against the alternative of clipping a landmark.
        // Only category flags and within-page measurements reach the model.
        const parent = byNode[p.parent?.nodeId];
        z.x = [
          ...summary(z),
          ...repeats(z),
          ...repeats(parent),
          a.hidden != null,
          p.tag === "article",
          p.tag === "main" || a.role === "main",
          p.tag === "body" || p === root,
          p.tag === "div",
          a.itemprop === "articleBody" || a.itemprop === "text",
          /content|body|text|prose|markdown/i.test(signature),
          /post|article|story|entry|document|message/i.test(signature),
          /(?:permalink|primary|detail)/i.test(
            signature + " " + (p.parent?.attrs.class || ""),
          ),
          /related|comments|recommend|suggest|widget|promo|teaser|footer|header|menu/i.test(
            signature,
          ),
          p.context.chromeClassFlags.size,
          p.context.inAside,
          p.context.inNav,
          p.context.inHeader,
          p.context.inArticle,
          !!h1 && p.nodeId < h1.nodeId && p.stop >= h1.nodeId,
          ratio(z.words, parent?.words),
          ratio(z.count, n),
          ratio(z.words, total),
          proseBefore[z.first],
          proseAfter[n - 1 - z.last],
          !!headingKey &&
            headingKey.includes(
              (intros[z.first] ??= key(blocks[z.first].text.slice(0, 48))),
            ),
          !!headingKey && equalKey(blocks[z.first].text, headingKey),
          parent?.count === z.count,
          ...doc,
        ].map(Number);
        rows.push(z);
      }
    return rows;
  }
  // Downweight containers dominated by navigation. Compare within this
  // page so the strength of the winning region is independent of its size.
  let peak = 0, winner;
  for (const z of stats) {
    z.density *= 1 - z.linked / z.words;
    if (z.density > peak) {
      peak = z.density;
      winner = z;
    }
  }
  peak ||= 1;
  const body = blocks.map((b, i) => {
    const p = b.element,
      c = b.context;
    const path = paths[i];
    let rel = 0;
    for (let j = 1; j < path.length && j <= 5; j++)
      rel = Math.max(rel, path[j].density);
    const free = b.wordCount - b.linkWordCount;
    b.unique = counts.get(b.text) === 1;
    const section = [
      free,
      b.text.length / b.wordCount,
      free / peak,
      Math.max(-1, path.indexOf(winner, 1) - 1),
      rel / peak,
      (path[1]?.density || 0) / peak,
      (path[2]?.density || 0) / peak,
      peak,
    ];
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
    f.push(...section);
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
    ...sources(meta, root, blocks, url, datelines),
  };
}
