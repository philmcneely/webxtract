import * as forests from "./forest.js";
import { features } from "./features.js";
import { articleEdges, articleContent } from "./edges.js";
import { cls, text, norm, find, urlOf } from "../../src/document-utils.js";
import { refineMetadata } from "./metadata.js";
import { withFrontmatter } from "../../src/frontmatter.js";
import { outputFormats } from "../../src/formats.js";
import { renderDocument, spanRange } from "../../src/document.js";

function bodyTextOf(v) {
  if (v.tag !== "table" || !v.text.startsWith("- ") || !v.text.includes("\n  - ")) return v.text;
  const rows = [];
  for (const row of v.element.findAll("tr")) {
    if (row.ancestors().find((a) => a.tag === "table") !== v.element) continue;
    const cells = row.children.filter((c) => c.tag === "th" || c.tag === "td");
    if (cells.length) rows.push(cells.map((c) => c.spacedText()).join(" | "));
  }
  return rows.join("\n") || v.text;
}

export const modelVersion = __WEBXTRACT_VERSION__;
export class ExtractError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
    this.name = "ExtractError";
  }
}
function best(rows, score) {
  let top;
  for (const row of rows) {
    const p = score(row.x);
    if (!top || p > top.p) top = { ...row, p };
  }
  return top;
}
// A date can be locally plausible but describe another document. Retain
// independent page evidence when the same day also occurs in a citation.
function publicationDates(f, url) {
  let articles, heading, containers;
  return f.date.filter(({ node, bits, raw }) => {
    // JSON-LD, document meta and dated permalinks are independent
    // sources even if the same value also occurs in a child element.
    if (!node || bits[0] || bits[1] || bits[4] || bits[9]) return true;
    const path = [node, ...node.ancestors()];
    const owner = path.find((n) => n.tag === "article");
    if (owner) {
      articles ??= f.root.findAll("article");
      heading ??= f.root.find("h1") || false;
      if (articles.length > 1 && !containers) {
        containers = new Set(
          articles.filter((n, i) => articles[i + 1]?.nodeId <= n.stop),
        );
      }
      // An index heading lies outside its cards. A time linked to the
      // current permalink can identify the primary post in a thread.
      if (
        articles.length > 1 &&
        !owner.find("h1") &&
        !path.some(
          (n) =>
            n.tag === "a" &&
            n.attrs.href &&
            url &&
            urlOf(n.attrs.href, url) === url,
        ) &&
        (path.filter((n) => n.tag === "article").length > 1 ||
          (!containers.has(owner) &&
            owner.findAll("p").length < 2 &&
            (heading ? heading.nodeId < owner.nodeId : owner.find("a"))))
      )
        return false;
    }
    if (
      path.some(
        (n) =>
          n.tag === "cite" ||
          n.attrs.itemprop === "dateModified" ||
          (!/^(html|body|main)$/.test(n.tag) &&
            /(?:^|[\s_-])(?:related|recommend(?:ed|ations)?|more-stories|read-next|footnotes?|endnotes?|references|bibliography|reflist|citation|cite[-_]note|infobox|doc-noteref|fn\d+|updated-at|updated-time)(?:$|[\s_:-])/i.test(
              [cls(n), n.attrs.id, n.attrs.role, n.attrs.itemprop].join(" "),
            )),
      )
    )
      return false;
    const line = node.tag === "time" && node.parent ? node.parent : node;
    const value = (
      line.stop - line.nodeId < 24 ? text(line) : node.readableText()
    ).slice(0, 360);
    const pos = value.indexOf(raw);
    // A machine-readable timestamp may differ from its visible date.
    const before =
      pos >= 0
        ? value.slice(0, pos)
        : node !== line
          ? value.split(text(node))[0]
          : value;
    return !(
      /(?:updated|modified|revised)\s*(?:on|at)?\s*[:·-]?\s*$/i.test(before) ||
      (line.tag === "p" &&
        line.find("sup") &&
        /^\s*\d+\s*\w{0,12}\s*$/.test(before))
    );
  });
}

