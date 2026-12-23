// These helpers operate on the same small nodes as the article classifier.
export const cls = (n) => n?.attrs?.class || "";
export const kids = (n) => n.children.filter((c) => typeof c !== "string");
export function find(n, p) {
  for (const c of n.iterElements()) if (p(c)) return c;
}

export function text(n, depth = 0) {
  if (!n || depth > 160) return "";
  if (typeof n === "string") return n;
  let out = "";
  for (const c of n.children) out += text(c, depth + 1);
  return out;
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
export const escape = (s) => !/[<>&\\`*_\[\]]/.test(s) ? s : s
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/&lt;([\w.+-]+@[\w.-]+)&gt;/g, "<$1>")
    .replace(/([\\`*_[\]])/g, "\\$1");
export const norm = (s) => /[^\S ]|  /.test(s) ? s.replace(/\s+/g, " ").trim() : s.trim();
export const block = (s) => (s ? "\n\n" + s + "\n\n" : "");
export const pair = (plain = "", md = plain) => ({ plain, md });
export function join(parts, separator = "") {
  if (!parts.length) return pair();
  let plain = parts[0].plain, md = parts[0].md;
  for (let i = 1; i < parts.length; i++) {
    plain += separator + parts[i].plain;
    md += separator + parts[i].md;
  }
  return pair(plain, md);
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
    source.attrs.language ||
    source.attrs["data-lang"] ||
    source.attrs["data-language"] ||
    cls(source).match(/(?:^|\s)(?:lang(?:uage)?-)([\w+#.-]+)/)?.[1];
  let language = lang || (source.classes().includes("lean") ? "lean" : null);
  const highlighter = source
    .ancestors()
    .find((v) => /\b(?:language-[\w-]+|highlight)\b/.test(cls(v)));
  if (!language && highlighter) {
    const scope =
      highlighter.ancestors().find((v) => /\blanguage-\w/.test(cls(v))) ||
      highlighter;
    language =
      cls(scope).match(/\blanguage-([\w+#.-]+)/)?.[1] ||
      cls(scope).match(/\bhighlight\s+([\w+#.-]+)/)?.[1];
  }
  function raw(c, d = 0) {
    if (d > 160) return "";
    if (typeof c === "string") return c;
    if (c.tag === "br") return "\n";
    if (
      /^(script|style|button|svg)$/.test(c.tag) ||
      /(?:^|\s)(?:lineno\w*|code__header|hover-container|line-numbers?-rows|gutter|rouge-gutter|ln|lnt|hljs-ln-numbers)(?:\s|$)/i.test(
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
    return c.tag === "tr" || /ec-line|flex-row/.test(cls(c))
      ? s.trimEnd() + "\n"
      : s;
  }
  let code = (
    Array.isArray(n)
      ? n.map((v) => raw(v).replace(/\n$/, "")).join("\n")
      : raw(n)
  ).replace(/^\n|\n+$/g, "");
  if (source.tag === "table")
    code = code
      .split("\n")
      .filter((line) => line.trim())
      .join("\n");
  if (source.classes().includes("js-file-line-container")) code = code.trim();
  if (language === "plaintext" || language?.startsWith("highlight-source-"))
    language = "";
  if (
    !language &&
    /^\s*[\w+#.-]{1,24}\n/.test(code) &&
    find(source, (n) => n.classes().includes("cm-content"))
  ) {
    language = code.trimStart().split("\n", 1)[0].toLowerCase();
    code = code
      .trimStart()
      .slice(language.length + 1)
      .replace(/\n{3,}/g, "\n\n");
  }
  if (language === "lean") code = code.trim();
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

// Display indentation at four-column tab stops in the Markdown projection.
// Leave literal source available to HTML and codeBlocks consumers. Be
// conservative around multiline strings and tab-sensitive languages.
export function codePreview(md, blocks) {
  if (!md.includes("\t")) return md;
  let cursor = 0;
  const parts = [];
  for (const { code, language } of blocks) {
    if (
      !/^(?:js|javascript|ts|typescript|json|css|java|c|cpp|csharp|go)$/i.test(
        language,
      ) ||
      !/^ *\t/m.test(code) ||
      /\x60|\\\r?\n|"""|[@R]"/.test(code)
    )
      continue;
    const fence = delimiter(code, 3);
    const prefix = fence + language + "\n";
    const at = md.indexOf(prefix + code + "\n" + fence, cursor);
    if (at < 0 || (at && md[at - 1] !== "\n")) continue;
    const start = at + prefix.length;
    const display = code.replace(/^[ \t]+/gm, (indent) => {
      let col = 0;
      for (const c of indent) col += c === "\t" ? 4 - (col % 4) : 1;
      return " ".repeat(col);
    });
    parts.push(md.slice(cursor, start), display);
    cursor = start + code.length;
  }
  return parts.length ? parts.join("") + md.slice(cursor) : md;
}

// Collapse inter-block whitespace without editing blank lines inside source.
function normalizeMarkdown(markdown) {
  let math = false,
    fence = 0,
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
    if (marker) {
      // A flush-left fence already terminates a list, unlike an indented
      // continuation. Keep the example next to the instruction above it.
      if (
        blank &&
        marker[0] === marker[1] &&
        /^(?:\d+\.|[-+*]) /.test(lines.at(-2))
      )
        lines.pop();
      fence = marker[1].length;
    }
    if (line === "$$") {
      // Keep consecutive display environments distinct in the Markdown
      // projection, including table rows rendered as standalone equations.
      if (!math && blank && lines.at(-2) === "$$")
        lines[lines.length - 1] = " ";
      lines.push(line);
      blank = false;
      math = !math;
      continue;
    }
    if (math) {
      lines.push(line);
      continue;
    }
    if (
      /^ +$/.test(line) &&
      line.length === 2 &&
      (lines.at(-1)?.endsWith("  ") || (blank && lines.at(-2)?.endsWith("|")))
    ) {
      if (lines.at(-1) !== "  ") lines.push(line);
      continue;
    }
    if (line && !/^\s| $| [,.]|  [”’]/.test(line)) {
      lines.push(line);
      blank = false;
    } else if (!line.trim()) {
      if (!blank) lines.push("");
      blank = true;
    } else {
      lines.push(
        /^(?:> )+ *$/.test(line)
          ? line
          : line
              .replace(
                /\$[^$\n]{1,8192}\$|(?<![:$]) +([,.])/g,
                (s, p) => p || s,
              )
              .replace(/ {2,}(?=[”’])/g, " ")
              .replace(/ {3,}$/, "")
              .replace(/(?<! ) $/, "")
              .replace(/^( +)(?=[^\s])/, ""),
      );
      blank = false;
    }
  }
  return lines.join("\n");
}
