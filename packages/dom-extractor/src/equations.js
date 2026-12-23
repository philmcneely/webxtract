import {
  cls,
  find,
  text,
  escape,
  pair,
  block,
  delimiter,
} from "./document-utils.js";

// Prefer the author's source. Translate presentation MathML only when it
// is the best remaining representation, including MathJax assistive trees.
const names =
  "alpha beta gamma delta epsilon zeta eta theta iota kappa lambda mu nu xi pi rho sigma tau upsilon phi chi psi omega Gamma Delta Theta Lambda Xi Pi Sigma Upsilon Phi Psi Omega sum prod int infty partial nabla times cdot cdot neq leq geq pm rightarrow in forall exists approx ldots hdots phi mp sqrt".split(
    " ",
  );
const commands = new Map(
  Array.from("αβγδεζηθικλμνξπρστυφχψωΓΔΘΛΞΠΣΥΦΨΩ∑∏∫∞∂∇×⋅·≠≤≥±→∈∀∃≈…⋯ϕ∓√").map(
    (c, i) => [c, names[i]],
  ),
);
function symbol(c) {
  if (commands.has(c)) return "\\" + commands.get(c) + " ";
  if (c === "(" || c === "[") return "\\left" + c;
  if (c === ")" || c === "]") return "\\right" + c;
  if (c === "−") return "-";
  if (/[\u2061-\u2064]/.test(c)) return " ";
  return c;
}
// A missing endpoint on a one-sided fence needs an invisible TeX delimiter.
function fence(side, value) {
  const mark = value.trim();
  const named = {
    "{": "\\{",
    "}": "\\}",
    "⟨": "\\langle ",
    "⟩": "\\rangle ",
    "⌈": "\\lceil ",
    "⌉": "\\rceil ",
    "⌊": "\\lfloor ",
    "⌋": "\\rfloor ",
    "‖": "\\Vert ",
    "": ".",
  };
  if (/^[()[\]|.]$/.test(mark)) return side + mark;
  if (Object.hasOwn(named, mark)) return side + named[mark];
  return null;
}
function fencedMath(parts, a) {
  const open = a.open ?? "(",
    close = a.close ?? ")";
  const left = fence("\\left", open),
    right = fence("\\right", close);
  const separators = Array.from((a.separators ?? ",").replace(/\s/g, ""));
  const body = parts
    .map((v, i) => {
      if (!i) return v;
      const sep = separators[Math.min(i - 1, separators.length - 1)];
      return (sep ? symbol(sep).trimEnd() : "") + " " + v;
    })
    .join("");
  return left && right ? left + body + right : open + body + close;
}
function tex(n, d = 0) {
  if (!n || d > 120) return "";
  if (typeof n === "string")
    return Array.from(n.trim(), (c) =>
      commands.has(c)
        ? symbol(c)
        : Array.from(c.normalize("NFKC"), symbol).join(""),
    ).join("");
  const tag = n.tag.replace(/^mjx-/, ""),
    a = n.attrs;
  if (tag === "c") {
    const code = parseInt(cls(n).match(/mjx-c([A-Fa-f\d]+)/)?.[1], 16);
    return code > 0 && code <= 0x10ffff
      ? tex(String.fromCodePoint(code), d + 1)
      : "";
  }
  if (tag === "mtext") {
    // MathML collapses ordinary XML indentation but preserves nonbreaking
    // spaces. Keep them distinct until generated TeX has been compacted.
    const literal = text(n)
      .replace(/[ \t\r\n]+/g, " ")
      .replace(/^ | $/g, "");
    return literal ? "\\text{" + literal + "}" : "";
  }
  if (tag === "annotation" || tag === "annotation-xml" || tag === "mspace")
    return "";
  // MathJax CHTML stores numerator/denominator in layout wrappers and
  // places upper scripts before lower scripts. Plain MathML uses source order.
  if (n.tag === "mjx-surd") return "";
  if (n.tag === "mjx-munderover" && n.children[0]?.tag === "mjx-over") {
    const base = n.children.find((c) => c.tag === "mjx-box");
    if (base) return tex(base, d + 1) + "^{" + tex(n.children[0], d + 1) + "}";
  }
  if (n.tag === "mjx-msubsup") {
    const scripts = n.children
      .find((c) => c.tag === "mjx-script")
      ?.children.filter((c) => c.tag && c.tag !== "mjx-spacer");
    if (scripts?.length === 2)
      return (
        tex(n.children[0], d + 1) +
        "_{" +
        tex(scripts[1], d + 1) +
        "}^{" +
        tex(scripts[0], d + 1) +
        "}"
      );
  }
  const children =
    n.tag === "mjx-mfrac" && n.children[0]?.tag === "mjx-frac"
      ? n.children[0].children
      : n.children;
  // Discard indentation, but never compact empty positional operands.
  // An empty subscript, numerator or cell must not consume the next value.
  const positional =
    /^(?:mfrac|mroot|msub|msup|msubsup|munder|mover|munderover|mtr|mlabeledtr|mfenced)$/.test(
      n.tag,
    );
  const parts = [];
  for (const child of children) {
    const value = tex(child, d + 1);
    if (value || (positional && typeof child !== "string")) parts.push(value);
  }
  const [x = "", y = "", z = ""] = parts;
  const s = parts.join(/^(?:mi|mn|mo)$/.test(tag) ? "" : " ");
  switch (tag) {
    case "mfenced":
      return fencedMath(parts, a);
    case "mrow":
      if (
        parts.length === 3 &&
        x === "|" &&
        z === "|" &&
        y.startsWith("\\begin{aligned}") &&
        y.endsWith("\\end{aligned}")
      )
        return (
          "\\begin{vmatrix} " +
          y.slice("\\begin{aligned}".length, -"\\end{aligned}".length).trim() +
          " \\end{vmatrix}"
        );
      return s;
    case "mfrac":
      return (
        (a.linethickness === "0" ? "\\genfrac{}{}{0pt}{}" : "\\frac") +
        "{" +
        x +
        "}{" +
        y +
        "}"
      );
    case "msqrt":
      return "\\sqrt{" + s + "}";
    case "mroot":
      return "\\sqrt[" + y + "]{" + x + "}";
    case "msub":
    case "munder":
      return x + "_{" + y + "}";
    case "msup":
      return x + "^{" + y + "}";
    case "msubsup":
    case "munderover":
      return x + (y ? "_{" + y + "}" : "") + (z ? "^{" + z + "}" : "");
    case "mover":
      return "\\overset{" + y.trim().replace(/˙|̇/g, "\\cdot") + "}{" + x + "}";
    case "mlabeledtr":
      return (
        parts.slice(1).join(" ") +
        " " +
        x.replace(/\\text\{([()])\}/g, "$1").replace(/⋆/g, "\\star")
      );
    case "mtable":
      if (parts.length === 1 && n.children.some((c) => c.tag === "mlabeledtr"))
        return x;
      return "\\begin{aligned}" + parts.join(" \\\\ ") + "\\end{aligned}";
    case "mtr":
      return parts.join(" & ");
    case "mi":
      if (a.mathvariant === "bold") return "\\mathbf{" + s + "}";
  }
  return s;
}
function imageFormula(a) {
  if (/\\[a-z]+(?:\b|\{)/i.test(a.alt || "")) return a.alt;
  try {
    const u = new URL(a.src, "https://localhost/");
    const s = /codecogs\.com$/.test(u.hostname)
      ? u.search.slice(1)
      : u.searchParams.get("cht") === "tx"
        ? u.searchParams.get("chl")
        : u.pathname.split("/formula/")[1];
    return s ? decodeURIComponent(s) : "";
  } catch {
    return "";
  }
}
export function equation(n) {
  const a = n.attrs,
    t = n.tag,
    c = cls(n);
  let source =
    a["data-math"] ||
    a["data-tex"] ||
    a["data-latex"] ||
    (/hurmet-tex/.test(c) && a["data-entry"]);
  let converted = false;
  let display =
    a.display === "block" ||
    a.display === "true" ||
    /math-(?:display|block)|katex-display|aligncenter/.test(c);
  if (!source) {
    if (
      t === "img" &&
      /(?:^|\s)latex(?:\s|$)/i.test(c) &&
      a.alt &&
      /(?:latex\.php|[?&]latex=)/.test(a.src)
    )
      source = a.alt;
    else if (
      t === "img" &&
      (a.alt?.includes("\\") || /codecogs|\/formula\/|cht=tx/.test(a.src))
    )
      source = imageFormula(a);
    else if (t === "script" && /^math\/tex/.test(a.type)) {
      source = text(n);
      display = /display/.test(a.type);
    } else if (
      t === "math" ||
      t === "mjx-container" ||
      /(?:^|\s)(?:katex|katex-display|mwe-math-element)(?:\s|$)/.test(c)
    ) {
      const m = find(n, (q) => q.tag === "math");
      const annotation = find(
        n,
        (q) => q.tag === "annotation" && /tex/i.test(q.attrs.encoding),
      );
      display ||=
        m?.attrs.display === "block" && !c.includes("mwe-math-element");
      source = m?.attrs.alttext?.trim() || text(annotation).trim();
      if (!source) {
        source = tex(m || find(n, (q) => q.tag === "mjx-math"));
        converted = true;
      }
    }
  }
  if (
    source &&
    c.includes("hurmet-tex") &&
    find(n, (v) => v.tag === "math" && v.attrs.display === "block")
  )
    display = true;
  if (!source) return null;
  if (c.includes("hurmet-tex")) source = source.replace(/\s*\n\s*/g, " ");
  if (t === "mjx-container" && converted)
    source = source
      .replace(/[ \t\r\n]+/g, " ")
      .replace(/ (})/g, "$1")
      .replace(/\\left\( /g, "\\left(")
      .replace(/ \\right\)/g, "\\right)")
      .replace(/(\\[a-zA-Z]+) ([_^])/g, "$1$2");
  if (converted) source = source.replaceAll("\u00a0", " ");
  const latex = source.trim().replace(/^\{\\displaystyle\s+([\s\S]*)\}$/, "$1");
  return latex ? { latex, display } : null;
}

