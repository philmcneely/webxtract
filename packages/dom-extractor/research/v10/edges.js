import { hasTableSemantics } from "../../src/html-tree.js";

// Trim a weak tail only when a substantial section ends at a distinct
// boundary. Links alone can also be an internal menu between chapters.
function trimDetached(blocks, selected, scores) {
  let parent, count = 0, words = 0, edge;
  for (let j = 0; j < selected.length; j++) {
    const b = blocks[selected[j]];
    if (!/^(p|div)$/.test(b.tag) || b.linkWordCount * 4 >= b.wordCount ||
        b.context.chromeClassFlags.size || b.context.isHidden) continue;
    if (parent !== b.element.parent) {
      parent = b.element.parent;
      count = words = 0;
    }
    count++;
    words += b.wordCount;
    if (words >= 80 && (count >= 3 || (b.tag === "div" && b.wordCount >= 80)))
      edge = j;
  }
  if (edge == null || edge + 1 === selected.length) return selected;
  const owner = blocks[selected[edge]].element.parent;
  for (let j = edge + 1; j < selected.length; j++) {
    const i = selected[j], b = blocks[i], n = b.element;
    if (b.context.inArticle || (owner.nodeId <= n.nodeId && n.nodeId <= owner.stop))
      continue;
    // Count only the gap directly before this block.
    let links = 0, footer = false;
    for (let k = selected[j - 1] + 1; k < i; k++) {
      const gap = blocks[k];
      footer ||= gap.context.inFooter || gap.context.chromeClassFlags.has("footer");
      // Do not combine unrelated links across a block of real content.
      // Rich output can preserve figures and tables even without a vote.
      if (gap.wordCount - gap.linkWordCount >= 15) links = 0;
      else if (gap.linkCount && gap.linkWordCount === gap.wordCount) links++;
    }
    // Malformed pages can append raw data directly after the page footer.
    if (footer && /^(body|html)$/.test(n.parent?.tag) && b.tag === "#inline")
      return selected.slice(0, j);
    // A detached menu can collapse into one block. Require a link-heavy
    // final block outside the prose container and the main landmark.
    if (j === selected.length - 1 && !b.context.inMain &&
        (links >= 2 || footer || b.linkCount >= 5) &&
        b.linkCount >= 2 && b.linkWordCount * 2 > b.wordCount &&
        !/^(pre|blockquote)$/.test(b.tag) && !(b.tag === "table" && hasTableSemantics(n)))
      return selected.slice(0, j);
    const separateList = links && b.tag === "li" && blocks[i - 1].tag === "li" &&
      n.parent !== blocks[i - 1].element.parent;
    if (!separateList && !(scores[i] < 0.85 && (footer || links >= 2))) continue;

    // Preserve later sections, including tables, quotes and discussions.
    let paragraphs = 0;
    for (let t = j; t < selected.length; t++) {
      const k = selected[t], q = blocks[k];
      if (q.context.inArticle || /^(h[1-6]|blockquote|pre|table)$/.test(q.tag))
        return selected;
      if (/^(p|div)$/.test(q.tag) && q.wordCount - q.linkWordCount >= 15) {
        paragraphs++;
        if (paragraphs > 1 || scores[k] >= 0.85) return selected;
      }
    }
    return selected.slice(0, j);
  }
  return selected;
}