// A block span can cut a self-contained document in half. Prefer a single
// explicit content boundary when its internal structure supports that choice.
function documentRoot(f, articles, selected) {
  const candidates = [];
  const pageTitle = f.meta.pageTitle || "";
  for (const n of f.root.order) {
    if (
      n.tag === "div" &&
      n.attrs.hidden != null &&
      n.attrs.role !== "tabpanel" &&
      !n.ancestors().some((a) => a.attrs.role === "tabpanel") &&
      n.find("h1") &&
      selected.length &&
      selected.every(
        (i) =>
          f.blocks[i].element.nodeId >= n.nodeId &&
          f.blocks[i].element.nodeId <= n.stop,
      ) &&
      selected.some(
        (i) => f.blocks[i].tag === "p" && f.blocks[i].text.length > 100,
      )
    )
      return n;
    if (
      n.attrs["data-testid"] === "twitterArticleRichTextView" &&
      n
        .ancestors()
        .some((q) => q.attrs["data-testid"] === "twitterArticleReadView") &&
      !n.context.isHidden
    )
      return n;
    if (
      n.context.isHidden &&
      cls(n).includes("letter-body") &&
      n.find("h1") &&
      selected.length &&
      selected.every((i) => {
        const b = f.blocks[i];
        return b.tag !== "p" || b.element.ancestors().includes(n);
      }) &&
      selected.some((i) => f.blocks[i].tag === "p") &&
      !n.ancestors().some((a) => a.attrs.role === "tabpanel")
    )
      return n;
    if (n.context.isHidden || !/^(div|section)$/.test(n.tag)) continue;
    const c = cls(n);
    if (/\bfeedCommentBody-/.test(c)) {
      const intro = norm(text(n)).slice(0, 40);
      if (
        n.ancestors().some((a) => /\bfeedPermalinkUnit-/.test(cls(a))) ||
        (intro.length >= 24 && pageTitle.includes(intro))
      )
        return n;
    }
    if (
      c.includes("letter-body") &&
      (n.parent.children.some(
        (q) => q.tag && q.classes().includes("email-meta"),
      ) ||
        (n.find("h1") && n.find("p") && !articles.length))
    )
      return n;
    if (
      (n.attrs.itemprop === "articleBody" ||
        /(?:^|\s)(?:[\w-]*article-content|markdown-preview-view|single_post__content|letter-body)(?:\s|$)/i.test(
          c,
        )) &&
      !n.ancestors().some((a) => /^(aside|nav|footer|template)$/.test(a.tag)) &&
      find(n, (a) => a.tag === "p")
    )
      candidates.push(n);
  }
  if (candidates.length === 1) {
    const n = candidates[0];
    // A teaser, caption or isolated section can have the same class as
    // an article. Require multiple paragraphs and the first selected prose.
    const lead = f.blocks[selected.find((i) => f.blocks[i].tag === "p")];
    if (
      (!lead ||
        (lead.element.nodeId >= n.nodeId && lead.element.nodeId <= n.stop)) &&
      n.findAll("p").length > 1 &&
      (!articles.length ||
        (articles.length === 1 && n.ancestors().includes(articles[0])))
    )
      return n;
  }
  const outer = articles[0];
  if (!outer || outer.context.isHidden) return;
  if (articles.length > 1) {
    // A short index introduces a collection of sibling entries.
    if (
      articles.length >= 3 &&
      selected.length <= 2 &&
      articles
        .slice(1)
        .every(
          (n) => n.parent === articles[1].parent && n.stop <= outer.stop,
        ) &&
      selected.length &&
      selected.every((i) => f.blocks[i].element.nodeId < articles[1].nodeId) &&
      selected.every((i) => f.blocks[i].element.nodeId >= outer.nodeId) &&
      !articles[1]
        .ancestors()
        .some((n) => /related|recommend|comment/i.test(cls(n)))
    )
      return outer;
    return;
  }
  // Code samples and definitions are weak prose candidates. Preserve the
  // enclosing tutorial when a heading and explanation accompany the example.
  if (
    outer.findAll("p").length <= 6 &&
    find(outer, (n) => n.tag === "pre" || n.tag === "dl") &&
    find(outer, (n) => /^h[2-6]$/.test(n.tag)) &&
    find(outer, (n) => n.tag === "p") &&
    !find(outer, (n) => n.tag === "aside" || n.attrs.role === "tabpanel")
  )
    return outer;
}

