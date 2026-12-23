import { outputFormats } from "../../src/formats.js";
import { features } from "./features.js";
import * as forests from "./forest.js";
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
function selection(f, selected, notes, isArticle) {
  const articles = f.root.findAll("article");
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
