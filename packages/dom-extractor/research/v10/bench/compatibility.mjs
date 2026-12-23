import { marked } from "marked";
import { parseHTML } from "linkedom";
const blocks = new Set(
  "p h1 h2 h3 h4 h5 h6 pre div li ul ol table td th tr blockquote header footer aside nav figure figcaption br hr dt dd dl section main article address details summary caption".split(
    " ",
  ),
);
function plain(markdown, isHtml = false) {
  const doc = parseHTML(
    "<html><body>" +
      (isHtml ? markdown : marked.parse(markdown)) +
      "</body></html>",
  ).document;
  const out = [];
  function visit(n) {
    if (n.nodeType === 3) {
      out.push(n.nodeValue);
      return;
    }
    if (
      n.nodeType !== 1 ||
      ["script", "style", "template", "noscript"].includes(n.localName)
    )
      return;
    const br = blocks.has(n.localName);
    if (br) out.push(" ");
    for (let ch = n.firstChild; ch; ch = ch.nextSibling) visit(ch);
    if (br) out.push(" ");
  }
  visit(doc.body);
  return out.join("").replace(/\s+/gu, " ").trim();
}
function tokens(s) {
  return String(s || "")
    .normalize("NFKC")
    .toLowerCase()
    .match(/[\p{L}\p{N}]+/gu) || [];
}
function f1Tokens(a, b) {
  const count = new Map();
  for (const word of a) count.set(word, (count.get(word) || 0) + 1);
  let hits = 0;
  for (const word of b) {
    const left = count.get(word);
    if (left) {
      hits++;
      count.set(word, left - 1);
    }
  }
  return hits ? (2 * hits) / (a.length + b.length) : 0;
}
export { plain, tokens, f1Tokens };
