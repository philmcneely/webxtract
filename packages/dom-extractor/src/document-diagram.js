import { text, norm } from "./document-utils.js";

// Rebuild small self-contained diagrams, not live SVG. No URLs, page CSS, IDs,
// embedded documents, animation or events. Complex plots use a text summary.
const names = new Set(
  "svg g circle ellipse line path polygon polyline rect text tspan title desc".split(
    " ",
  ),
);
const geometry = new Set(
  "x y x1 x2 y1 y2 cx cy r rx ry dx dy width height viewbox stroke-width stroke-dasharray opacity fill-opacity stroke-opacity font-size points".split(
    " ",
  ),
);
// Common utility palette midtones (400, 500, 600), in light mode.
// A host may customize its palette. Never copy CSS functions into a diagram.
const colors = new Map([
  ["slate", "94a3b864748b475569"],
  ["gray", "9ca3af6b72804b5563"],
  ["zinc", "a1a1aa71717a52525b"],
  ["neutral", "a3a3a3737373525252"],
  ["stone", "a8a29e78716c57534e"],
  ["red", "f87171ef4444dc2626"],
  ["orange", "fb923cf97316ea580c"],
  ["amber", "fbbf24f59e0bd97706"],
  ["yellow", "facc15eab308ca8a04"],
  ["lime", "a3e63584cc1665a30d"],
  ["green", "4ade8022c55e16a34a"],
  ["emerald", "34d39910b981059669"],
  ["teal", "2dd4bf14b8a60d9488"],
  ["cyan", "22d3ee06b6d40891b2"],
  ["sky", "38bdf80ea5e90284c7"],
  ["blue", "60a5fa3b82f62563eb"],
  ["indigo", "818cf86366f14f46e5"],
  ["violet", "a78bfa8b5cf67c3aed"],
  ["purple", "c084fca855f79333ea"],
  ["fuchsia", "e879f9d946efc026d3"],
  ["pink", "f472b6ec4899db2777"],
  ["rose", "fb7185f43f5ee11d48"],
]);
function paint(name, fallback) {
  if (/^(?:none|white|black|transparent)$/.test(name)) return name;
  if (/^background-color\b/.test(name)) return "Canvas";
  const m = /^(?:color-)?([a-z]+)-([456])00$/.exec(name);
  const shades = m && colors.get(m[1]);
  return shades ? "#" + shades.slice((m[2] - 4) * 6, (m[2] - 3) * 6) : fallback;
}
const weights = new Map([
  ["normal", 400],
  ["medium", 500],
  ["semibold", 600],
  ["bold", 700],
  ["extrabold", 800],
  ["black", 900],
]);
function attribute(k, v) {
  if (geometry.has(k)) return v.length <= 220 && /^[-+.,\d%\seE]+$/.test(v);
  if (k === "preserveaspectratio")
    return /^(?:none|x(?:Min|Mid|Max)Y(?:Min|Mid|Max)(?: (?:meet|slice))?)$/.test(
      v,
    );
  if (k === "d")
    return v.length <= 12000 && /^[MmLlHhVvCcSsQqTtAaZzEe\d ,.+-]+$/.test(v);
  if (k === "fill" || k === "stroke")
    return /^(?:#[0-9a-f]{3,8}|[a-z]+)$/i.test(v);
  if (k === "transform")
    return /^(?:(?:translate|scale|rotate|matrix|skewX|skewY)\([-+.,\d\seE]+\)\s*)+$/.test(
      v,
    );
  if (k === "text-anchor" || k === "dominant-baseline")
    return /^[a-z-]+$/.test(v);
  if (k === "xmlns") return v === "http://www.w3.org/2000/svg";
  return false;
}
function accessibleName(label) {
  const safe = norm(label)
    .replaceAll("&", "&amp;")
    .replaceAll('"', "&quot;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
  return ' role="img" aria-label="' + safe + '"';
}
export function staticDiagram(root) {
  if (
    !root.attrs.viewbox ||
    (root.attrs["aria-hidden"] === "true" &&
      root.parent.attrs.role !== "img" &&
      !(
        root.attrs.width === "100%" &&
        root.attrs.height === "100%" &&
        norm(text(root))
      ))
  )
    return;
  let count = 0,
    shape = false,
    invalid = false;
  function build(n, depth) {
    if (++count > 160 || depth > 12) {
      invalid = true;
      return "";
    }
    if (typeof n === "string")
      return n.trim()
        ? norm(n).replace(
            /[&<>]/g,
            (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c],
          )
        : "";
    if (!names.has(n.tag) || (depth && n.tag === "svg")) {
      invalid = true;
      return "";
    }
    if (/^(?:circle|rect|line|path|polygon|ellipse|polyline)$/.test(n.tag))
      shape = true;
    let tag = "<" + n.tag;
    // With no stylesheet, gridlines need lighter strokes and an area
    // path must not obscure its line and tick labels with a solid fill.
    const classes = n.attrs.class || "";
    if (
      n.tag === "line" &&
      /\bgrid-?line\b/i.test(classes) &&
      !n.attrs.stroke
    ) {
      if (!n.attrs["stroke-opacity"]) tag += ' stroke-opacity="0.2"';
      tag += ' stroke="currentColor"';
    }
    if (n.tag === "text" || n.tag === "tspan") {
      const size =
        !n.attrs["font-size"] &&
        classes.match(/(?:^|\s)text-\[(\d{1,2})px\](?:\s|$)/)?.[1];
      const weight = weights.get(
        classes.match(/(?:^|\s)font-([a-z]+)(?:\s|$)/)?.[1],
      );
      if (weight)
        tag +=
          ' style="' +
          (size ? "font-size:" + size + "px;" : "") +
          "font-weight:" +
          weight +
          '"';
      else if (size) tag += ' font-size="' + size + '"';
    }
    for (const token of classes.split(/\s+/)) {
      const match = /^(fill|stroke)-([a-z]+(?:-\d+)?)$/.exec(token);
      if (!match) continue;
      const [, key, name] = match;
      if (n.attrs[key] || tag.includes(" " + key + "=")) continue;
      // Widths, opacity and cap styles are not paint values.
      if (/^(?:opacity|width|linecap|linejoin|dash|rule)\b/.test(name))
        continue;
      tag += " " + key + '="' + paint(name, "currentColor") + '"';
    }
    const area =
      n.tag === "path" && /\b(?:path-area|area-path)\b/.test(classes);
    if (
      n.tag === "path" &&
      !n.attrs.fill &&
      !tag.includes(" fill=") &&
      (area || /\b(?:path-line|line-path)\b/.test(classes))
    ) {
      if (!area && !n.attrs.stroke && !tag.includes(" stroke="))
        tag += ' stroke="currentColor"';
      tag += ' fill="none"';
    }
    for (const [key, raw] of Object.entries(n.attrs)) {
      let value = raw.trim();
      if (/^(?:fill|stroke)$/.test(key)) {
        const variable = /^(?:light-dark\(\s*)?var\(--([\w-]+)\)/.exec(value);
        if (variable)
          value = paint(
            variable[1],
            key === "fill" && n.tag !== "text" ? "none" : "currentColor",
          );
      }
      if (
        attribute(key, value) ||
        (!depth &&
          key === "aria-hidden" &&
          value === "true" &&
          !n.attrs["aria-label"])
      )
        tag +=
          " " +
          (key === "viewbox"
            ? "viewBox"
            : key === "preserveaspectratio"
              ? "preserveAspectRatio"
              : key) +
          '="' +
          value +
          '"';
    }
    if (
      !area &&
      (n.tag === "path" || n.tag === "line") &&
      !tag.includes(" stroke=") &&
      (!tag.includes(" fill=") || tag.includes(' fill="none"'))
    )
      tag += ' stroke="currentColor"';
    // The lightweight HTML tree can nest siblings under a self-closed
    // shape. A shape never contains other visible SVG elements.
    const children = n.children.map((q) => build(q, depth + 1)).join("");
    const end = "</" + n.tag + ">";
    if (!depth && n.attrs["aria-label"])
      tag += accessibleName(n.attrs["aria-label"]);
    return (
      tag +
      ">" +
      (/^(?:circle|rect|line|path|polygon|ellipse|polyline)$/.test(n.tag)
        ? end + children
        : children + end)
    );
  }
  // Separate adjacent text labels even when grouped in nested tick marks.
  const svg = build(root, 0);
  const last = svg.lastIndexOf("</text>");
  const raw =
    last < 0
      ? svg
      : svg.slice(0, last).replaceAll("</text>", "</text> ") + svg.slice(last);
  if (!shape || invalid || raw.length >= 16000) return;
  // The HTML projection no longer has the surrounding accessibility wrapper.
  // Expose the standalone diagram and inherit the wrapper's accessible name.
  const label =
    root.parent.attrs.role === "img" && root.parent.attrs["aria-label"];
  if (!norm(text(root)) && !root.attrs["aria-label"] && !label) return;
  let diagram = raw;
  if (!root.attrs["aria-label"]) {
    if (root.attrs["aria-hidden"] === "true")
      diagram = raw.replace(' aria-hidden="true"', "");
    if (label) diagram = "<svg" + accessibleName(label) + diagram.slice(4);
  }
  if (diagram.length < 16000) return { source: raw, diagram };
}