export function mathMarkdown({ latex, display }) {
  // Some Markdown consumers interpret literal tags inside dollar fences.
  if (/<\/?[a-z][^>]*>/i.test(latex)) {
    const fence = delimiter(latex, 3);
    return block(fence + "\n" + latex + "\n" + fence);
  }
  return display ? block("$$\n" + latex + "\n$$") : "$" + latex + "$";
}

// Read delimited source only in ordinary text nodes, never in code fences.
export function mathText(raw, equations) {
  const s = /  |[\t\n\r\f\u00a0]/.test(raw) ? raw.replace(/[ \t\n\r\f\u00a0]+/g, " ") : raw;
  if (!s.includes("$") && !s.includes("\\")) return pair(s, escape(s));
  let md = "",
    start = 0;
  const delimiters =
    /\$\$([^$]{1,8192})\$\$|\\\[([^\]]{1,8192})\\\]|\\\((.{1,2048}?)\\\)|(?<![\\$])\$(?![\s$])([^$]{1,1024}?)\$(?!\d)/g;
  for (const m of s.matchAll(delimiters)) {
    const latex = (m[1] || m[2] || m[3] || m[4]).trim();
    if (!latex || (m[4] && (/^\d[\d,.]*\s+/.test(latex) || /\s$/.test(m[4]))))
      continue;
    const display = !!m[2] || (!!m[1] && s.trim() === m[0]);
    equations.push({ latex, display });
    md += escape(s.slice(start, m.index)) + mathMarkdown({ latex, display });
    start = m.index + m[0].length;
  }
  return pair(s, md + escape(s.slice(start)));
}
