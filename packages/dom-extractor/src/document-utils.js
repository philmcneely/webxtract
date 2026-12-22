// These helpers operate on the same small nodes as the article classifier.
export const cls = (n) => n?.attrs?.class || "";
export const kids = (n) => n.children.filter((c) => typeof c !== "string");
export function find(n, p) {
  for (const c of n.iterElements()) if (p(c)) return c;
}

export function text(n, depth = 0) {
  if (!n || depth > 160) return "";
  if (typeof n === "string") return n;
  return n.children.map((c) => text(c, depth + 1)).join("");
}
export function urlOf(s, base, link = false) {
  if (typeof s !== "string" || !s.trim()) return "";
  s = s.trim().replace(/[\u0000-\u001f\u007f]/g, "");
  try {
    const u = new URL(s, base || "https://relative.invalid/");
    if (!/^https?:$/.test(u.protocol) && !(link && u.protocol === "mailto:"))
      return "";
    const v = !base && !/^(?:https?:)?\/\//i.test(s) ? s : u.href;
    return v.replace(/[\s()<>\\"]/g, (c) => "%" + c.charCodeAt(0).toString(16));
  } catch {
    return "";
  }
}
export const escape = (s) =>
  s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/([\\`*_[\]~])/g, "\\$1");
export const norm = (s) => s.replace(/\s+/g, " ").trim();
export const block = (s) => (s ? "\n\n" + s + "\n\n" : "");
export const pair = (plain = "", md = plain) => ({ plain, md });
export function join(parts, separator = "") {
  return pair(
    parts.map((p) => p.plain).join(separator),
    parts.map((p) => p.md).join(separator),
  );
}
export function cleaned(p) {
  return pair(
    p.plain
      .replace(/[ \t]*\n[ \t]*/g, "\n")
      .replace(/[ \t]+/g, " ")
      .replace(/\n{3,}/g, "\n\n")
      .trim(),
    normalizeMarkdown(p.md),
  );
}
export function fenced(n, blocks) {
  const source = Array.isArray(n) ? n[0] : n;
  const lang =
    source.attrs["data-lang"] ||
    source.attrs["data-language"] ||
    cls(source).match(/(?:^|\s)(?:lang(?:uage)?-)([\w+#.-]+)/)?.[1];
  let language = lang || (source.classes().includes("lean") ? "lean" : null);
  function raw(c, d = 0) {
    if (d > 160) return "";
    if (typeof c === "string") return c;
    if (c.tag === "br") return "\n";
    if (
      /^(script|style|button|svg)$/.test(c.tag) ||
      /(?:^|\s)(?:lineno\w*|hover-container|line-numbers?-rows|gutter|rouge-gutter|ln|lnt|hljs-ln-numbers)(?:\s|$)/i.test(
        cls(c),
      )
    )
      return "";
    if (
      (/user-select:\s*none/.test(c.attrs.style) ||
        /select-none|text-primary-44/.test(cls(c))) &&
      /^\s*\d+\s*$/.test(text(c))
    )
      return "";
    language ||=
      c.attrs["data-lang"] || cls(c).match(/(?:^|\s)language-([\w+#.-]+)/)?.[1];
    const s = c.children.map((v) => raw(v, d + 1)).join("");
    return c.tag === "tr" || /flex-row/.test(cls(c)) ? s.trimEnd() + "\n" : s;
  }
  const code = (
    Array.isArray(n)
      ? n.map((v) => raw(v).replace(/\n+$/, "")).join("\n")
      : raw(n)
  ).replace(/^\n|\n+$/g, "");
  if (!code.trim()) return pair();
  language = /^[\w#+.-]{1,40}$/.test(language || "") ? language : "";
  const fence = delimiter(code, 3);
  blocks.push({ language, code });
  return pair(
    block(code),
    block(fence + language + "\n" + code + "\n" + fence),
  );
}

export function delimiter(s, min = 1) {
  for (const m of s.matchAll(/`+/g)) min = Math.max(min, m[0].length + 1);
  return "`".repeat(min);
}

// Collapse inter-block whitespace without editing blank lines inside source.
function normalizeMarkdown(markdown) {
  let fence = 0,
    blank = false;
  const lines = [];
  for (const line of markdown.trim().split("\n")) {
    const marker = line.match(/^ *([`]{3,})/);
    if (fence) {
      lines.push(line);
      if (marker && marker[1].length >= fence && line.trim() === marker[1])
        fence = 0;
      continue;
    }
    if (marker) fence = marker[1].length;
    if (!line.trim()) {
      if (!blank) lines.push("");
      blank = true;
    } else {
      lines.push(line);
      blank = false;
    }
  }
  return lines.join("\n");
}
