import {
  cls,
  kids,
  find,
  norm,
  text,
  escape,
  cleaned,
  block,
  pair,
  join,
} from "./document-utils.js";

function invisible(q) {
  return (
    q.attrs.hidden != null ||
    /(?:display\s*:\s*none|visibility\s*:\s*hidden)/i.test(q.attrs.style) ||
    (/(?:^|\s)(?:hidden|sr-only|visually-hidden)(?:\s|$)/.test(cls(q)) &&
      !/\b(?:md|lg|xl):(?:table|block)/.test(cls(q)))
  );
}
const isRow = (q) => q.tag === "tr" || q.attrs.role === "row";
const isCell = (q) =>
  /^(?:td|th)$/.test(q.tag) ||
  /^(?:columnheader|rowheader|cell|gridcell)$/.test(q.attrs.role);
const span = (a, k) => {
  const x = Number(a[k] ?? a["aria-" + k]);
  return Number.isInteger(x) && x >= 1 && x <= 1000 ? x : 1;
};
const markedRow = (cells) => "| " + cells.join(" | ") + " |";

// Native and ARIA tables plus conservative repeated row/cell grids.
// Do not infer relationships from a flat sequence of unrelated cards.
export function tableCandidate(n) {
  return (
    n.tag === "table" ||
    /^(table|grid)$/.test(n.attrs.role) ||
    (n.tag === "div" &&
      /(?:^|[\s_-])(?:pricing|comparison|data)?(?:grid|table)(?:$|[\s_-])/i.test(
        cls(n),
      ) &&
      kids(n).length >= 2)
  );
}

