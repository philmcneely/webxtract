import { find, norm, text } from "./document-utils.js";

// Data in alternate views is often present in the initial HTML. Collect
// only explicit values. A path's coordinates are not data values.
export function chartData(svg) {
  const points = [],
    axes = [],
    series = [];
  let title = norm(svg.attrs["aria-label"] || "");
  for (const item of svg.iterElements()) {
    if (item === svg) continue;
    if (item.tag === "title") title ||= norm(text(item));
    if (item.tag === "text" && /axis[-_]?label/i.test(item.attrs.class))
      axes.push(norm(text(item)));
    const a = item.attrs;
    if (
      a["aria-label"] &&
      a["aria-hidden"] !== "true" &&
      /^(?:img|graphics-symbol)$/.test(a.role) &&
      /\d/.test(a["aria-label"])
    )
      points.push(norm(a["aria-label"]));
  }
  if (!points.length) return;
  const figure = svg.ancestors().find((n) => n.tag === "figure");
  const legend =
    figure &&
    find(
      figure,
      (q) =>
        q.tag === "ul" &&
        (q.attrs["aria-label"] === "Series" || /legend/i.test(q.attrs.class)),
    );
  if (legend)
    for (const li of legend.children)
      if (li.tag === "li") series.push(norm(text(li)));
  return { title, axes, series, points };
}

// Restrict recovery to named comparison tables in a linked tab set. Never
// append hidden prose, arbitrary unlinked panels, or article recommendations.
export function comparisonTables(all) {
  const linked = new Set(),
    tables = [];
  for (const n of all) {
    if (n.attrs.role === "tab" && n.attrs["aria-controls"])
      linked.add(n.attrs["aria-controls"]);
    if (n.tag === "table" && n.attrs["aria-label"]) tables.push(n);
  }
  if (!linked.size || !tables.length) return [];
  const candidates = [];
  const seen = new Set();
  for (const table of tables) {
    const label = norm(table.attrs["aria-label"]);
    if (!label || label.length > 150) continue;
    const path = table.ancestors();
    if (
      !path.some((q) => q.tag === "main") ||
      path.some(
        (q) =>
          q.attrs.role !== "tabpanel" &&
          (q.attrs.hidden != null ||
            q.attrs["aria-hidden"] === "true" ||
            q.attrs.role === "dialog"),
      ) ||
      path.some((n) =>
        /^(nav|footer|aside|dialog|template|form|table)$/.test(n.tag),
      )
    )
      continue;
    const panels = path.filter((n) => n.attrs.role === "tabpanel");
    if (
      !panels.length ||
      !linked.has(panels[0].attrs.id) ||
      !panels.every((n) => linked.has(n.attrs.id) || n.attrs["aria-labelledby"])
    )
      continue;
    if (
      !find(table, (n) => n.tag === "th") ||
      !find(
        table,
        (n) =>
          n.attrs.itemprop === "price" || /\/Offer$/.test(n.attrs.itemtype),
      )
    )
      continue;
    const key = label + "\n" + norm(text(table));
    if (seen.has(key)) continue;
    seen.add(key);
    candidates.push(table);
  }
  return candidates;
}
