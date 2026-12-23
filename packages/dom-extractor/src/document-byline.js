import { parseDateString } from "./dates.js";
import { kids, norm, text } from "./document-utils.js";

// Remove only a compact, redundant author/date line next to the title.
// Leave revisions, coauthors and unrecognized prose in the document.
export function creditLine(heading, model, published) {
  if (!heading || !model.publishedAt || model.authors.length !== 1) return;
  const row = heading.parent.children;
  let pos = row.indexOf(heading) + 1;
  while (typeof row[pos] === "string" && !row[pos].trim()) pos++;
  const line = row[pos];
  if (
    line?.tag !== "p" ||
    kids(line).length !== 1 ||
    kids(line)[0].tag !== "small"
  )
    return;
  const label = norm(text(line));
  if (label.length > 180 || label !== norm(text(kids(line)[0]))) return;
  const author = model.authors[0];
  const body = label.replace(
    /^(?:(?:page|article|written|posted) )?by\s+/i,
    "",
  );
  if (label === body || !body.startsWith(author)) return;
  const rest = body.slice(author.length).replace(/^[ ,.|·-]+/, "");
  const date = rest.replace(
    /^(?:[\w.-]+\.[a-z]{2,}\.?\s+)?(?:last\s+)?(?:published|updated)(?: on)?[: ]+/i,
    "",
  );
  const match = parseDateString(date);
  if (
    match?.iso === model.publishedAt &&
    !match.isAmbiguous &&
    match.rawMatch === date &&
    parseDateString(published)?.iso === model.publishedAt
  )
    return line;
}

// A portrait may be repeated in a profile at the end of a story. Use
// the exact author name in the credit to identify the same asset.
export function authorPortraits(all, authors) {
  const portraits = new Set();
  if (authors.length) {
    for (const n of all) {
      if (
        n.tag !== "img" ||
        n.attrs.alt !== "" ||
        !n.attrs.src ||
        n.attrs.src.startsWith("data:")
      )
        continue;
      const parent = n.parent;
      if (
        !/^(?:div|span|header|a)$/.test(parent.tag) ||
        parent.children.length > 10
      )
        continue;
      const credit = kids(parent).find(
        (v) =>
          v.tag !== "img" &&
          v.children.some(
            (c) => typeof c === "string" && authors.includes(norm(c)),
          ),
      );
      if (credit && norm(text(credit)).length <= 120)
        portraits.add(n.attrs.src);
    }
  }
  return portraits;
}