// Only trim consecutive peripheral blocks at the two ends of the selection.
// Never split an article at an internal menu or a gap between sections.
export function articleEdges(blocks, selected, scores) {
  selected = trimDetached(blocks, selected, scores);
  let first, last, words = 0;
  for (const i of selected) {
    const b = blocks[i];
    if (
      b.wordCount < 15 ||
      b.linkWordCount * 4 >= b.wordCount ||
      b.context.chromeClassFlags.size ||
      b.isHidden
    ) continue;

    // Some legacy pages represent the entire story as one atomic table.
    if (b.tag === "table") {
      if (b.wordCount < 80 || scores[i] < 0.7) continue;
    } else if (!/^(p|div|#inline|blockquote)$/.test(b.tag) || scores[i] < 0.85)
      continue;
    first ??= i;
    last = i;
    words += b.wordCount - b.linkWordCount;
  }
  if (words < 80) return selected;

  function peripheral(i, anchor) {
    const b = blocks[i], n = b.element, c = b.context;
    const flags = c.chromeClassFlags;
    if (
      c.inNav || c.inFooter || c.inAside ||
      flags.has("footer") || flags.has("sidebar") ||
      flags.has("menu") || flags.has("related")
    ) return true;

    // Require both structural separation and link evidence before dropping
    // a table. Preserve grids and tables in the same section as the prose.
    return b.tag === "table" &&
      !c.inArticle &&
      n.parent !== blocks[anchor].element.parent &&
      b.linkCount >= 3 &&
      (b.linkWordCount * 2 >= b.wordCount ||
        (scores[i] < 0.85 && n.parent?.tag === "td")) &&
      !hasTableSemantics(n);
  }

  let lo = 0, hi = selected.length - 1;
  while (selected[lo] < first && peripheral(selected[lo], first)) lo++;
  while (selected[hi] > last && peripheral(selected[hi], last)) hi--;
  return lo || hi + 1 < selected.length ? selected.slice(lo, hi + 1) : selected;
}

// Cached on this parse's nodes only. Never rebuild an entire shared
// section for each of its paragraphs, even on very long documents.
function auxiliary(n) {
  if (!n || /^(body|main|article)$/.test(n.tag)) return false;
  if (n.auxiliary !== undefined) return n.auxiliary;
  const a = n.attrs;
  const label = (a["aria-label"] || "") + " " + (a["data-testid"] || "");
  if (/\b(?:newsletter|subscription|disclaimer|related[-_ ]?(?:posts?|articles?|stories)|advertisement)\b/i.test(label))
    return n.auxiliary = true;

  if (n.stop - n.nodeId < 20) {
    const callToAction = /\b(?:newsletter|subscribe)\b/i;
    const promo = /(?:^|[-_ ])(?:pitch|upsell|signup|subscribe)(?:[-_ ]|$)/i.test(
      (a.class || "") + " " + (a.id || ""),
    );
    if (promo || (n.tag === "section" && n.children.some(q =>
      /^h[2-4]$/.test(q.tag) && callToAction.test(q.readableText())))) {
      const value = n.readableText();
      if (value.length < 360 && callToAction.test(value)) return n.auxiliary = true;
    }
  }
  return n.auxiliary = auxiliary(n.parent);
}

export function articleContent(f, selected, title) {
  // A short article inside a much longer main can be an embedded card.
  // Only let selected paragraphs in the same main outweigh the landmark.
  const articles = f.root.findAll("article");
  const card = articles.length === 1 ? articles[0] : null;
  const main = card && card.ancestors().find(n => n.tag === "main");
  const inside = (node, n) => node.nodeId <= n.nodeId && n.nodeId <= node.stop;
  if (main && !card.find("h1")) {
    let inner = 0, outer = 0;
    for (const i of selected) {
      const b = f.blocks[i];
      if (inside(card, b.element)) inner += b.text.length;
      else if (b.tag === "p" && inside(main, b.element) &&
          b.element.nodeId < card.nodeId && !b.context.chromeClassFlags.size &&
          !b.isHidden && b.linkWordCount * 4 < b.wordCount)
        outer += b.text.length;
    }
    if (outer > Math.max(3 * inner, 300)) card.auxiliary = true;
  }

  const keep = [];
  for (let j = 0; j < selected.length; j++) {
    const i = selected[j], b = f.blocks[i], n = b.element, t = b.text;
    // A labeled summary sometimes repeats the lead verbatim. Keep
    // unique introductions and repeated passages in the article itself.
    if (j < 3 && b.tag === "div" && t.length < 500) {
      const summary = /^(?:summary|abstract|简介|摘要)\s*[:：]\s*(.{30,})/i.exec(t);
      const next = f.blocks[selected[j + 1]];
      if (summary && next?.tag === "p" && next.text.includes(summary[1])) {
        n.auxiliary = true;
        continue;
      }
    }
    if (
      b.context.inButton || n.attrs.id === "publish_time" || (card?.auxiliary && inside(card, n)) || auxiliary(n) ||
      /^\[adinserter\b[^\]]*\]$/i.test(t) ||
      /^(?:打印本页|关闭窗口)(?:\s+(?:打印本页|关闭窗口))*$/.test(t) ||
      (b.tag === "p" && b.linkCount === 1 && b.linkWordCount >= b.wordCount - 2 &&
        /^(?:related|read (?:more|next)|see also):/i.test(t)) ||
      (!keep.length && b.tag === "li" && (t === title ||
        (t.length < 100 && /^(?:发布时间|发布日期|发文日期|信息来源)\s*[：:]/.test(t))))
    ) continue;
    keep.push(i);
  }
  // A closing credit or disclaimer can be followed by other short notices.
  // Stop at sustained prose and never cut off a later section of the story.
  if (!keep.length) return selected;
  let end = keep.length, words = 0;
  for (let j = keep.length - 1; j > 0; j--) {
    const b = f.blocks[keep[j]];
    if (/^(?:[（(]?责任编辑[：:\s]|责编[：:\s]|【?免责声明[】：:]|(?:热门|相关)推荐$)/.test(b.text) ||
        (b.tag === "p" && /copyright/i.test(b.element.parent?.attrs.class) &&
          /版权|著作权|copyright|©/i.test(b.text))) {
      end = j;
    } else if (b.tag === "p" && b.linkWordCount * 4 < b.wordCount) {
      words += b.wordCount;
      if (words >= 40) break;
    }
  }
  return end === keep.length ? keep : keep.slice(0, end);
}
