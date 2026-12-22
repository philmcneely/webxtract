import { discussionContent } from "./discussions.js";
import { BLOCK_TAGS } from "./html-tree.js";
import {
  cls,
  text,
  find,
  kids,
  norm,
  block,
  pair,
  join,
  cleaned,
  escape,
  urlOf,
  fenced,
  delimiter,
} from "./document-utils.js";
import { equation, mathText, mathMarkdown } from "./equations.js";
import { collectNotes } from "./notes.js";

function selectRoot(all, root) {
  const feed = all.filter((n) => /\bfeedCommentBody-/.test(cls(n)));
  if (feed.length) {
    const title = norm(text(all.find((n) => n.tag === "title"))).toLowerCase();
    return (
      feed.find((n) => {
        const intro = norm(text(n)).slice(0, 32).toLowerCase();
        return intro && title.includes(intro);
      }) || feed.reduce((a, b) => (text(a).length > text(b).length ? a : b))
    );
  }
  // Recover hidden server-rendered stories only with a heading and substantive prose.
  const hidden = all.find(
    (n) =>
      n.attrs.hidden != null &&
      n.tag === "div" &&
      find(n, (x) => x.tag === "h1") &&
      find(n, (x) => x.tag === "p" && text(x).length > 100),
  );
  if (
    hidden &&
    !all.some(
      (n) =>
        n.tag === "p" &&
        text(n).length > 100 &&
        !n.context.isHidden &&
        !n.ancestors().some((v) => v.attrs.hidden != null),
    )
  )
    return hidden;
  const issue = all.find((n) => n.attrs["data-testid"] === "issue-body");
  if (issue) return issue;
  const primary = all.find((n) =>
    /(?:^|\s)(?:js-article-content|article-text|css-article|single_post__content|markdown-preview-view|letter-body|mw-parser-output)(?:\s|$)/.test(
      cls(n),
    ),
  );
  if (primary) return primary;
  const articles = all.filter((n) => n.tag === "article");
  if (articles.length === 1) return articles[0];
  const page = all.find((n) => n.attrs.id === "page-content");
  if (page) return page;
  return (
    all.find((n) => n.tag === "main") ||
    all.find((n) => n.tag === "body") ||
    root
  );
}

function ignored(n) {
  const { tag: t, attrs: a } = n,
    c = cls(n);
  if (
    /^(head|meta|title|script|style|template|canvas|form|input|select|textarea|button|nav|footer|object|embed|iframe|audio|video)$/.test(
      t,
    )
  )
    return true;
  if (/^(tooltip|navigation|banner|contentinfo|dialog)$/.test(a.role))
    return true;
  if (
    /(?:^|\s)(?:gutter|sidenote|gmail_quote|gmail_signature|a6S|ltx_note_outer|top-comment|timezone-widget|frontMatter|backlinks|css-newsletter|articleList\S*|comments-widget)(?:\s|$)/i.test(
      c,
    )
  )
    return true;
  if (/(?:^|[-_])(?:sidebar|footer)$/.test(a.id)) return true;
  if (
    t === "section" &&
    (/^\s*(related (?:posts|articles)|more stories)/i.test(norm(text(n))) ||
      (!find(n, (q) => /^h[1-6]$/.test(q.tag)) &&
        kids(n).filter((q) => q.tag === "p" && find(q, (x) => x.tag === "a"))
          .length >= 3 &&
        norm(text(n)).length < 240))
  )
    return true;
  if (
    t === "ul" &&
    kids(n).length >= 4 &&
    kids(n).every(
      (li) =>
        li.tag === "li" &&
        find(li, (q) => q.tag === "a" && /^https?:/.test(q.attrs.href)) &&
        text(li).length < 85,
    )
  )
    return true;
  if (
    /^(?:S:|react-)/.test(a.id) ||
    /footnote|endnote|callout-content/i.test(c)
  )
    return false;
  if (
    a.hidden != null ||
    /(?:display\s*:\s*none|visibility\s*:\s*hidden)/i.test(a.style) ||
    /(?:^|\s)(?:hidden|sr-only|visually-hidden|screen-reader-text|sidenote|line-numbers|skip-link)(?:\s|$)/.test(
      c,
    )
  )
    return true;
  return /(?:^|\s)(?:related-posts?|related-stories|recommended-footer|sidebar|breadcrumbs?|post-meta|share-buttons?|social-share|site-header|post-header|post-footer|comments-area|post-navigation|cookie-banner|newsletter-signup|subscribe-form|byline)(?:\s|$)/i.test(
    c + " " + (a.id || ""),
  );
}

