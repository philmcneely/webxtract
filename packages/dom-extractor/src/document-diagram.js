import { text, norm } from "./document-utils.js";

// Rebuild small self-contained diagrams, not live SVG. No URLs, CSS, IDs,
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
    if (n.tag === "text" && !n.attrs["font-size"]) {
      const size = classes.match(/(?:^|\s)text-\[(\d{1,2})px\](?:\s|$)/);
      if (size) tag += ' font-size="' + size[1] + '"';
    }
    // Retain contrast for utility-styled shapes without importing page CSS.
    if (!n.attrs.fill && /(?:^|\s)fill-(?!none\b)[\w-]+/.test(classes))
      tag += ' fill="currentColor"';
    if (
      !n.attrs.stroke &&
      !tag.includes(" stroke=") &&
      /(?:^|\s)stroke-(?!none\b)[a-z]+-\d+/.test(classes)
    )
      tag += ' stroke="currentColor"';
    const area =
      n.tag === "path" && /\b(?:path-area|area-path)\b/.test(classes);
    if (
      n.tag === "path" &&
      !n.attrs.fill &&
      (area || /\b(?:path-line|line-path)\b/.test(classes))
    ) {
      if (!area && !n.attrs.stroke) tag += ' stroke="currentColor"';
      tag += ' fill="none"';
    }
    for (const [key, raw] of Object.entries(n.attrs)) {
      let value = raw.trim();
      if (/^(?:fill|stroke)$/.test(key) && /^var\(/.test(value))
        value = key === "fill" && n.tag !== "text" ? "none" : "currentColor";
      if (attribute(key, value))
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
      tag +=
        ' role="img" aria-label="' +
        n.attrs["aria-label"]
          .replaceAll("&", "&amp;")
          .replaceAll('"', "&quot;")
          .replaceAll("<", "&lt;")
          .replaceAll(">", "&gt;")
          .replace(/\s+/g, " ") +
        '"';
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
  if (
    shape &&
    !invalid &&
    raw.length < 16000 &&
    (norm(text(root)) || root.attrs["aria-label"])
  )
    return raw;
}
