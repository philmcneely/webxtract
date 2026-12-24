import { tableMarkup } from "./document-table.js";
import { Parser } from "htmlparser2";
import { Lexer, Parser as MarkdownParser, Renderer } from "marked";
import { urlOf } from "./document-utils.js";

const escapeText = (s) =>
  s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
const attr = (s) => escapeText(s).replaceAll('"', "&quot;");
const tags = new Set(
  "p h1 h2 h3 h4 h5 h6 hr br blockquote pre code strong em del sub sup ul ol li a img table caption thead tbody tfoot tr th td span".split(
    " ",
  ),
);
const empty = new Set(["img", "hr", "br"]);

// Preserve TeX as source, so Markdown emphasis and backslash rules cannot
// consume operators inside it. Both renderers use only local, synchronous state.
const extensions = [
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
];
// Only the synchronous lexer and parser are needed. Give each render a
// private options object because Marked attaches parser state to it.
function markdown(source, semanticBlocks) {
  const renderer = new Renderer();
  renderer.html = function ({ text }) {
    const block = this.options.semanticBlocks?.get(text.trim());
    if (block) return block;
    // Only these fixed tags are emitted as Markdown by our renderer.
    return /^<\/?(?:br|sub|sup)>$/i.test(text) ? text : escapeText(text);
  };
  const options = {
    gfm: true,
    renderer,
    semanticBlocks,
    extensions: {
      inline: extensions.map(ext => ext.tokenizer),
      startInline: extensions.map(ext => ext.start),
      renderers: Object.fromEntries(extensions.map(ext => [ext.name, ext.renderer])),
    },
  };
  return semanticBlocks
    ? MarkdownParser.parse(Lexer.lex(source, options), options)
    : MarkdownParser.parseInline(Lexer.lexInline(source, options), options);
}

// Treat even generated Markdown as untrusted. Rebuild a restricted fragment
// instead of forwarding raw markup, styles or arbitrary source attributes.
function fragment(source, base, embeds, records = []) {
  if (!source) return "";
  const parts = [];
  const diagrams = new Map();
  const parser = new Parser({
    oncomment(data) {
      if (diagrams.has(data)) parts.push(diagrams.get(data));
    },
    onopentag(tag, a) {
      if (!tags.has(tag)) return;
      let attrs = "";
      if (tag === "th" || tag === "td") {
        if (/^(?:row|col|rowgroup|colgroup)$/.test(a.scope))
          attrs += ' scope="' + a.scope + '"';
        for (const key of ["rowspan", "colspan"])
          if (/^\d{1,4}$/.test(a[key]))
            attrs += " " + key + '="' + a[key] + '"';
      } else if (tag === "img" || tag === "a") {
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
  // Match complete generated blocks in order. A marker never accepted from
  // input lets the Markdown parser preserve surrounding lists and headings.
  const semanticBlocks = new Map();
  if (records.length) {
    let marker = "<!--wx-block-",
      cursor = 0;
    while (source.includes(marker)) marker += "_";
    const chunks = [];
    for (const record of records) {
      const at = source.indexOf(record.source, cursor);
      if (at < 0 || (at && source[at - 1] !== "\n")) continue;
      const key = marker + semanticBlocks.size + "-->";
      if (record.diagram) {
        diagrams.set(key.slice(4, -3), record.diagram);
        semanticBlocks.set(key, key);
      } else
        semanticBlocks.set(
          key,
          tableMarkup(record, (md) => markdown(md)),
        );
      chunks.push(source.slice(cursor, at), key);
      cursor = at + record.source.length;
    }
    source = chunks.join("") + source.slice(cursor);
  }
  parser.end(markdown(source, semanticBlocks));
  return parts.join("").trim();
}

export function documentHtml(body, notes, media, base, records) {
  const embeds = new Set(media.map((v) => v.src));
  try {
    let html = fragment(body, base, embeds, records);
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
