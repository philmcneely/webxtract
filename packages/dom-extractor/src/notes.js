import { cls, text, kids, norm, find } from "./document-utils.js";

// Map references to actual HTML nodes before visibility filtering. This lets
// a visible citation pull in a hidden definition without revealing its siblings.
export function collectNotes(all, base) {
  const targets = new Map(),
    refs = new Map(),
    definitions = new Map(),
    skip = new Set(),
    continuations = new Map();
  const numbered = new Map(),
    inline = new Map(),
    duplicates = new Map();
  const connect = (ref, def) => {
    if (!def || ref === def || ref.ancestors().includes(def)) return;
    if (!definitions.has(def)) definitions.set(def, definitions.size + 1);
    refs.set(ref, definitions.get(def));
  };
  const links = [];
  for (const n of all) {
    const a = n.attrs,
      c = cls(n);
    // The second pass only resolves reference candidates. Definitions can
    // be attached to arbitrary elements and are indexed in this first pass.
    if (n.tag==="sup" || a.href?.includes("#") || a["data-definition"] || (c && /foot|aside-link/.test(c))) links.push(n);
    if (a.id || a.name) targets.set(a.id || a.name, n);
    if (c === "footnote-footer" && kids(n)[0]?.tag === "a")
      skip.add(kids(n)[0]);
    if (c === "footnote-body-heading") {
      const marker = kids(n)[0],
        siblings = kids(n.parent),
        body = siblings[siblings.indexOf(n) + 1];
      if (marker?.attrs.id && body?.tag === "p") {
        inline.set(marker, body);
        skip.add(n);
        skip.add(marker);
      }
    }
    if (a["data-type"] === "footnote" && kids(n)[0]?.tag === "sup")
      skip.add(kids(n)[0]);
    if (c === "footdef") {
      const anchor = find(n, (q) => q.attrs.id);
      if (anchor) targets.set("label-" + anchor.attrs.id, n);
    }
    if (n.tag === "ol" && n.parent.tag === "aside" && a.start)
      kids(n).forEach((li, i) => targets.set("aside-" + (+a.start + i), li));
    if (n.tag === "a") {
      const back = a.href?.match(/#_ftnref(\d+)$/);
      if (back) {
        targets.set(
          "_ftn" + back[1],
          n.ancestors().find((v) => v.tag === "p"),
        );
        skip.add(n);
      }
      if (
        /(?:fnref|fnanchor|ftnt_ref|footnote-ref|cite_ref)/i.test(
          a.href?.split("#")[1] || "",
        ) ||
        /backref|backlink|footnote-back|footnote-to-top/.test(c) ||
        a.role === "doc-backlink" ||
        (a.href?.startsWith("#") && /^[↩↵]/.test(text(n)))
      )
        skip.add(n);
    }
    if (
      /(?:^|\s)(inline-footnote|footnote-container|ltx_role_footnote)(?:\s|$)/.test(
        c,
      )
    ) {
      const inner = find(n, (v) =>
        /^(footnoteContent|footnote|ltx_note_content)$/.test(cls(v)),
      );
      if (inner) {
        for (const v of kids(inner))
          if (/ltx_note_mark|ltx_tag_note/.test(cls(v))) skip.add(v);
        const key = norm(
          inner.children.map((v) => (skip.has(v) ? "" : text(v))).join(""),
        );
        if (key && !duplicates.has(key)) duplicates.set(key, inner);
        if (key) inline.set(n, duplicates.get(key));
      }
    }
    if (n.tag !== "p") continue;
    const first = n.children.find((v) => typeof v !== "string" || v.trim());
    if (!first?.tag) continue;
    const marker = first.tag === "b" ? kids(first)[0] : first;
    if (!marker || !["strong", "sup"].includes(marker.tag)) continue;
    const num = norm(text(marker));
    if (!/^\d{1,4}$/.test(num)) continue;
    numbered.set(num, { n, marker });
  }
  // A run of named anchors in one paragraph represents several separate notes.
  for (const n of all) {
    if (n.tag !== "p" || !/^footnotes?$/i.test(n.attrs.id)) continue;
    let part;
    for (const ch of n.children) {
      if (ch.tag === "a" && ch.attrs.name) {
        part = Object.assign(Object.create(Object.getPrototypeOf(n)), n, {
          children: [],
        });
        targets.set(ch.attrs.name, part);
        skip.add(n);
      } else if (part) part.children.push(ch);
    }
  }
  // LaTeXML references may be absolute URLs. Resolve only bibliography
  // entries actually present in this document and keep bibliography order.
  const bibliography = new Map();
  for (const n of links) {
    if (n.tag !== "a" || !n.classes().includes("ltx_ref")) continue;
    const id = n.attrs.href?.split("#")[1],
      def = targets.get(id);
    if (
      def?.classes().includes("ltx_bibitem") &&
      n.ancestors().some((q) => q.tag === "cite")
    )
      bibliography.set(n, def);
  }
  if (bibliography.size) {
    const defs = new Set(bibliography.values());
    for (const def of all)
      if (defs.has(def)) {
        definitions.set(def, definitions.size + 1);
        for (const q of kids(def))
          if (q.classes().includes("ltx_tag_bibitem")) skip.add(q);
      }
    for (const [n, def] of bibliography) connect(n, def);
  }
  for (const [marker, body] of inline)
    if (skip.has(marker) && marker.attrs.id) targets.set(marker.attrs.id, body);
  for (const n of links) {
    if (skip.has(n)) continue;
    const a = n.attrs,
      p = n.parent;
    if (
      n.tag === "a" &&
      a.href?.includes("#") &&
      n.classes().includes("footnote-anchor")
    ) {
      const [page, id] = a.href.split("#");
      const link = targets.get(id);
      // Resolve reciprocal absolute links only for a definition on this page.
      if (
        a.id &&
        link?.parent.classes().includes("footnote") &&
        link.attrs.href?.endsWith("#" + a.id) &&
        (!page ||
          page === base?.split(/[?#]/)[0] ||
          page === link.attrs.href.split("#")[0])
      ) {
        skip.add(link);
        connect(n, link.parent);
        continue;
      }
    }
    if (
      n.tag === "a" &&
      p.classes().includes("fn") &&
      a.href?.startsWith("#") &&
      /^\d+$/.test(text(n))
    ) {
      const def = targets.get(a.href.slice(1));
      if (def?.tag === "p" && norm(text(def)).startsWith(text(n) + ". ")) {
        const seen = definitions.has(def);
        connect(n, def);
        if (
          seen ||
          !def.parent
            .classes()
            .some((name) => /^(?:notes?|footnotes?|endnotes?)$/i.test(name))
        )
          continue;
        const extra = [];
        for (
          let q = def.parent.children, i = q.indexOf(def) + 1;
          i < q.length;
          i++
        ) {
          if (typeof q[i] === "string" && !q[i].trim()) continue;
          if (
            q[i].tag !== "p" ||
            q[i].attrs.id ||
            /^\d+\. /.test(norm(text(q[i])))
          )
            break;
          extra.push(q[i]);
          skip.add(q[i]);
        }
        continuations.set(def, extra);
        continue;
      }
    }
    if (cls(n) === "footnoteref" && a.id?.startsWith("footnoteref-")) {
      connect(n, targets.get(a.id.replace("footnoteref-", "footnote-")));
      continue;
    }
    if (
      n.tag === "sup" &&
      cls(n) === "footnote-ref" &&
      /^ft-\d+$/.test(p.attrs.id)
    ) {
      connect(p, targets.get("fn" + norm(text(n))));
      continue;
    }
    if (
      n.tag === "a" &&
      a["data-type"] === "noteref" &&
      a.href?.includes("#")
    ) {
      connect(n, targets.get(a.href.split("#")[1]));
      continue;
    }
    if (
      n.tag === "a" &&
      n.classes().includes("footnote-reference") &&
      a.href?.startsWith("#") &&
      !targets.has(a.href.slice(1))
    )
      skip.add(n);
    if (inline.has(n)) {
      connect(n, inline.get(n));
      continue;
    }
    if (n.tag === "sup" && !kids(n).length) {
      const item = numbered.get(norm(text(n)));
      if (item && item.n.nodeId > n.nodeId && item.marker !== n) {
        connect(n, item.n);
        skip.add(item.marker);
        continue;
      }
    }
    const id =
      n.tag === "sup" && /\bcaption\b/.test(cls(n))
        ? "footnote-" + norm(text(n))
        : cls(n) === "footref"
          ? "label-" + a.for
          : a["data-definition"] ||
            (/aside-link/.test(cls(n))
              ? "aside-" + norm(text(n))
              : a.href?.startsWith("#")
                ? a.href.slice(1)
                : null);
    if (!id || !targets.has(id)) continue;
    if (/^ref\d+$/.test(id) && targets.get(id)?.attrs.href?.startsWith("#")) {
      skip.add(n);
      continue;
    }
    if (
      !a["data-definition"] &&
      !/^(?:easy-footnote-bottom|label-|aside-|_?f(?:n|ootnote|tn)|note[-_:]?\d|cite_note|endnote|r(?:ef)?[-_]?\d)/i.test(
        id,
      ) &&
      p.tag !== "sup" &&
      !/footnote|noteref/i.test(cls(n) + " " + a.role) &&
      !kids(n).some((v) => v.tag === "sup")
    )
      continue;
    let def = targets.get(id);
    if (!def || def === n || skip.has(n)) continue;
    if (def.tag === "sup" && /footnote-definition/.test(cls(def.parent)))
      def = def.parent;
    if (def.tag === "a" || (def.tag === "span" && !text(def).trim())) {
      const outer = def
        .ancestors()
        .find(
          (q) => /^(?:li|p|aside|dd)$/.test(q.tag) || cls(q) === "reference",
        );
      if (outer) {
        skip.add(def);
        def = outer;
      }
    }
    connect(n, def);
  }
  // Continue numbered notes across lists and adjacent paragraphs after a
  // separator, but leave ordinary paragraphs following isolated notes alone.
  for (const { n } of numbered.values()) {
    if (!definitions.has(n) || cls(n) === "footnote") continue;
    const siblings = kids(n.parent),
      i = siblings.indexOf(n);
    const parts = [];
    const afterRule = siblings.slice(0, i).some((v) => v.tag === "hr");
    for (const v of siblings.slice(i + 1)) {
      if (v.tag === "p" && !norm(text(v))) continue;
      if (
        definitions.has(v) ||
        !["ul", "ol", "p"].includes(v.tag) ||
        (v.tag === "p" && !afterRule)
      )
        break;
      parts.push(v);
      skip.add(v);
    }
    continuations.set(n, parts);
  }
  return { refs, definitions, skip, continuations };
}