function selection(f, selected, notes, clip) {
  const articles = f.root.findAll("article");
  const whole = documentRoot(f, articles, selected);
  if (whole) return { main: whole, bounds: new Set() };
  const landmark = articles.length === 1 && !articles[0].auxiliary ? articles[0] : f.root.find("main");
  // A complete document needs a container. For article spans the
  // block models already provide its boundaries, so skip the root forest.
  if (!clip) {
    const region = best(
      f
        .roots()
        .filter(
          ({ node }) =>
            !node.context.isHidden ||
            !(
              node.attrs.role === "tabpanel" ||
              node.ancestors().some((a) => a.attrs.role === "tabpanel")
            ),
        ),
      forests.root,
    );
    return {
      main:
        (region?.p >= 0.5 && region.node) ||
        landmark ||
        f.root.find("body") ||
        f.root,
      bounds: new Set(),
    };
  }
  const main = landmark || f.root.find("body") || f.root;
  const members = selected.filter((i) => {
    const n = f.blocks[i].element;
    return main.nodeId <= n.nodeId && n.nodeId <= main.stop;
  });
  const picked = (members.length ? members : selected).map((i) => f.blocks[i]);
  return spanRange(main, f.root.order, f.root, f.blocks, notes, picked, clip);
}
// Use local block predictions when the page model is unsure.
// Do not pool unrelated cards, menus, bylines or hidden content.
function prose(b) {
  const c = b.context;
  return b.tag === "p" && !b.bio && !c.isHidden && !c.inAside &&
    !c.chromeClassFlags.size && !c.extractionClassFlags.has("byline") &&
    !c.inNav && !c.inHeader && !c.inFooter && !c.inForm && !c.inButton &&
    b.linkWordCount * 4 < b.wordCount;
}

function pageScore(f, scores) {
  const page = forests.page(f.doc);
  if (page >= 0.5 || page < 0.25) return page;
  let parent, count = 0, sum = 0, words = 0;
  for (let i = 0; i < scores.length; i++) {
    const b = f.blocks[i];
    if (scores[i] < 0.5 || !prose(b)) {
      parent = null;
      continue;
    }
    if (parent !== b.element.parent) {
      parent = b.element.parent;
      count = sum = words = 0;
    }
    sum += scores[i];
    count++;
    words += b.wordCount - b.linkWordCount;
    // Give a strong local prediction equal weight with a weak page vote.
    if (count >= 3 && words >= 80 && sum / count >= 0.75)
      return (page + sum / count) / 2;
  }
  return page;
}

function restoreProse(f, selected, scores) {
  // Only expand an article span with corroborating evidence. A description
  // alone is not enough: it must appear as visible prose before the body.

  const first = selected[0];
  const previous = f.blocks[first - 1];
  if (
    previous?.tag === "p" &&
    previous.text.length >= 50 &&
    !previous.element.context.isHidden &&
    !previous.element
      .ancestors()
      .some((n) => /^(aside|nav|footer|a)$/.test(n.tag)) &&
    f.root
      .findAll("meta")
      .some(
        (n) =>
          /^(?:og:)?description$/i.test(n.attrs.name || n.attrs.property) &&
          norm(n.attrs.content || "") === norm(previous.text),
      )
  )
    selected.unshift(first - 1);
  // At extreme document lengths positional features can cut a continuous
  // section in half. Continue only an uninterrupted run of sibling prose
  // in an article, stopping at the first change in structure or density.
  const last = selected.at(-1), tail = f.blocks[last];
  if (tail.context.inArticle && tail.tag === "p" && selected.at(-3) === last - 2 &&
      f.blocks[last - 2].element.parent === tail.element.parent &&
      f.blocks[last - 1].element.parent === tail.element.parent) {
    for (let i = last + 1; i < f.blocks.length; i++) {
      const b = f.blocks[i];
      if (!prose(b) || b.element.parent !== tail.element.parent ||
          cls(b.element) !== cls(tail.element) || b.linkCount ||
          b.wordCount < 15 || !/[。！？]$/.test(b.text)) break;
      selected.push(i);
    }
  }
  // Bridge short gaps only between strong anchors in the same section.
  // Every intervening paragraph must independently clear the safety checks.
  for (let j = selected.length - 1; j > 0; j--) {
    const lo = selected[j - 1], hi = selected[j];
    if (hi - lo < 2 || hi - lo > 3 || Math.min(scores[lo], scores[hi]) < 0.85)
      continue;
    const left = f.blocks[lo], right = f.blocks[hi];
    const parent = left.element.parent;
    if (left.tag !== "p" || right.tag !== "p" || parent !== right.element.parent)
      continue;
    const gap = [];
    for (let k = lo + 1; k < hi; k++) {
      const mid = f.blocks[k];
      if (scores[k] < 0.35 || mid.text.length < 80 || !prose(mid)) break;
      const path = mid.element.ancestors();
      if (!path.includes(parent) || [mid.element, ...path].some(n =>
        n.tag === "a" || /related|recommend|promot|newsletter|advert/i.test(cls(n))))
        break;
      gap.push(k);
    }
    if (gap.length === hi - lo - 1) selected.splice(j, 0, ...gap);
  }
}