export function documentTable(n, render, records) {
  if (n.proseLayout) return;
  const native = n.tag === "table";
  if (
    native &&
    find(
      n,
      (q) =>
        q !== n &&
        (q.tag === "table" || /^(?:gutter|lntd|rouge-gutter)\b/.test(cls(q))),
    )
  )
    return;
  const grid = !native && !n.attrs.role;
  const rows = [];
  // Some CMSs wrap rows or cells in presentation divs. Stop at each
  // structural boundary and never walk into a nested table.
  function unwrap(node, matches, depth = 0) {
    const list = [];
    for (const q of kids(node)) {
      if (invisible(q)) continue;
      if (matches(q)) list.push(q);
      else if (
        depth < 4 &&
        /^(?:div|span)$/.test(q.tag) &&
        !isRow(q) &&
        !isCell(q)
      )
        list.push(...unwrap(q, matches, depth + 1));
    }
    return list;
  }
  for (const child of kids(n)) {
    if (invisible(child)) continue;
    if (isRow(child)) rows.push(child);
    else if (
      /^(?:thead|tbody|tfoot)$/.test(child.tag) ||
      child.attrs.role === "rowgroup"
    ) {
      if (child.tag === "thead" && kids(child).some(isCell)) rows.push(child);
      else rows.push(...unwrap(child, isRow));
    } else if (grid && /(?:header|row)\b/i.test(cls(child))) rows.push(child);
    else if (grid) return;
  }
  if (!rows.length) return;
  const source = rows.map((row) =>
    unwrap(
      row,
      (q) => isCell(q) || (grid && /(?:cell|col|header)\b/i.test(cls(q))),
    ),
  );
  if (
    grid &&
    (source[0].length < 2 ||
      source.some(
        (r, i) =>
          r.length !== source[0].length || r.length !== kids(rows[i]).length,
      ) ||
      !/header/i.test(cls(rows[0]) + cls(source[0][0])))
  )
    return;
  // Only discard a presentation row when it repeats the following data
  // row's label. Keep real empty cells, section headings and repeated data.
  const matrix = [];
  for (const [i, cells] of source.entries()) {
    const row = rows[i],
      next = source[i + 1];
    if (!cells.length) continue;
    if (
      (row.attrs["aria-hidden"] === "true" ||
        /mobile|label-row|responsive/i.test(cls(row))) &&
      next?.length > 1 &&
      norm(text(cells[0])) &&
      norm(text(cells[0])) === norm(text(next[0])) &&
      cells.slice(1).every((q) => !norm(text(q))) &&
      next.slice(1).some((q) => norm(text(q)))
    )
      continue;
    const group =
      row.tag === "thead"
        ? row.tag
        : row
            .ancestors()
            .find((v) => v === n || /^(thead|tfoot|tbody)$/.test(v.tag))?.tag;
    const section =
      group === "thead" || group === "tfoot"
        ? group
        : i === 0 &&
            (cells.every(
              (q) => q.tag === "th" || q.attrs.role === "columnheader",
            ) ||
              grid) &&
            !cells.some((q) => q.attrs.scope === "row")
          ? "thead"
          : "tbody";
    const line = [];
    for (const cell of cells) {
      const a = cell.attrs;
      const role = a.role;
      const header =
        cell.tag === "th" ||
        role === "columnheader" ||
        role === "rowheader" ||
        (grid && section === "thead");
      const scope = /^(?:row|col|rowgroup|colgroup)$/.test(a.scope)
        ? a.scope
        : role === "columnheader"
          ? "col"
          : role === "rowheader"
            ? "row"
            : "";
      let value = cleaned(render(cell));
      // Preserve a column's full label when the cell also carries a
      // compact prefix for smaller screens, e.g. Pro + Professional.
      if (
        role === "columnheader" &&
        kids(cell).length === 2 &&
        kids(cell).every((v) => v.tag === "span" && !kids(v).length)
      ) {
        const [short, long] = kids(cell).map((v) => norm(text(v)));
        if (
          short.length >= 3 &&
          long.length > short.length &&
          long.startsWith(short) &&
          value.plain === short + long
        )
          value = pair(long, escape(long));
      }
      // An accessible status can be the only explanation of a dash or
      // check mark. Require an explicit decorative sibling with that symbol.
      if (/^[\p{Pd}\p{So}\p{Sm}]$/u.test(value.md)) {
        const status = find(
          cell,
          (v) =>
            /(?:^|\s)(?:sr-only|visually-hidden|screen-reader-text)(?:\s|$)/.test(cls(v)) &&
            v.attrs["aria-hidden"] !== "true" &&
            !kids(v).length &&
            kids(v.parent).some(
              (q) => q.attrs["aria-hidden"] === "true" && norm(text(q)) === value.md,
            ),
        );
        const label = norm(text(status));
        if (label.length <= 100 && /[\p{L}\p{N}]/u.test(label))
          value = pair(label, escape(label));
      }
      if (!value.md && a["aria-label"]) {
        const label = norm(a["aria-label"]);
        value = pair(label, escape(label));
      }
      const md = value.md
        .replace(/^```[\s\S]*?^```$/gm, (m) => m.replace(/\n/g, " "))
        .replace(/ *\n+/g, "<br>");
      line.push({
        tag: header ? "th" : "td",
        scope,
        colspan: span(a, "colspan"),
        rowspan: span(a, "rowspan"),
        plain: value.plain,
        unfolded: value.md,
        md,
      });
    }
    matrix.push({ section, line });
  }
  if (!matrix.length) return;
  if (!matrix.some((r) => r.line.some((c) => c.md))) return pair();
  const cap = kids(n).find((q) => q.tag === "caption");
  const caption = cap ? cleaned(render(cap)) : pair();
  if (
    !cap &&
    matrix.every((r) => r.line.length === 1 && r.line[0].tag === "td") &&
    !find(n, (q) => q.tag === "math")
  )
    return join(
      matrix.map((r) => pair(r.line[0].plain, r.line[0].unfolded)),
      "\n\n",
    );
  // Pipe tables cannot represent spans. Reserve slots in the projection,
  // retaining each source cell once. Bound work for arbitrary spans.
  const occupied = [],
    lines = [];
  let width = 0;
  const plain = matrix
    .map((r) => r.line.map((c) => c.plain).join(" "))
    .join("\n");
  const fallback = () =>
    pair(
      block(plain),
      block(matrix.map((r) => r.line.map((c) => c.md).join(" ")).join("\n\n")),
    );
  for (const [i, { line }] of matrix.entries()) {
    const parts = [];
    for (const cell of line) {
      while (occupied[parts.length] > i) parts.push("");
      if ((parts.length + cell.colspan) * matrix.length > 100000)
        return fallback();
      for (let j = 0; j < cell.colspan; j++) {
        occupied[parts.length] = i + cell.rowspan;
        parts.push(j === 0 ? cell.md.replace(/\|/g, "\\|") : "");
      }
    }
    width = Math.max(width, parts.length);
    lines.push(parts);
  }
  const md = lines.map((line) =>
    markedRow(line.concat(Array(width - line.length).fill(""))),
  );
  md.splice(1, 0, markedRow(Array(width).fill("---")));
  const value = cleaned(
    pair(
      (caption.plain ? block(caption.plain) : "") + block(plain),
      (caption.md ? block(norm(caption.md)) : "") + block(md.join("\n")),
    ),
  );
  records?.push({ source: value.md, caption: caption.md, matrix });
  return pair(block(value.plain), block(value.md));
}

// Only fixed tags, validated scopes and numeric spans. All cell text passes
// through the same Markdown and HTML allowlist as the rest of the document.
export function tableMarkup({ matrix, caption }, inline) {
  let out =
      "<table>" + (caption ? "<caption>" + inline(caption) + "</caption>" : ""),
    group = "";
  for (const { section, line } of matrix) {
    if (group !== section) {
      if (group) out += "</" + group + ">";
      group = section;
      out += "<" + group + ">";
    }
    out += "<tr>";
    for (const { tag, scope, colspan, rowspan, md } of line) {
      out +=
        "<" +
        tag +
        (scope ? ' scope="' + scope + '"' : "") +
        (colspan > 1 ? ' colspan="' + colspan + '"' : "") +
        (rowspan > 1 ? ' rowspan="' + rowspan + '"' : "") +
        ">" +
        inline(md) +
        "</" +
        tag +
        ">";
    }
    out += "</tr>";
  }
  return out + "</" + group + "></table>";
}
