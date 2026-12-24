import { hasTableSemantics } from "../../src/html-tree.js";

// Only trim consecutive peripheral blocks at the two ends of the selection.
// Never split an article at an internal menu or a gap between sections.
export function articleEdges(blocks, selected, scores) {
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
