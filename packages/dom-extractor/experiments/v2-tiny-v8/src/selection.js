// Keep high-scoring paragraphs. Distant fragments after an article often
// belong to unrelated cards. Avoid suppressing a second strong prose region.
export function chooseBlocks(b, p, cut) {
  const out = [];
  let last = -1;
  for (let i = 0; i < b.length; i++) {
    const v = b[i];
    if (p[i] < cut) continue;
    if (last >= 0 && i - last > 16 && p[i] < 0.72) continue;
    if (
      !v.context.inArticle &&
      v.context.extractionClassFlags.has("author") &&
      v.tag === "p" &&
      v.wordCount > 12 &&
      p[i] < 0.86
    )
      continue;
    if (
      v.linkWordCount === v.wordCount &&
      v.tag === "p" &&
      v.element
        .ancestors()
        .slice(0, 4)
        .some((a) => /\bteaser\b/i.test(a.attrs.class || "")) &&
      v.linkWordCount > 0
    )
      continue;
    out.push(i);
    last = i;
  }
  if (out.length) return out;
  // A whole short story can be one block, surrounded by comments.
  const prose = b.findIndex(
    (v) =>
      v.wordCount >= 100 &&
      v.linkWordCount < v.wordCount * 0.25 &&
      v.context.inArticle &&
      !v.context.chromeClassFlags.size,
  );
  return prose < 0 ? out : [prose];
}
