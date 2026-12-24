// Page-level intent is different from the presence of readable paragraphs.
// Compute the same features for text and rich output from one parsed tree.
export function pageFeatures({ blocks, root, doc, date, meta, schema }, scores) {
  let peak = 0, prices = 0, selected = 0;
  for (let i = 0; i < blocks.length; i++) {
    const b = blocks[i];
    peak = Math.max(peak, scores[i]);
    if (scores[i] >= 0.5) selected += b.wordCount - b.linkWordCount;
    if (b.wordCount - b.linkWordCount < 10 && /\p{Sc}\s*\d|\d\s*\p{Sc}/u.test(b.text)) prices++;
  }
  const words = doc[1] || 1;
  let product = /^(?:og:)?product(?:\.|$)/i.test(meta.ogType), catalog = false;
  for (const item of schema) {
    const type = item?.["@type"];
    for (const t of Array.isArray(type) ? type : [type]) {
      if (typeof t !== "string") continue;
      if (/(?:^|\/)Product(?:Group)?$/.test(t)) product = true;
      if (/(?:^|\/)(?:Offer|Service|ItemList|CollectionPage)$/.test(t)) catalog = true;
    }
  }
  return [
    date.length, +product,
    meta.jsonldArticles.filter(a => a.isArticleType).length,
    root.findAll("button").length, prices, +catalog, +(meta.ogType === "website"),
    root.findAll("select").length, meta.metaDates.filter(d => !d.isModifiedOnly).length,
    peak, root.order.length / words, doc[8], selected / words, root.findAll("input").length,
  ];
}