function picture(n, base) {
  const a = n.attrs,
    alt = norm(a.alt || "");
  const sources =
    n.parent.tag === "picture"
      ? kids(n.parent)
          .filter((t) => t.tag === "source")
          .map((t) => t.attrs.srcset)
      : [];
  const candidates = [];
  for (const set of [
    a["data-srcset"],
    a["data-lazy-srcset"],
    a.srcset,
    ...sources,
  ]) {
    if (!set || /^\s*data:/i.test(set)) continue;
    const links = set
      .split(",")
      .map((s) => s.trim().split(/\s+/))
      .sort((x, y) => parseFloat(y[1]) - parseFloat(x[1]));
    for (const row of links) candidates.push(row[0]);
  }
  let src;
  for (const raw of [
    a["data-src"],
    a["data-original"],
    a["data-lazy-src"],
    ...candidates,
    a.src,
    a["data-image-loader"],
  ]) {
    if (raw?.trim() && (src = urlOf(raw, base))) break;
  }
  if (
    !src ||
    (a.width && +a.width < 50 && a.height && +a.height < 50) ||
    /avatar|emoji|tracking-pixel/i.test(cls(n)) ||
    /\/max\/\d{1,2}\/.*\?q=\d+|\/cleardot\.gif/.test(src)
  )
    return;
  return { src, alt };
}

// On substantial articles, use the classifier's first and last blocks as
// boundaries. For short documents and specialized layouts, keep the selected root.
function articleRange(main, all, root, model, blocks, notes) {
  const picked = model.bodyBlockIds.map((i) => blocks[i]);
  const explicit =
    /\b(js-article-content|feedCommentBody|mw-parser-output|letter-body)\b/.test(
      cls(main),
    ) || main.attrs.id === "page-content";
  const article =
    !explicit &&
    model.isArticle &&
    picked.length >= 1 &&
    model.bodyText?.length >= 200 &&
    picked.some((b) => b.wordCount >= 12);
  const bounds = new Set();
  if (article) {
    const lo = picked[0].element.nodeId,
      last = picked.at(-1).element;
    let hi = last.nodeId;
    for (const child of last.iterElements()) hi = child.nodeId;
    const path = new Set(picked[0].element.ancestors());
    // Unselected atomic paragraphs within a wide article span can include
    // recommendation cards and threaded replies. Keep media and rich blocks.
    const chosen = new Set(picked.map((b) => b.element));
    for (const b of blocks) {
      if (
        chosen.has(b.element) ||
        ![
          "p",
          "li",
          "div",
          "span",
          "h1",
          "h2",
          "h3",
          "h4",
          "h5",
          "h6",
          "a",
          "dd",
          "dt",
          "section",
          "address",
          "header",
        ].includes(b.tag)
      )
        continue;
      if (b.element.nodeId < lo || b.element.nodeId > hi) continue;
      if (
        find(
          b.element,
          (q) =>
            q !== b.element &&
            (chosen.has(q) ||
              /^(?:img|pre|math|sup|iframe|code|table)$/.test(q.tag)),
        )
      )
        continue;
      bounds.add(b.element);
    }
    if (!path.has(main) || !last.ancestors().includes(main))
      main = all.find((n) => n.tag === "body") || root;
    for (const n of all) {
      if (
        ((n.nodeId < lo && !path.has(n)) || n.nodeId > hi) &&
        !notes.definitions.has(n)
      )
        bounds.add(n);
    }
    for (const edge of [picked[0].element, last]) {
      const siblings = kids(edge.parent),
        i = siblings.indexOf(edge);
      for (const delta of [-1, 1]) {
        for (let j = i + delta; j >= 0 && j < siblings.length; j += delta) {
          const adjacent = siblings[j];
          if (
            !/^(?:img|picture|figure|pre|math|mjx-container|iframe)$/.test(
              adjacent.tag,
            )
          )
            break;
          for (const q of adjacent.iterElements()) bounds.delete(q);
        }
      }
    }
  }
  return { main, bounds };
}