const enc = new TextEncoder();
export async function extract(html, options = {}) {
  if (typeof html !== "string")
    throw new ExtractError("invalidInput", "html must be a string");
  if (!html.trim()) throw new ExtractError("emptyInput", "html is empty");
  if (
    html.length * 3 > 10 * 1024 * 1024 &&
    enc.encode(html).length > 10 * 1024 * 1024
  )
    throw new ExtractError("inputTooLarge", "HTML exceeds 10 MB");
  if (!/<[a-zA-Z][^>]*>/u.test(html))
    throw new ExtractError("parseError", "HTML has no usable DOM elements");
  const { url = null } = options ?? {};
  const formats = outputFormats(options);
  if (url !== null && typeof url !== "string")
    throw TypeError("url must be a string or null");
  const start = performance.now(),
    f = features(html, formats.rich, url);
  const scores = f.body.map(b => forests.body(b.x));
  const p = pageScore(f, scores),
    isArticle = p >= 0.5;
  const enabled = isArticle || formats.rich;
  const title = enabled && best(f.title, forests.title),
    date = enabled && best(publicationDates(f, url), forests.date);
  const names = enabled
    ? f.author.map((c) => ({ ...c, p: forests.author(c.x) }))
    : [];
  const credit = names.filter((c) => c.p >= 0.5);
  const presence = names.reduce((v, c) => Math.max(v, c.p), 0);
  let selected = [];
  if (enabled)
    for (let i = 0; i < scores.length; i++)
      if (scores[i] >= 0.5) selected.push(i);
  const clip = isArticle && selected.length > 0 && forests.complete(f.doc) < 0.5;
  if (isArticle && selected.length) {
    restoreProse(f, selected, scores);
    if (clip && selected.length > 1)
      selected = articleEdges(f.blocks, selected, scores);
  }
  if (selected.length) selected = articleContent(f, selected, title?.value);
  const result = {
    modelVersion,
    isArticle,
    isArticleConfidence: isArticle ? p : 1 - p,
    title: title?.value || null,
    titleConfidence: title?.p || 0,
    publishedAt: date?.p >= 0.5 ? date.value : null,
    publishedAtRaw: date?.p >= 0.5 ? date.raw : null,
    publishedAtConfidence: date?.p >= 0.5 ? date.p : 1 - (date?.p || 0),
    authors: credit.map((c) => c.value),
    authorConfidences: credit.map((c) => c.p),
    authorPresence: enabled ? presence : null,
    bylineConfidence: credit.length ? presence : 1 - presence,
    bodyBlockIds: selected,
    bodyText: selected.map((i) => bodyTextOf(f.blocks[i])).join("\n\n") || null,
    bodyConfidence:
      selected.reduce((a, i) => a + scores[i], 0) / (selected.length || 1),
  };
  if (formats.rich) {
    const overrides = refineMetadata(f, result, names, url);
    // Preserve the text fallback until metadata and rendering are complete.
    Object.assign(
      result,
      renderDocument(
        f.root,
        url,
        result,
        f.blocks,
        f.meta,
        f.schema,
        (_all, _root, _model, _blocks, notes) =>
          selection(f, selected, notes, clip),
        (model, plain) => plain || model.bodyText,
        formats,
      ),
    );
    Object.assign(result, overrides);
    if (formats.markdown && options.frontmatter)
      result.markdown = withFrontmatter(result, url, result.markdown);
    if (!formats.text) delete result.bodyText;
    result.parseTime = Math.round(performance.now() - start);
  }
  return result;
}
export async function extractMany(htmls, options) {
  if (!Array.isArray(htmls))
    throw new ExtractError("invalidInput", "Expected an array");
  const results = [];
  for (const html of htmls) {
    try {
      const { modelVersion: _, ...result } = await extract(html, options);
      results.push({ status: "ok", result });
    } catch (e) {
      results.push({
        status: "error",
        error: { code: e.code || "internalError", message: e.message },
      });
    }
  }
  return { modelVersion, results };
}
