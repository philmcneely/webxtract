import { cls, text, norm, find } from "../../src/document-utils.js";
import { refineMetadata } from "./metadata.js";
import { outputFormats } from "../../src/formats.js";
import { features } from "./features.js";
import * as forests from "./forest.js";
import { renderDocument, spanRange } from "../../src/document.js";
import { bodyTextOf } from "../../src/selection.js";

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

function selection(f, selected, notes, isArticle) {
  const articles = f.root.findAll("article");
  const whole = documentRoot(f, articles, selected);
  if (whole) return { main: whole, bounds: new Set() };
  const landmark = articles.length === 1 ? articles[0] : f.root.find("main");
  const clip =
    isArticle && selected.length > 0 && forests.complete(f.doc) < 0.5;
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
  const p = forests.page(f.doc),
    isArticle = p >= 0.5;
  const enabled = isArticle || formats.rich;
  const title = enabled && best(f.title, forests.title),
    date = enabled && best(f.date, forests.date);
  const names = enabled
    ? f.author.map((c) => ({ ...c, p: forests.author(c.x) }))
    : [];
  const credit = names.filter((c) => c.p >= 0.5);
  const presence = names.reduce((v, c) => Math.max(v, c.p), 0);
  const scores = [],
    selected = [];
  if (enabled)
    for (let i = 0; i < f.body.length; i++) {
      const score = forests.body(f.body[i].x);
      scores.push(score);
      if (score >= 0.5) selected.push(i);
    }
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
          selection(f, selected, notes, isArticle),
        (model, plain) => plain || model.bodyText,
        formats,
      ),
    );
    Object.assign(result, overrides);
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
