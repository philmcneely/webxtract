import { Parser } from "htmlparser2";
import { Marked } from "marked";
import { urlOf } from "./document-utils.js";

const escapeText = (s) =>
  s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
const attr = (s) => escapeText(s).replaceAll('"', "&quot;");
const tags = new Set(
  "p h1 h2 h3 h4 h5 h6 hr br blockquote pre code strong em del sub sup ul ol li a img table thead tbody tr th td span".split(
    " ",
  ),
);
const empty = new Set(["img", "hr", "br"]);

// Preserve TeX as source, so Markdown emphasis and backslash rules cannot
// consume operators inside it. Both renderers use only local, synchronous state.
const markdown = new Marked({
  extensions: [
    {
      name: "tex",
      level: "inline",
      start(src) {
        return src.indexOf("$");
      },
      tokenizer(src) {
        const match =
          /^(?:\$\$\n([\s\S]{1,65536}?)\n\$\$|\$(?![\s$])([^$\n]{1,8192}?)\$(?!\d))/.exec(
            src,
          );
        if (match) return { type: "tex", raw: match[0] };
      },
      renderer(token) {
        return '<span class="math">' + escapeText(token.raw) + "</span>";
      },
    },
    {
      name: "note",
      level: "inline",
      start(src) {
        return src.indexOf("[^");
      },
      tokenizer(src) {
        const match = /^\[\^(\d{1,8})\]/.exec(src);
        if (match) return { type: "note", raw: match[0], number: match[1] };
      },
      renderer(token) {
        return (
          '<sup><a href="#fn-' +
          token.number +
          '">' +
          token.number +
          "</a></sup>"
        );
      },
    },
  ],
  renderer: {
    html({ text }) {
      // Only these fixed tags are emitted as Markdown by our renderer.
      return /^<\/?(?:br|sub|sup)>$/i.test(text) ? text : escapeText(text);
    },
  },
});

// Treat even generated Markdown as untrusted. Rebuild a restricted fragment
// instead of forwarding raw markup, styles or arbitrary source attributes.
function fragment(source, base, embeds) {
  if (!source) return "";
  const parts = [];
  const parser = new Parser({
    onopentag(tag, a) {
      if (!tags.has(tag)) return;
      let attrs = "";
      if (tag === "img" || tag === "a") {
        const image = tag === "img";
        const raw = image ? a.src : a.href;
        const href = urlOf(raw, raw?.startsWith("#") ? null : base, !image);
        if (href && image && embeds.has(href)) {
          parts.push(
            '<a href="' +
              attr(href) +
              '" aria-label="Open embedded media">▶</a>',
          );
          return;
        }
        if (href)
          attrs += " " + (image ? "src" : "href") + '="' + attr(href) + '"';
        if (image) {
          if (!href) {
            parts.push(escapeText(a.alt || ""));
            return;
          }
          attrs += ' alt="' + attr(a.alt || "") + '"';
        }
        if (a.title) attrs += ' title="' + attr(a.title) + '"';
      } else if (tag === "code" && /^language-[\w+#.-]{1,40}$/.test(a.class))
        attrs = ' class="' + a.class + '"';
      else if (tag === "span" && a.class === "math") attrs = ' class="math"';
      else if (tag === "ol" && /^\d{1,9}$/.test(a.start))
        attrs = ' start="' + a.start + '"';
      parts.push("<" + tag + attrs + ">");
    },
    onclosetag(tag) {
      if (tags.has(tag) && !empty.has(tag)) parts.push("</" + tag + ">");
    },
    ontext(s) {
      parts.push(escapeText(s));
    },
  });
  parser.end(markdown.parse(source));
  return parts.join("").trim();
}

export function documentHtml(body, notes, media, base) {
  const embeds = new Set(media.map((v) => v.src));
  try {
    let html = fragment(body, base, embeds);
    if (notes.length) {
      html += '<section class="footnotes"><ol>';
      for (const note of notes) {
        html +=
          '<li id="fn-' +
          note.number +
          '">' +
          fragment(note.markdown, base, embeds) +
          "</li>";
      }
      html += "</ol></section>";
    }
    return html;
  } catch (error) {
    // A pathologically deep Markdown list can exceed the renderer stack.
    if (!(error instanceof RangeError)) throw error;
    return (
      "<pre>" +
      escapeText([body, ...notes.map((n) => n.text)].join("\n\n")) +
      "</pre>"
    );
  }
}
