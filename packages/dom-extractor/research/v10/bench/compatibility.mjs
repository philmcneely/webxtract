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
export { plain };
