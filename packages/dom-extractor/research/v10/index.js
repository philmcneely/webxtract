import { features } from "./features.js";
import * as forests from "./forest.js";
import { renderDocument } from "../../src/document.js";
import { bodyTextOf } from "../../src/selection.js";

export const modelVersion = "webxtract-v10.3-experimental";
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
function selection(f, keep, scores) {
  // Rank whole subtrees for document rendering. A block is atomic only
  // if suppressing it cannot discard markup or another block's content.
  // The two estimates use subtree features and probabilistic token mass.
  // Average them so the ranker can distinguish similarly sized containers.
  const mass = [0];
  for (const [i, p] of scores.entries())
    mass.push(mass.at(-1) + p * f.blocks[i].wordCount);
  let top = -Infinity,
    main;
  for (const c of f.roots) {
    const overlap = mass[c.last + 1] - mass[c.first];
    const score =
      forests.root(c.x) + (2 * overlap) / (mass.at(-1) + c.words || 1);
    if (score > top) {
      top = score;
      main = c.node;
    }
  }
  main ||= f.root.find("body") || f.root;
  const bounds = new Set(),
    protectedNodes = new Set();
  for (const b of f.blocks) {
    for (
      let n = keep.has(b.blockId) ? b.element : b.element.parent;
      n && n !== f.root;
      n = n.parent
    ) {
      if (protectedNodes.has(n)) break;
      protectedNodes.add(n);
    }
  }
  for (const b of f.blocks) {
    const n = b.element;
    if (n === main || protectedNodes.has(n)) continue;
    let rich = false;
    for (const child of n.iterElements()) {
      if (
        /^(?:figcaption|img|picture|video|iframe|svg|math|pre|code|table|figure|sup|audio|canvas)$/.test(
          child.tag,
        )
      ) {
        rich = true;
        break;
      }
    }
    if (!rich) bounds.add(n);
  }
  return { main, bounds };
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
  const { mode = "article", url = null } = options;
  if (mode !== "document" && mode !== "article")
    throw TypeError("Invalid mode");
  if (url !== null && typeof url !== "string")
    throw TypeError("url must be a string or null");
  const start = performance.now(),
    f = features(html, mode === "document");
  const p = forests.page(f.doc),
    isArticle = p >= 0.5;
  const enabled = isArticle || mode === "document";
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
  if (mode === "document") {
    const range = selection(f, new Set(selected), scores);
    // All three outputs use the selected document, regardless of length.
    Object.assign(
      result,
      renderDocument(
        f.root,
        url,
        result,
        f.blocks,
        f.meta,
        f.schema,
        () => range,
        (model, plain) => plain || model.bodyText,
      ),
    );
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
