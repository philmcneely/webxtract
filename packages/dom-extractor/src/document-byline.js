import { parseDateString } from "./dates.js";
import { cls, find, kids, norm, text } from "./document-utils.js";

// Keep the classifier's decision for ordinary pages. Use explicit credits
// only when the page supports the same identity in more than one place.
export function documentByline(
  root,
  article,
  candidates,
  scores,
  present,
  threshold,
) {
  const selected = candidates.flatMap((c, i) =>
    scores[i] >= threshold ? [i] : [],
  );
  const secondary = new Set();
  const credits = new Set();
  const aliases = new Map();
  const single = article?.authors.length === 1 ? article.authors[0] : null;
  const collect = (s) => {
    const m = s.match(/^(.+?) \((@?[\p{L}\d_.-]{2,32})\)$/u);
    if (m && (/[\d@_]|[^\x00-\x7f]/.test(m[2]) || m[2] === m[2].toLowerCase()))
      aliases.set(m[1], s);
  };
  if (single?.entityType === "Person") collect(single.name);
  const recover = present >= 0.5 && !selected.length;
  if (recover || (!single && selected.length)) {
    for (const n of root.iterElements()) {
      const a = n.attrs;
      if (
        n.tag === "a" &&
        /\/authors?\//i.test(a.href) &&
        a.title?.startsWith("Posts by ")
      ) {
        const label = norm(text(n));
        if (a.title === "Posts by " + label) collect(label);
      }
      if (!recover) continue;
      if (n.tag === "meta" && a.property === "og:author" && a.content)
        credits.add(norm(a.content.split("|")[0]));
      if (
        a.itemprop === "author" ||
        a.property === "author" ||
        /(?:^|\s)byline(?:\s|$)/.test(cls(n))
      ) {
        const name = find(
          n,
          (v) => v.attrs.property === "name" || v.attrs.itemprop === "name",
        );
        const value = norm(text(name || n))
          .replace(/^(?:by|author)\s+/i, "")
          .split("|")[0]
          .trim();
        if (value.length < 100) credits.add(value);
      }
    }
  }
  if (selected.length > 1)
    for (const c of candidates) {
      const match = c.name.match(/^(?:with )?contributions (?:by|from) (.+)$/i);
      if (match) secondary.add(match[1]);
    }
  // A site link and the following "Last updated" label can form a
  // spurious name next to a real byline.
  const primary = selected.filter(
    (i) =>
      !secondary.has(candidates[i].name) &&
      !/\.[a-z]{2,}\.\s+(?:last|updated|published)\b/i.test(candidates[i].name),
  );
  const keep = new Set(primary.length ? primary : selected);
  if (recover) {
    const matches = [];
    for (const [i, c] of candidates.entries()) {
      const name = c.name.replace(/^curated by /i, "");
      if (!/^[\p{L}\p{M}’'.-]+(?: [\p{L}\p{M}’'.-]+){1,4}$/u.test(name))
        continue;
      if (
        single &&
        single.entityType !== "Organization" &&
        single.name === name &&
        (name !== c.name ||
          scores[i] >= 0.2 ||
          (single.url && /\/authors?\//.test(single.url)))
      )
        matches.push(i);
      else if (credits.has(name) && scores[i] >= 0.25) matches.push(i);
    }
    if (matches.length === 1) keep.add(matches[0]);
  }
  return (i) => {
    if (!keep.has(i)) return;
    const name = candidates[i].name;
    return (
      aliases.get(name) ||
      (single?.name === name.replace(/^curated by /i, "") ? single.name : name)
    );
  };
}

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