// Some game news pages ship BBCode in a JSON attribute instead of visible DOM.
function announcement(data, base, embeds) {
  let body;
  try {
    body = JSON.parse(data)[0]?.announcement_body?.body;
  } catch {
    return null;
  }
  if (typeof body !== "string") return null;
  const parts = [];
  let offset = 0;
  for (const m of body.matchAll(
    /\[url="?([^"\]]+)"?\]([^\[]*)\[\/url\]|\[previewyoutube="?([\w-]+)[^\]]*\]|\[\/?[\w*]+(?:=[^\]]*)?\]/gi,
  )) {
    const before = body.slice(offset, m.index);
    parts.push(pair(before, escape(before)));
    if (m[1]) {
      const href = urlOf(m[1], base, true),
        label = escape(m[2]);
      parts.push(pair(m[2], href ? "[" + label + "](" + href + ")" : label));
    } else if (m[3]) {
      const src = "https://www.youtube.com/watch?v=" + m[3];
      embeds.push({ src });
      parts.push(pair("", block("![](" + src + ")")));
    }
    offset = m.index + m[0].length;
  }
  parts.push(pair(body.slice(offset), escape(body.slice(offset))));
  return join(parts);
}

export function documentContent(root, url, model, blocks) {
  // The article pipeline strips asides and scripts for speed. Here we also
  // need off-page notes, math sources and alternate image URLs.
  const all = Array.from(root.iterElements());
  const base = urlOf(all.find((n) => n.tag === "base")?.attrs.href, url) || url;
  const notes = collectNotes(all);
  const { main, bounds } = articleRange(
    selectRoot(all, root),
    all,
    root,
    model,
    blocks,
    notes,
  );
  const embeds = [],
    images = [],
    codeBlocks = [],
    equations = [],
    footnotes = [];
  const firstHeading = find(main, (n) => n.tag === "h1");
  const title = norm(text(all.find((n) => n.tag === "title"))).toLowerCase();
  const heading = norm(text(firstHeading)).toLowerCase();
  const keepHeading =
    heading && title && !title.includes(heading) && !/^https?:/.test(heading);
  let lastImage = "";
  const used = new Set();
  const renderChildren = (n) => {
    const parts = [];
    let tail = false;
    for (const child of n.children) {
      if (child.tag && /^h[1-6]$/.test(child.tag)) {
        const label = norm(text(child));
        tail =
          /^(?:further reading|related articles|see also)$/i.test(label) ||
          (/^references$/i.test(label) && !!notes.definitions.size);
      }
      if (!tail) parts.push(render(child));
    }
    return join(parts);
  };
  let inDiscussion = true,
    inNote = false;
  function render(n, isNote = false) {
    if (typeof n === "string") {
      return mathText(n, equations);
    }
    const { tag: t, attrs: a } = n,
      c = cls(n);
    if (!inDiscussion && !inNote && bounds.has(n)) return pair();
    if (
      n.depth > 160 ||
      (!isNote && (notes.skip.has(n) || notes.definitions.has(n)))
    )
      return pair();
    if (notes.refs.has(n)) {
      const number = notes.refs.get(n);
      used.add(number);
      return pair(" [" + number + "] ", "[^" + number + "]");
    }
    const eq = equation(n);
    if (eq) {
      equations.push(eq);
      const s = mathMarkdown(eq);
      return pair(" " + eq.latex + " ", s);
    }
    if (t === "iframe") {
      let src = urlOf(a.src, base);
      if (!src) return pair();
      const u = new URL(src, "https://relative.invalid/"),
        host = u.hostname;
      const id = u.pathname.match(/^\/embed\/([\w-]+)/)?.[1];
      if (id && /(^|\.)youtube(?:-nocookie)?\.com$/.test(host))
        src = "https://www.youtube.com/watch?v=" + id;
      else if (
        host === "platform.twitter.com" &&
        /^\d+$/.test(u.searchParams.get("id"))
      )
        src = "https://x.com/i/status/" + u.searchParams.get("id");
      else if (!/(^|\.)(?:x\.com|twitter\.com|vimeo\.com)$/.test(host))
        return pair();
      embeds.push({ src });
      return pair("", block("![](" + src + ")"));
    }
    if (n !== main && !isNote && ignored(n)) return pair();
    if (c.includes("not-machine:hidden") && n.parent?.tag.match(/^h[1-6]$/))
      return pair();
    if (t === "a" && a.href?.startsWith("#") && /^[↩↵]/.test(text(n)))
      return pair();
    if (n === firstHeading && !keepHeading) return pair();
    if (a["data-partnereventstore"]) {
      const body = announcement(a["data-partnereventstore"], base, embeds);
      if (body) return body;
    }
    if (t === "noscript" && !find(n, (q) => q.tag === "img")) return pair();
    if (t === "img") {
      const image = picture(n, base);
      if (!image) return pair();
      // Collapse thumbnail and lightbox copies while keeping repeated inline figures.
      const key = image.src.replace(
        /(?:-\d+x\d+|-(?:small|medium|large))?(?:\.(?:webp|jpe?g|png|avif))(?:\?.*)?$/i,
        "",
      );
      if (key === lastImage && n.parent.tag !== "p") return pair();
      lastImage = key;
      images.push(image);
      const caption =
        n.parent.tag === "noscript" && image.alt ? block(image.alt) : "";
      return pair(
        caption || " ",
        block("![" + escape(image.alt) + "](" + image.src + ")") +
          escape(caption),
      );
    }
    if (t === "svg") {
      const s = Array.from(n.iterElements())
        .filter((v) => v.tag === "text")
        .map((v) => norm(text(v)))
        .join(" ");
      return pair(s, escape(s));
    }
    if (t === "br") return pair("\n", "  \n");
    if (t === "hr") return pair("\n", block("---"));
    if (t === "div" && n.classes().includes("example")) {
      const lines = kids(n);
      if (
        lines.length &&
        lines.every(
          (v) =>
            ["code", "pre"].includes(v.tag) && v.classes().includes("lean"),
        )
      )
        return fenced(lines, codeBlocks);
    }
    if (
      t === "pre" ||
      (t === "table" && /\bhighlight\b/.test(c)) ||
      (t === "div" && /\bcode-block\b/.test(c) && a["data-lang"])
    )
      return fenced(n, codeBlocks);
    if (t === "code" && !find(n, (x) => x.tag === "pre" || x.tag === "table")) {
      if (
        n.classes().includes("block") ||
        /white-space:\s*pre/.test(a.style) ||
        find(n, (v) => v.tag === "br")
      )
        return fenced(n, codeBlocks);
      const s = text(n),
        mark = delimiter(s);
      return pair(s, mark + s + mark);
    }
    if (
      t === "table" &&
      !find(n, (q) => (q !== n && q.tag === "table") || q.tag === "pre")
    ) {
      const rows = Array.from(n.iterElements())
        .filter((v) => v.tag === "tr")
        .map((v) =>
          kids(v)
            .filter((q) => q.tag === "td" || q.tag === "th")
            .map((q) => cleaned(renderChildren(q))),
        )
        .filter((row) => row.length);
      if (rows.length) {
        const cols = rows.reduce((v, r) => Math.max(v, r.length), 0);
        const table = rows.map(
          (row) =>
            "| " +
            row
              .map((p) => p.md.replace(/\|/g, "\\|").replace(/\n+/g, "<br>"))
              .join(" | ") +
            " |",
        );
        if (cols * rows.length <= 100000)
          table.splice(1, 0, "| " + "--- | ".repeat(cols).trim());
        return pair(
          block(
            rows.map((row) => row.map((p) => p.plain).join(" ")).join("\n"),
          ),
          block(table.join("\n")),
        );
      }
    }
    const p = renderChildren(n);
    let { plain, md } = p;
    if (!md.trim()) return p;
    if (t === "a") {
      if (md.includes("![")) {
        const dest = urlOf(a.href, base, true);
        return pair(
          plain,
          dest ? block("[" + md.trim() + "](" + dest + ")") : md,
        );
      }
      if (find(n, (q) => /^h[1-6]$/.test(q.tag)) && urlOf(a.href, base, true))
        return pair(
          plain,
          md.replace(
            /^(#{1,6}) (.+)$/m,
            (_, prefix, label) =>
              prefix +
              " [" +
              label.trim() +
              "](" +
              urlOf(a.href, base, true) +
              ")",
          ),
        );
      if (find(n, (q) => BLOCK_TAGS.has(q.tag))) return p;
      const spaced =
        /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(plain) ||
        /zh|ja/.test(all[0]?.attrs.lang);
      const gap = spaced ? " " : "";
      const href = urlOf(a.href, base, true);
      return pair(
        gap + plain + gap,
        href ? gap + "[" + md.trim() + "](" + href + ")" + gap : md,
      );
    }
    if (t === "b" || t === "strong")
      return pair(plain, "**" + md.trim() + "**");
    if (t === "i" || t === "em") return pair(plain, "*" + md.trim() + "*");
    if (t === "del" || t === "s") return pair(plain, "~~" + md.trim() + "~~");
    if (t === "li" && !isNote)
      return pair(
        "\n" + plain.trim(),
        "\n" +
          (n.parent.tag === "ol" ? "1. " : "- ") +
          md.trim().replace(/\n/g, "\n  "),
      );
    if (/^h[1-6]$/.test(t))
      md = "#".repeat(Math.max(2, +t[1])) + " " + md.trim();
    const kind =
      a["data-callout"] ||
      c.match(
        /\b(?:alert-|admonition\s+)(info|warning|danger|success|tip|note|caution|important|error)\b/i,
      )?.[1];
    if (kind || t === "blockquote") {
      const label = kind ? "[!" + escape(kind) + "] " : "";
      if (
        kind &&
        !find(n, (q) =>
          /alert-heading|alert-title|admonition-title|callout-title/.test(
            cls(q),
          ),
        )
      ) {
        const title = kind[0].toUpperCase() + kind.slice(1);
        md = title + "\n" + md.trim();
        plain = title + " " + plain;
      }
      return pair(
        block((kind || "") + " " + plain),
        block((label + md.trim()).replace(/^/gm, "> ")),
      );
    }
    if (BLOCK_TAGS.has(t)) return pair(block(plain.trim()), block(md.trim()));
    return pair(plain, md);
  }
  const thread = discussionContent(all, base, render);
  inDiscussion = false;
  const letter =
    cls(main).split(" ").includes("letter-body") &&
    kids(main.parent).find((n) => n.classes().includes("email-meta"));
  const content =
    thread || (letter ? join([render(letter), render(main)]) : render(main));
  for (const [def, number] of notes.definitions) {
    if (!used.has(number)) continue;
    inNote = true;
    let p = cleaned(render(def, true));
    for (const next of notes.continuations.get(def) || [])
      p = cleaned(join([p, render(next, true)]));
    if (!p.plain && !p.md) continue;
    footnotes.push({ number, text: p.plain, markdown: p.md });
    content.plain += block("[" + number + "] " + p.plain);
    content.md += block("[^" + number + "]: " + p.md.replace(/\n/g, "\n    "));
  }
  let { plain, md } = cleaned(content);
  const lead = all.find(
    (n) =>
      n.tag === "meta" &&
      /^(og:image|twitter:image)$/i.test(n.attrs.property || n.attrs.name),
  );
  const image = urlOf(lead?.attrs.content, base) || images[0]?.src || null;
  if (
    image &&
    !images.length &&
    /feedCommentBody-/.test(cls(main)) &&
    all.some((n) => /imageGrid-/.test(cls(n)))
  ) {
    images.push({ src: image, alt: "" });
    md += block("![](" + image + ")").trimEnd();
  }
  return {
    bodyText: plain || model.bodyText,
    contentMarkdown: md || escape(model.bodyText || ""),
    image,
    images,
    embeds,
    equations,
    codeBlocks,
    footnotes,
  };
}
