import { creditLine, authorPortraits } from "./document-byline.js";
import { chartData, comparisonTables } from "./document-data.js";
import { staticDiagram } from "./document-diagram.js";
import {
  control,
  decorative,
  inlineGap,
  listIcon,
  attribution,
  chart,
} from "./document-cleanup.js";
import { tableCandidate, documentTable } from "./document-table.js";
import { documentHtml } from "./document-html.js";
import { documentMetadata, countWords } from "./document-metadata.js";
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
  codePreview,
  escape,
  urlOf,
  fenced,
  delimiter,
} from "./document-utils.js";
import { equation, mathText, mathMarkdown } from "./equations.js";
import { collectNotes } from "./notes.js";

function selectRoot(all, root) {
  const rich = all.find(
    (n) => n.attrs["data-testid"] === "twitterArticleRichTextView",
  );
  if (rich) return rich;
  const post = all.find((n) => n.attrs.id === "postContent");
  if (post) return post;
  const feed = all.filter((n) => /\bfeedCommentBody-/.test(cls(n)));
  if (feed.length) {
    const primary = feed.find((n) =>
      n.ancestors().some((v) => /\bfeedPermalinkUnit-/.test(cls(v))),
    );
    if (primary) return primary;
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
      n.attrs.role !== "tabpanel" &&
      !n.ancestors().some((v) => v.attrs.role === "tabpanel") &&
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
    /(?:^|\s)(?:mdx-content|js-article-content|article-text|css-article|single_post__content|markdown-preview-view|letter-body|mw-parser-output)(?:\s|$)/.test(
      cls(n),
    ),
  );
  if (primary) return primary;
  const newsletter = all.find(
    (n) => n.classes().includes("markup") && n.classes().includes("body"),
  );
  if (newsletter) return newsletter;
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
  if (
    t === "ul" &&
    /^tags$/i.test(a["aria-label"]) &&
    kids(n).every((v) => find(v, (q) => q.tag === "a" || q.tag === "button"))
  )
    return true;
  if (
    t === "table" &&
    (a.id === "toc" || n.classes().includes("toc")) &&
    find(n, (q) => q.tag === "a" && q.attrs.href?.startsWith("#"))
  )
    return true;
  if (/^(?:digestPostEmbed-|infobox\b)/.test(c)) return true;
  if (
    t === "div" &&
    /(?:^|\s)sm:hidden\b/.test(c) &&
    kids(n.parent).some((v) =>
      /(?:^|\s)hidden\s.*sm:(?:flex|block|grid)/.test(cls(v)),
    ) &&
    find(n, (q) => q.tag === "svg")
  )
    return true;
  if (/(?:^|\s)(?:md|lg|xl):hidden(?:\s|$)/.test(c)) return true;
  if (
    (n.tag === "p" ||
      n.tag === "table" ||
      (n.tag === "div" &&
        /\bhidden\b/.test(c) &&
        find(n, (q) => q.tag === "table" || q.tag === "svg"))) &&
    /(?:^|\s)hidden\s/.test(c) &&
    /\b(?:sm|md|lg|xl):(?:block|inline|flex|grid|table)(?:\s|$)/.test(c) &&
    a.hidden == null &&
    !a.style?.includes("display:none")
  )
    return false;
  if (a.role === "status" && a["aria-hidden"] === "true") return true;
  if (
    /^(tooltip|navigation|banner|contentinfo|dialog|toolbar|listbox)$/.test(
      a.role,
    )
  )
    return true;
  if (
    /(?:^|\s)(?:mw-editsection|ad-unit|display-ad|blog-metadata|story-list|button-wrapper|footnotes-footer|footnotes-heading|dateline|jumpto|gutter|sidenote|gmail_quote|gmail_signature|a6S|ltx_note_outer|top-comment|timezone-widget|frontMatter|backlinks|css-newsletter|articleList\S*|comments-widget)(?:\s|$)/i.test(
      c,
    )
  )
    return true;
  if (/(?:^|[-_])(?:sidebar|footer|feedback-widget|toc-header)$/.test(a.id))
    return true;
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
    /(?:^|;)\s*(?:display\s*:\s*none|visibility\s*:\s*hidden)\s*(?:!important)?\s*(?:;|$)/i.test(
      a.style,
    ) ||
    /(?:^|\s)(?:hidden|sr-only|visually-hidden|screen-reader-text|sidenote|line-numbers|skip-link)(?:\s|$)/.test(
      c,
    )
  )
    return true;
  return /(?:^|\s)(?:related-posts?|related-stories|recommended-footer|sidebar|breadcrumbs?|post-meta|post[-_]tags|share[-_]?(?:buttons?|bar|wrapper)|social[-_](?:share|bar)|comments?[-_]link|site-header|nocontent|post-header|post-footer|comments-area|post-navigation|cookie-banner|newsletter-signup|subscription-widget|subscribe-form|byline)(?:\s|$)/i.test(
    c + " " + (a.id || ""),
  );
}

// Some layouts put the lead photo just before the headline, outside the
// article body. Render only the adjacent image and caption, never their UI.
function headlinePhoto(main, title, render) {
  if (!main.parent || !title) return;
  const siblings = kids(main.parent);
  const index = siblings.findIndex(
    (n) =>
      n.tag === "h1" &&
      n.nodeId < main.nodeId &&
      !n.context.isHidden &&
      norm(text(n)) === title,
  );
  const group = siblings[index - 1];
  if (
    !group ||
    !/^(figure|div)$/.test(group.tag) ||
    group.context.isHidden ||
    ignored(group) ||
    control(group)
  )
    return;
  const parts = kids(group);
  const img = parts.find((n) => n.tag === "img");
  const cap = img && parts[parts.indexOf(img) + 1];
  if (
    !cap ||
    img.context.isHidden ||
    cap.context.isHidden ||
    !(cap.tag === "figcaption" || /(?:^|[-_\s])caption(?:\s|$)/i.test(cls(cap))) ||
    !norm(text(cap))
  )
    return;
  const photo = render(img);
  if (photo.md) return join([photo, render(cap)], "\n\n");
}

// A page can contain several notes with independent image grids. Never use
// another note's grid as evidence that the target has an attachment.
function attachments(main, base, lead) {
  for (const owner of [main, main.parent]) {
    if (!owner?.parent) continue;
    if (
      owner !== main &&
      kids(owner).filter((v) => /\bfeedCommentBody-/.test(cls(v))).length > 1
    )
      break;
    const siblings = kids(owner.parent);
    const grid = siblings[siblings.indexOf(owner) + 1];
    if (
      !grid ||
      !/\bimageGrid-/.test(cls(grid)) ||
      grid.attrs["aria-hidden"] === "true" ||
      ignored(grid) ||
      control(grid)
    )
      continue;
    const attached = new Map();
    for (const n of grid.iterElements()) {
      if (n.tag !== "img" || decorative(n)) continue;
      let ancestor = n;
      while (
        ancestor !== grid &&
        ancestor &&
        !ignored(ancestor) &&
        !control(ancestor) &&
        ancestor.attrs["aria-hidden"] !== "true"
      )
        ancestor = ancestor.parent;
      if (ancestor !== grid) continue;
      const image = picture(n, base);
      if (image && !attached.has(image.src)) attached.set(image.src, image);
    }
    const list = [...attached.values()];
    if (list.length === 1 && lead && !list[0].alt) list[0].src = lead;
    return list;
  }
  return [];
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
    ...sources,
    a.srcset,
  ]) {
    if (!set || /^\s*data:/i.test(set)) continue;
    const links = set
      .split(/,\s+|,(?=https?:\/\/)/)
      .map((s) => s.trim().split(/\s+/))
      .sort((x, y) => parseFloat(y[1]) - parseFloat(x[1]));
    for (const row of links) candidates.push(row[0]);
  }
  // Validate each candidate before committing to it. A preview pixel
  // or a tiny low-quality source must not suppress a usable fallback.
  const placeholder = /\/max\/\d{1,2}\/.*\?q=\d+|\/cleardot\.gif/;
  let src;
  for (const raw of [
    a["data-src"],
    a["data-original"],
    a["data-lazy-src"],
    ...candidates,
    a.src,
    a["data-image-loader"],
  ]) {
    if (!raw?.trim()) continue;
    const candidate = urlOf(raw, base);
    if (candidate && !placeholder.test(candidate)) {
      src = candidate;
      break;
    }
  }
  if (/\bmedia-gallery__item-thumbnail\b/.test(cls(n.parent))) {
    const full = urlOf(n.parent.attrs.href, base);
    if (full && !placeholder.test(full)) src = full;
  }
  if (
    !src ||
    (/\bavatar\b/i.test(alt) && +a.width <= 64 && +a.height <= 64) ||
    (!alt && +a.width === 1 && +a.height === 1) ||
    /avatar|emoji|tracking-pixel/i.test(cls(n))
  )
    return;
  return { src, alt };
}

// On substantial articles, use the classifier's first and last blocks as
// boundaries. For short documents and specialized layouts, keep the selected root.
function articleRange(main, all, root, model, blocks, notes) {
  const picked = model.bodyBlockIds.map((i) => blocks[i]);
  const explicit =
    /\b(single_post__content|mdx-content|js-article-content|feedCommentBody|mw-parser-output|letter-body)\b/.test(
      cls(main),
    ) ||
    main.attrs["data-testid"] === "twitterArticleRichTextView" ||
    ["postContent", "page-content"].includes(main.attrs.id);
  const article =
    !explicit &&
    model.isArticle &&
    picked.length >= 1 &&
    model.bodyText?.length >= 200 &&
    picked.some((b) => b.wordCount >= 12);
  return spanRange(main, all, root, blocks, notes, picked, article);
}

// Apply model-selected endpoints without discarding adjacent figures or
// linked notes. The calling engine decides whether the input needs clipping.
export function spanRange(main, all, root, blocks, notes, picked, article) {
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
      if (
        /^(?:caption|callout-title|callout-indicator|heading|heading-anchor)$/.test(
          cls(b.element),
        )
      )
        continue;
      if (b.element.nodeId < lo || b.element.nodeId > hi) continue;
      // Link tooltips may contain hidden duplicate prose, but the original
      // link in an article's list must remain in the selected range.
      if (
        b.tag === "li" &&
        find(
          b.element,
          (q) =>
            q.tag === "template" && q.classes().includes("tooltip-content"),
        ) &&
        find(
          b.element,
          (q) =>
            q.tag === "a" && !q.ancestors().some((v) => v.tag === "template"),
        )
      )
        continue;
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
      if (!edge.parent) continue;
      const siblings = kids(edge.parent),
        i = siblings.indexOf(edge);
      for (const delta of [-1, 1]) {
        for (let j = i + delta; j >= 0 && j < siblings.length; j += delta) {
          const adjacent = siblings[j];
          // A line break is layout, not the end of an illustration sequence.
          if (adjacent.tag === "br") continue;
          // A figure may be wrapped with its caption in an ordinary div.
          if (
            adjacent.tag === "div" &&
            edge.tag === "table" &&
            adjacent.stop - adjacent.nodeId < 12 &&
            find(adjacent, (q) => q.tag === "img") &&
            find(adjacent, (q) => /(?:^|[-_])caption\b/.test(cls(q))) &&
            !find(adjacent, (q) => q.tag === "a") &&
            norm(text(adjacent)).length < 160
          ) {
            for (const q of adjacent.iterElements()) bounds.delete(q);
            break;
          }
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

// Player and social URLs serve documents, not image bytes.
function embedLink(src) {
  const host = new URL(src).hostname;
  const label = host.endsWith("youtube.com")
    ? "YouTube"
    : host.endsWith("vimeo.com")
      ? "Vimeo"
      : "Post";
  return "[" + label + "](" + src + ")";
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
    const before =
      m[3] || m[0] === "[/p]"
        ? body.slice(offset, m.index).replace(/\n+$/, "\n")
        : body.slice(offset, m.index);
    parts.push(pair(before, escape(before).replace(/\r?\n/g, "  \n")));
    if (m[1]) {
      const href = urlOf(m[1], base, true),
        label = escape(m[2]);
      parts.push(pair(m[2], href ? "[" + label + "](" + href + ")" : label));
    } else if (m[3]) {
      const src = "https://www.youtube.com/watch?v=" + m[3];
      embeds.push({ src });
      parts.push(
        pair(
          "",
          (before.endsWith("\n") ? "\n" : "\n\n") + embedLink(src) + "\n\n",
        ),
      );
    }
    offset = m.index + m[0].length;
  }
  parts.push(pair(body.slice(offset), escape(body.slice(offset))));
  return join(parts);
}

function selectArticle(all, root, model, blocks, notes) {
  return articleRange(selectRoot(all, root), all, root, model, blocks, notes);
}

function projectArticle(
  model,
  plain,
  main,
  thread,
  cleanedStructure,
  equations,
  codeBlocks,
  footnotes,
) {
  // Preserve the model's prose selection for long articles. Short pages,
  // structured content and threads rely on the document renderer. A large
  // length discrepancy suggests a missed section or competing region.
  const bodyText =
    model.isArticle &&
    !thread &&
    !cleanedStructure &&
    !equations.length &&
    !codeBlocks.length &&
    !footnotes.length &&
    model.bodyText?.length >= 1200 &&
    plain.length > model.bodyText.length * 0.63 &&
    !(
      find(
        main,
        (n) =>
          n.tag === "table" && !/nutrition/i.test(cls(n) + " " + n.attrs.id),
      ) &&
      plain.length > model.bodyText.length * 1.1 &&
      plain.endsWith(model.bodyText.slice(-64)) &&
      plain.startsWith(model.bodyText.slice(0, 64))
    ) &&
    plain.length < model.bodyText.length * 1.65
      ? model.bodyText
      : plain || model.bodyText;
  return bodyText;
}

export function documentContent(
  root,
  url,
  model,
  blocks,
  meta,
  schema,
  formats,
) {
  return renderDocument(
    root,
    url,
    model,
    blocks,
    meta,
    schema,
    selectArticle,
    projectArticle,
    formats,
  );
}

// Both engines render the same tree. Selection and projection are provided
// separately so an alternate engine need not ship the v9 selection policy.
export function renderDocument(
  root,
  url,
  model,
  blocks,
  meta,
  schema,
  select,
  project,
  formats,
) {
  // The article pipeline strips asides and scripts for speed. Here we also
  // need off-page notes, math sources and alternate image URLs.
  const all = root.order;
  const { base, fields } = documentMetadata(all, url, meta, schema, model);
  const notes = collectNotes(all, base);
  const citations = new Map();
  const citationIds = new Map();
  for (const n of all) {
    if (n.attrs["data-testid"] !== "webpage-citation-pill") continue;
    const href = urlOf(find(n, (q) => q.tag === "a")?.attrs.href, base);
    if (!/^https?:/.test(href)) continue;
    if (!citations.has(href))
      citations.set(href, notes.definitions.size + citations.size + 1);
    citationIds.set(n, citations.get(href));
  }
  const { main, bounds } = select(all, root, model, blocks, notes);
  const longform = main.attrs["data-testid"] === "twitterArticleRichTextView";
  const records = formats.html ? [] : null;
  const chartByNode = new Map();
  for (const n of root.findAll("svg")) {
    if (
      n.nodeId < main.nodeId ||
      n.nodeId > main.stop ||
      n
        .ancestors()
        .some((v) =>
          /^(?:aside|template|nav|footer|button|dialog)$/.test(v.tag),
        )
    )
      continue;
    const data = chartData(n);
    if (data) chartByNode.set(n, data);
  }
  let renderedTable = false;
  let cleanedStructure = false,
    inTable = false;
  const embeds = [],
    images = [],
    codeBlocks = [],
    equations = [],
    footnotes = [];
  const firstHeading = find(main, (n) => n.tag === "h1");
  const byline = creditLine(firstHeading, model, fields.published);
  const title = norm(text(all.find((n) => n.tag === "title"))).toLowerCase();
  const heading = norm(text(firstHeading))
    .toLowerCase()
    .replace(/[¶#🔗]+$/u, "")
    .trim();
  const og = norm(
    all.find((n) => n.attrs.property === "og:title")?.attrs.content || "",
  ).toLowerCase();
  const pageName = title || og;
  // Only keep a second, distinct heading. A long suffix can be part of the title.
  const remainder = pageName.startsWith(heading)
    ? pageName.slice(heading.length)
    : "";
  const suffix = remainder.match(/^\s+([-–—|/·])\s+(.+)$/);
  const suffixWords = suffix?.[2].split(/\s+/).length || 0;
  const sectionName = heading.split(/\s+/).length;
  const isSite =
    suffix &&
    (suffix[2] === meta.ogSiteName?.toLowerCase() ||
      (/[-–—]/.test(suffix[1])
        ? suffixWords < 3 && sectionName > suffixWords
        : suffixWords <= 3 && sectionName >= 2 * suffixWords));
  const genericTitle = /^(?:chatgpt|untitled)$|footnote-definition/i.test(
    pageName,
  );
  const keepHeading =
    !firstHeading?.classes().includes("page-header") &&
    !og.includes("{{") &&
    heading &&
    pageName &&
    !genericTitle &&
    pageName !== heading &&
    og !== heading &&
    !isSite &&
    !/^https?:/.test(heading);
  let lastImage = "",
    lastFigure;
  const seenFigures = new Set();
  // Restore a distinct heading in a small header immediately preceding
  // the selected body, including when its wrapper was clipped.
  if (
    firstHeading &&
    keepHeading &&
    firstHeading.parent.parent === main &&
    /^(?:article-header|post-title)$/.test(cls(firstHeading.parent)) &&
    kids(firstHeading.parent).length === 1
  ) {
    bounds.delete(firstHeading.parent);
    bounds.delete(firstHeading);
  }
  const portraits = authorPortraits(all, model.authors);
  const used = new Set();
  const listNumbers = new Map();
  // Retain an authored bibliography when it includes an introductory
  // paragraph and a list, unlike a publisher's related-links widget.
  const authoredReading = new Set();
  for (const h of all) {
    if (
      !/^h[2-5]$/.test(h.tag) ||
      !/^further reading$/i.test(norm(text(h))) ||
      !h.ancestors().includes(main)
    )
      continue;
    const family = kids(h.parent),
      at = family.indexOf(h);
    if (
      family[at + 1]?.tag !== "p" ||
      !/^(ul|ol)$/.test(family[at + 2]?.tag) ||
      norm(text(family[at + 1])).length < 60
    )
      continue;
    authoredReading.add(h);
    for (const sibling of family.slice(at)) {
      if (sibling !== h && !/^(p|ul|ol)$/.test(sibling.tag)) break;
      for (const q of sibling.iterElements()) bounds.delete(q);
    }
  }
  // Keep captions paired with their linked images. A caption that looks
  // like a short navigation link can otherwise be lost between images.
  if (bounds.size)
    for (const n of all) {
      if (n.nodeId < main.nodeId || n.nodeId > main.stop) continue;
      if (
        cls(n).includes("thumbcaption") &&
        !bounds.has(n.parent) &&
        find(n.parent, (q) => q.tag === "img" && !bounds.has(q))
      ) {
        for (const child of n.iterElements()) bounds.delete(child);
      }
      if (
        n.tag === "hr" &&
        n.parent.tag === "div" &&
        n.parent.parent?.classes().includes("markup") &&
        !bounds.has(n.parent.parent) &&
        kids(n.parent).length === 1
      ) {
        bounds.delete(n.parent);
        bounds.delete(n);
      }
    }
  // Keep a curated list of external links after a wiki bibliography.
  // The note definitions still render once, at the end of the document.
  if (notes.definitions.size)
    for (const n of all) {
      if (
        n.tag !== "h2" ||
        !n.parent.classes().includes("mw-parser-output") ||
        n.nodeId < main.nodeId ||
        n.nodeId > main.stop
      )
        continue;
      const label = find(n, (q) => q.classes().includes("mw-headline"));
      if (!label || !/^(?:References|External links)$/i.test(norm(text(label))))
        continue;
      for (const q of n.iterElements()) bounds.delete(q);
      if (label.attrs.id === "External_links") {
        const siblings = kids(n.parent);
        const list = siblings[siblings.indexOf(n) + 1];
        if (list?.tag === "ul")
          for (const q of list.iterElements()) bounds.delete(q);
      }
    }
  // In a page builder the section heading and its prose can reside in
  // separate sibling widgets. Only reopen the immediately preceding heading.
  const firstBlock = blocks[model.bodyBlockIds[0]]?.element;
  if (firstBlock && bounds.size) {
    // A lead image may have its own layout wrapper before a visible
    // standfirst. Restore only that image and its path, not the byline.
    if (
      firstHeading &&
      fields.description &&
      firstBlock.tag === "p" &&
      norm(text(firstBlock)) === fields.description
    ) {
      const hero = all.find(
        (n) =>
          n.tag === "img" &&
          n.nodeId > firstHeading.nodeId &&
          n.nodeId < firstBlock.nodeId &&
          n.attrs.alt &&
          +n.attrs.width >= 400 &&
          !n.context.isHidden &&
          picture(n, base) &&
          !n.ancestors().some((v) => /^(aside|nav|footer|a)$/.test(v.tag)),
      );
      if (hero) for (const n of [hero, ...hero.ancestors()]) bounds.delete(n);
    }
    const widget = firstBlock
      .ancestors()
      .find((n) => n.classes().includes("elementor-widget-text-editor"));
    if (widget) {
      const group = kids(widget.parent);
      const before = group[group.indexOf(widget) - 1];
      if (
        before?.classes().includes("elementor-widget-heading") &&
        find(before, (q) => /^h[2-6]$/.test(q.tag))
      )
        for (const q of before.iterElements()) bounds.delete(q);
    }
  }
  const renderChildren = (n) => {
    if (n.tag === "ol") {
      let number = Number.parseInt(n.attrs.start, 10) || 1;
      for (const item of kids(n))
        if (item.tag === "li") listNumbers.set(item, number++);
    }
    const parts = [];
    let tail = false;
    let previous;
    for (const child of n.children) {
      if (
        child.tag &&
        (/^h[1-6]$/.test(child.tag) || child.classes().includes("mw-heading"))
      ) {
        const label = norm(text(child));
        tail =
          (label === "Next Steps" &&
            n.classes().includes("mdx-content") &&
            find(n, (q) => q.classes().includes("card-group"))) ||
          /^(?:related articles|see also)$/i.test(label) ||
          (/^further reading$/i.test(label) && !authoredReading.has(child)) ||
          (/^references$/i.test(label) &&
            !!notes.definitions.size &&
            !n.classes().includes("ltx_bibliography"));
      }
      if (tail) continue;
      if (
        typeof child === "string" &&
        /^[\p{L}\p{N}]/u.test(child) &&
        parts.at(-1)?.md.match(/\[\^\d+\]$/)
      )
        parts.push(pair(" "));
      if (
        typeof child === "string" &&
        !child.trim() &&
        /^(?:span|small)$/.test(n.tag) &&
        n.classes().includes("container")
      )
        continue;
      if (
        typeof child === "string" &&
        !child.trim() &&
        /^(?:ul|ol)$/.test(n.tag)
      )
        continue;
      if (
        typeof child === "string" &&
        child.startsWith("،") &&
        parts.at(-1)?.md.endsWith("**")
      )
        parts.push(pair(" "));
      if (
        typeof child === "string" &&
        /^[\p{L}]/u.test(child) &&
        /^(?:math|mjx-container)$/.test(previous?.tag) &&
        parts.at(-1)?.md.endsWith("$")
      )
        parts.push(pair(" "));
      const part =
        typeof child === "string" &&
        child.includes("\n\n") &&
        (n.classes().includes("whitespace-pre-wrap") ||
          n.parent?.classes().includes("whitespace-pre-wrap"))
          ? join(
              child.split(/\n{2,}/).map((s) => mathText(s, equations)),
              "\n\n",
            )
          : render(child);
      // An italic variable followed by an italic exponent needs its own
      // text boundary when a reader flattens the <sup> element.
      const power =
        child.tag === "sup" &&
        /^(?:i|em)$/.test(previous?.tag) &&
        /^[\p{L}]$/u.test(text(previous)) &&
        /^[\p{L}]$/u.test(text(child)) &&
        kids(child).some((q) => q.tag === "em" || q.tag === "i");
      const gap = power ? "\u2009" : inlineGap(n, previous, child);
      if (gap && part.md && parts.at(-1)?.md) parts.push(pair(gap));
      previous = child;
      if (
        child.tag === "span" &&
        child.classes().includes("tooltip-trigger") &&
        part.md &&
        !parts.at(-1)?.md.endsWith(" ") &&
        parts.at(-1)?.md.match(/[^\s]$/)
      )
        part.md = " " + part.md;
      parts.push(part);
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
    if (
      !inDiscussion &&
      !inNote &&
      !inTable &&
      bounds.has(n) &&
      !(
        n === firstHeading &&
        keepHeading &&
        (n.parent === main ||
          n.parent === firstBlock?.parent ||
          find(n, (q) => q.tag === "br"))
      ) &&
      !n.classes().includes("single_post__excerpt")
    )
      return pair();
    if (
      n.depth > 160 ||
      (!isNote && (notes.skip.has(n) || notes.definitions.has(n)))
    )
      return pair();
    if (
      t === "cite" &&
      n.classes().includes("ltx_cite") &&
      kids(n).length &&
      kids(n).every((q) => notes.refs.has(q)) &&
      n.children.every((q) => typeof q !== "string" || /^[\s,;\[\]]*$/.test(q))
    )
      return join(
        kids(n).map((q) => render(q)),
        " ",
      );
    if (citationIds.has(n)) {
      const id = citationIds.get(n);
      used.add(id);
      return pair(" [" + id + "] ", "[^" + id + "]");
    }
    if (notes.refs.has(n)) {
      const number = notes.refs.get(n);
      used.add(number);
      return pair(" [" + number + "] ", "[^" + number + "]");
    }
    const eq = equation(n);
    if (eq) {
      if (
        t === "math" &&
        n.ancestors().some((v) => /\bltx_equation(?:group)?\b/.test(cls(v)))
      )
        eq.display = true;
      equations.push(eq);
      const s = mathMarkdown(eq);
      return pair(" " + eq.latex + " ", s);
    }
    if (
      t === "table" &&
      /\bltx_(?:equation|equationgroup|eqn_table)\b/.test(c)
    ) {
      const formulae = Array.from(n.iterElements()).filter(
        (q) => q.tag === "math",
      );
      if (formulae.length) return join(formulae.map((q) => render(q)));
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
      return pair("", block(embedLink(src)));
    }
    if (
      t === "span" &&
      n.classes().includes("sr-only") &&
      /^[+/]$/.test(text(n)) &&
      n.ancestors().some((q) => /\b(?:sfrac|frac)\b/.test(cls(q)))
    )
      return pair(text(n));
    if (
      t === "span" &&
      n.classes().includes("sr-only") &&
      /^\d+ out of \d+$/.test(norm(text(n)))
    )
      return pair(norm(text(n)));
    if (
      t === "span" &&
      a["aria-hidden"] === "true" &&
      n.parent.children.some(
        (q) =>
          q.tag === "span" &&
          q.classes().includes("sr-only") &&
          /^\d+ out of \d+$/.test(norm(text(q))),
      )
    )
      return pair();
    const sr = t === "a" && find(n, (v) => v.classes().includes("sr-only"));
    if (sr) {
      if (!/[\p{L}\p{N}]/u.test(text(n).replace(text(sr), ""))) {
        const label = norm(text(sr)),
          href = urlOf(a.href, base, true);
        return pair(
          label,
          href ? "[" + escape(label) + "](" + href + ")" : escape(label),
        );
      }
    }
    if (
      t === "a" &&
      n.classes().includes("ltx_ref") &&
      a.href?.startsWith("#") &&
      /^(?:#S|#A|#eq)/.test(a.href)
    )
      return renderChildren(n);
    if (
      t === "ul" &&
      (a["aria-label"] === "Series" || /legend/i.test(c)) &&
      n
        .ancestors()
        .some(
          (q) =>
            q.tag === "figure" &&
            find(q, (v) => v.tag === "text" && /axis[-_]?label/i.test(cls(v))),
        )
    )
      return pair();
    if (
      t === "button" &&
      inTable &&
      a["aria-expanded"] != null &&
      (n.parent.tag === "th" ||
        /^(?:rowheader|columnheader)$/.test(n.parent.attrs.role) ||
        n.parent.attrs["aria-colspan"])
    )
      return renderChildren(n);
    if (
      t === "button" &&
      n.parent.attrs["data-keyword"] &&
      a["aria-haspopup"] === "dialog" &&
      n.ancestors().some((q) => q.tag === "p")
    )
      return renderChildren(n);
    if (n !== main && !isNote && control(n)) {
      if (
        a.hidden == null &&
        (a["aria-hidden"] === "true" || a.role === "tablist" || t === "aside")
      )
        cleanedStructure = true;
      return pair();
    }
    if (n !== main && !isNote && ignored(n)) return pair();
    if (
      t === "section" &&
      n.stop - n.nodeId < 8 &&
      /^comments\s*no comments yet\.?$/i.test(norm(text(n)))
    )
      return pair();
    if (
      t === "div" &&
      typeof n.children[0] === "string" &&
      /^(?:posted|written|published) by /i.test(n.children[0]) &&
      model.authors.some((name) => norm(text(n)).includes(name)) &&
      model.publishedAtRaw &&
      norm(text(n)).includes(model.publishedAtRaw) &&
      norm(text(n)).length < 140
    )
      return pair();
    if (
      t === "div" &&
      n.children.some((q) => q.tag && q.classes().includes("story-list")) &&
      /^related (?:articles|stories|posts)$/i.test(norm(text(kids(n)[0])))
    )
      return pair();
    if (
      /^(div|p)$/.test(t) &&
      n.children.length === 1 &&
      typeof n.children[0] === "string" &&
      /^\d+\s*min(?:ute)?s?\s+read$/i.test(n.children[0].trim())
    )
      return pair();
    if (
      n.classes().includes("notetitle") &&
      notes.definitions.size &&
      /^notes$/i.test(norm(text(n)))
    )
      return pair();
    if (
      t === "h2" &&
      /(?:^|\s)article-header\b/i.test(cls(n.parent)) &&
      !firstHeading &&
      title
    ) {
      const words = title.match(/[\p{L}\p{N}]+/gu) || [];
      const heading = norm(text(n)).toLowerCase();
      if (words.length >= 3 && words.every((w) => heading.includes(w)))
        return pair();
    }
    if (t === "figcaption") {
      const credit = attribution(n, renderChildren);
      if (credit) {
        cleanedStructure = true;
        return credit;
      }
    }
    if (c.includes("not-machine:hidden") && n.parent?.tag.match(/^h[1-6]$/))
      return pair();
    if (t === "a" && a.href?.startsWith("#") && /^[↩↵]/.test(text(n)))
      return pair();
    if ((n === firstHeading && !keepHeading) || n === byline) return pair();
    if (
      t === "div" &&
      n.parent === firstHeading?.parent &&
      n.nodeId > firstHeading.nodeId &&
      kids(n).length === 2 &&
      model.authors.length &&
      model.authors.every((name) => text(n).includes(name)) &&
      kids(n).some((line) => /\b\d{4}\b/.test(text(line))) &&
      text(n).length < 240
    )
      return pair();
    if (
      t === "p" &&
      /^For more on this topic$/i.test(norm(text(n))) &&
      find(n.parent, (q) => /^digestPostEmbed-/.test(cls(q)))
    )
      return pair();
    if (
      t === "span" &&
      n.classes().includes("invisible") &&
      n.parent.tag === "a" &&
      /^https?:\/\/$/.test(text(n))
    )
      return pair();
    if (t === "span" && /^citation/.test(c) && a["aria-hidden"] === "true")
      return pair();
    if (
      t === "a" &&
      n.classes().includes("heading-anchor") &&
      norm(text(n)).length > 1
    )
      return renderChildren(n);
    if (
      /^h[1-6]$/.test(t) &&
      /^(?:Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday), [A-Z][a-z]+ \d{1,2}, \d{4}$/.test(
        norm(text(n)),
      )
    )
      return pair();
    if (
      t === "p" &&
      find(n, (v) => v.tag === "time" && norm(text(n)) === norm(text(v)))
    )
      return pair();
    if (
      t === "div" &&
      /\[&_p\]:/.test(c) &&
      n.parent?.tag === "article" &&
      n === kids(n.parent).at(-1) &&
      !kids(n).length &&
      norm(text(n)).length < 60
    )
      return pair();
    if (
      t === "div" &&
      n.classes().includes("muted") &&
      /^(?:linked mentions|backlinks)$/i.test(norm(text(n)))
    )
      return pair();
    if (
      t === "div" &&
      n.classes().includes("desktop-container") &&
      find(n, (q) => q.attrs.id?.includes("toc-header"))
    )
      return pair();
    if (
      t === "div" &&
      n.classes().includes("mobile-container") &&
      find(n, (q) => q.classes().includes("collapse-header"))
    )
      return pair();
    if (
      t === "span" &&
      /^text-sm\b/.test(c) &&
      /^[\w+#.-]{1,22}$/.test(text(n)) &&
      n
        .ancestors()
        .slice(0, 3)
        .some((v) =>
          find(
            v,
            (q) => q.tag === "code" && cls(q).includes("language-" + text(n)),
          ),
        )
    )
      return pair();
    if (t === "a" && /^\s*\d+ (?:Likes|Shares)\s*$/i.test(text(n)))
      return pair();
    if (t === "div" && n.classes().includes("CodeTabGroup")) {
      const blocks = Array.from(n.iterElements()).filter(
        (v) => v.tag === "pre",
      );
      if (blocks.length) return join(blocks.map((pre) => render(pre)));
    }
    if (t === "ul" && find(n, (v) => v.tag === "ul")) {
      const links = Array.from(n.iterElements()).filter((v) => v.tag === "a");
      if (
        links.length >= 4 &&
        links.every((v) => v.attrs.href?.startsWith("#"))
      )
        return pair();
    }
    if (
      t === "a" &&
      a.href?.startsWith("#") &&
      find(n, (q) => /^h[1-6]$/.test(q.tag))
    )
      return renderChildren(n);
    if (
      /(?:^|\s)(?:permalink-widget|headerlink|heading-anchor|footnote-definition-label|upper-deck|breadcrumb|date-label|mw-cite-backlink)(?:\s|$)/i.test(
        c,
      )
    )
      return pair();
    if (
      /^(?:meta|date)$/.test(c) &&
      /^\s*(?:[A-Z][a-z]+ \d|[0-9])/i.test(text(n))
    )
      return pair();
    if (
      t === "div" &&
      !kids(n).length &&
      /^\s*(?:Pinned|\d+ (?:Likes|Shares))\s*$/i.test(text(n))
    )
      return pair();
    if (t === "div" && /\bactions\b/.test(c) && n.parent?.tag.match(/^h\d$/))
      return pair();
    if (
      t === "a" &&
      /^#/.test(a.href) &&
      /^(?:#|¶|🔗|\u00a7)$/.test(norm(text(n)))
    )
      return pair();
    if (
      t === "h1" &&
      n !== firstHeading &&
      heading === norm(text(n)).toLowerCase()
    )
      return pair();
    if (t === "div" && /^text-sm\b/.test(c) && /^Blog$/i.test(norm(text(n))))
      return pair();
    if (t === "div" && c === "footnote-definition" && isNote)
      return renderChildren(n);

    if (a["data-partnereventstore"]) {
      const body = announcement(a["data-partnereventstore"], base, embeds);
      if (body) return body;
    }
    if (t === "noscript" && !find(n, (q) => q.tag === "img")) return pair();
    if (
      t === "div" &&
      n.classes().includes("Box-header") &&
      n.parent.classes().includes("Box--condensed") &&
      find(n.parent, (v) => v.classes().includes("js-file-line-container"))
    )
      return pair();
    if (t === "div" && a["data-testid"] === "markdown-code-block") {
      const pre = find(n, (q) => q.tag === "pre");
      if (pre) return render(pre);
    }
    if (t === "figure") {
      // Repeated hero images can occur in both the header and body. Keep
      // distinct captions on reused media, even when the URLs agree.
      const caption = kids(n).find((q) => q.tag === "figcaption");
      const src = caption && find(n, (q) => q.tag === "img");
      if (src) {
        const image = picture(src, base);
        const key =
          image &&
          !find(n, (q) => q.tag === "img" && q !== src) &&
          image.src + "\n" + norm(text(caption));
        if (key && seenFigures.has(key)) return pair();
        if (key) seenFigures.add(key);
      }
    }
    if (t === "img") {
      if (decorative(n)) return pair();
      if (
        a.alt === "" &&
        portraits.has(a.src) &&
        !n.ancestors().some((v) => v.tag === "figure" || v.tag === "picture")
      )
        return pair();
      let image = picture(n, base);
      if (
        image &&
        !image.alt &&
        a.srcset &&
        !a.src &&
        n.parent.tag === "figure"
      ) {
        const sibling = kids(n.parent).find(
          (q) =>
            q.tag === "img" &&
            q.attrs.alt &&
            q.attrs.src &&
            a.srcset.includes(q.attrs.src),
        );
        if (sibling) image = picture(sibling, base) || image;
      }
      if (!image) return pair();
      if (longform && /^https:\/\/pbs\.twimg\.com\/media\//.test(image.src)) {
        const u = new URL(image.src);
        if (["small", "medium"].includes(u.searchParams.get("name"))) {
          u.searchParams.set("name", "large");
          image.src = u.href;
        }
      }
      // Collapse thumbnail and lightbox copies while keeping repeated inline figures.
      const key = image.src.replace(
        /(?:-\d+x\d+|-(?:small|medium|large))?(?:\.(?:webp|jpe?g|png|avif))(?:\?.*)?$/i,
        "",
      );
      const figure = n.ancestors().find((q) => q.tag === "figure");
      if (
        key === lastImage &&
        n.parent.tag !== "p" &&
        (!figure ||
          figure === lastFigure ||
          !kids(figure).some((q) => q.tag === "figcaption"))
      )
        return pair();
      lastImage = key;
      lastFigure = figure;
      images.push(image);
      const caption =
        image.alt &&
        ((n.parent.tag === "noscript" &&
          !n
            .ancestors()
            .some(
              (q) =>
                q.tag === "figure" && find(q, (v) => v.tag === "figcaption"),
            )) ||
          (n.parent.tag === "figure" &&
            n.parent.parent?.tag === "blockquote" &&
            !find(n.parent, (q) => q.tag === "figcaption")))
          ? block(image.alt)
          : "";
      const markup = "![" + escape(image.alt) + "](" + image.src + ")";
      return pair(
        caption || " ",
        (n.parent.tag === "p" ||
        (n.parent.tag === "article" &&
          kids(n.parent).some((q) => q !== n && q.tag === "img"))
          ? markup
          : block(markup)) + escape(caption),
      );
    }
    if (t === "svg") {
      if ((a.role === "graphics-symbol" && !inTable) || listIcon(n))
        return pair();
      if (decorative(n)) return pair();
      const result = chart(n);
      const data = chartByNode.get(n);
      if (data) {
        cleanedStructure = true;
        const list = data.points
          .map((s) => "- " + escape(s).replaceAll("$", "\\$"))
          .join("\n");
        return pair(
          block(result.plain.trim()) + block(data.points.join("\n")),
          block(result.md.trim()) + block(list),
        );
      }
      if (result.plain.includes("\n")) cleanedStructure = true;
      else if (
        !inTable &&
        n.parent.tag !== "p" &&
        a.role !== "graphics-symbol"
      ) {
        const diagram = staticDiagram(n);
        if (diagram) {
          records?.push(diagram);
          return pair(block(result.plain), block(diagram.source));
        }
      }
      return result;
    }
    if (
      t === "br" &&
      n.parent.tag === "p" &&
      kids(n.parent).filter((q) => q.tag === "img").length >= 2
    )
      return pair("\n", "\n\n");
    if (t === "br" && n.parent.tag === "td" && !inTable)
      return pair("\n", "\n\n  \n");
    if (t === "br") return pair("\n", "  \n");
    if (
      t === "div" &&
      n.classes().includes("signature-delimiter") &&
      norm(text(n)) === "--"
    )
      return pair(block("--"), block("\\--"));
    if (t === "hr") return pair("\n", block("---"));
    if (t === "div" && n.classes().includes("code-block") && !a["data-lang"]) {
      const pre = find(n, (v) => v.tag === "pre");
      if (pre) return render(pre);
    }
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
    if (tableCandidate(n)) {
      const wasInTable = inTable;
      inTable = t !== "table" || !!find(n, (q) => q.tag === "th");
      const table = documentTable(n, renderChildren, records);
      inTable = wasInTable;
      if (table) {
        renderedTable = true;
        if (
          t !== "table" ||
          find(n, (q) => q.tag === "tr" && q.attrs["aria-hidden"] === "true")
        )
          cleanedStructure = true;
        return table;
      }
    }
    const p = renderChildren(n);
    let { plain, md } = p;
    if (!md.trim()) return p;
    if (
      t === "span" &&
      (n.classes().includes("tooltip-trigger") ||
        (n.classes().includes("container") && find(n, (v) => v.tag === "sub")))
    )
      return pair(plain.trim(), md.trim());
    if (
      t === "a" &&
      a.href?.startsWith("#") &&
      find(n, (q) => /^h[1-6]$/.test(q.tag) && q.attrs.id === a.href.slice(1))
    )
      return p;
    if (t === "a") {
      if (n.ancestors().some((n) => /^h[1-6]$/.test(n.tag))) return p;
      if (md.includes("![")) {
        // A link around a figure must not wrap paragraphs or a caption in
        // Markdown link syntax. Only link the image itself.
        if (md.trim().includes("\n") && find(n, (q) => q.tag === "figure")) {
          const url = urlOf(a.href, base, true);
          return pair(
            plain,
            url
              ? md.replace(
                  /^(!\[.*?\]\([^\n]+?\))$/m,
                  (_, m) => "[" + m + "](" + url + ")",
                )
              : md,
          );
        }
        const dest = urlOf(a.href, base, true);
        if (
          dest &&
          n.parent.tag === "p" &&
          norm(text(n.parent)) &&
          n.parent.children.some(
            (part) => typeof part === "string" && part.trim(),
          )
        )
          return pair(plain, "[" + md.trim() + "](" + dest + ") ");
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
      md = md.replace(/&lt;([a-z][\w-]*)&gt;/gi, "\\<$1>");
      const spaced =
        /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(plain) ||
        /zh|ja/.test(all[0]?.attrs.lang);
      const gap = spaced ? " " : "";
      const lead =
        !spaced && /^\s/.test(plain) && n.parent.tag === "span" ? " " : "";
      const href = (
        a.href?.startsWith("#")
          ? urlOf(a.href, null, true)
          : urlOf(a.href, base, true)
      )
        .replace(/%28/gi, "\\(")
        .replace(/%29/gi, "\\)");
      return pair(
        gap + plain + gap,
        href
          ? lead +
              gap +
              "[" +
              md.trim() +
              "](" +
              href +
              (a.title && !/[<>"\n\\]/.test(a.title)
                ? ' "' + a.title + '"'
                : "") +
              ")" +
              gap
          : md,
      );
    }
    if (
      ["b", "strong", "i", "em", "code"].includes(t) &&
      n.ancestors().some((n) => /^h[1-6]$/.test(n.tag))
    )
      return p;

    if (
      longform &&
      t === "span" &&
      /font-weight:\s*(?:bold|[6-9]00)\b/i.test(a.style) &&
      !md.includes("**")
    )
      return pair(plain, "**" + md.trim() + "**");
    if (/^(?:b|strong|i|em)$/.test(t)) {
      const mark = t === "b" || t === "strong" ? "**" : "*";
      const pos = n.parent.children.indexOf(n);
      const gap =
        (/\s$/.test(md) || (kids(n).length && /\s$/.test(plain))) &&
        (n.parent.children[pos + 1]?.tag === "a" ||
          /^[)\p{L}\p{N}]/u.test(text(n.parent.children[pos + 1])))
          ? " "
          : "";
      const prev = n.parent.children[pos - 1];
      if (prev?.tag === "sup" && /^\d+$/.test(text(prev)))
        return pair(" " + plain, " " + mark + md.trim() + mark);
      const lead =
        /^\s/.test(md) &&
        pos > 0 &&
        (prev?.attrs?.role === "doc-noteref" ||
          notes.refs.has(prev) ||
          /[\p{L}\p{N}]$/u.test(text(prev)))
          ? " "
          : "";
      // Give isolated math symbols a boundary next to operators and
      // hyphenated infixes. Leave inline emphasis inside prose words alone.
      const variable = mark === "*" && /^\p{L}$/u.test(md) && equations.length;
      const before =
        variable && typeof prev === "string" && /-\p{L}+-$/u.test(prev)
          ? " "
          : lead;
      const next = n.parent.children[pos + 1];
      const after =
        variable &&
        typeof next === "string" &&
        /^(?:-\p{L}+-|[+−×÷=]\d)/u.test(next)
          ? " "
          : gap;
      return pair(plain, before + mark + md.trim() + mark + after);
    }
    if (t === "sub" || (t === "sup" && !md.includes("[^")))
      return pair(plain, "<" + t + ">" + md + "</" + t + ">");
    if (t === "del" || t === "s") return pair(plain, "~~" + md.trim() + "~~");
    if (t === "li" && !isNote)
      return pair(
        "\n" + plain.trim(),
        "\n" +
          (listNumbers.has(n) ? listNumbers.get(n) + ". " : "- ") +
          md
            .trim()
            .replace(/ *\n(?:[ \t]*\n)+(?= *[-*] | *\d+\. )/g, "\n")
            .replace(/ *\n(?:[ \t]*\n)+/g, "\n\n")
            .replace(/\n(?=[^\n])/g, "\n\t"),
      );
    if (/^h[1-6]$/.test(t))
      md =
        "#".repeat(Math.max(2, +t[1])) +
        " " +
        norm(md).replace(/^(\d+)\.(?= )/, "$1\\.");
    const kind =
      a["data-callout"] ||
      c.match(
        /\b(?:callout-|alert-|admonition\s+)(info|warning|danger|success|tip|note|caution|important|error)\b/i,
      )?.[1];
    if (kind || t === "blockquote") {
      if (t === "blockquote" && n.ancestors().some((q) => q.tag === "td"))
        md = md
          .replace(/(  \n){3,}/g, "  \n  \n")
          .replace(/\n +(?=\S)/g, "\n")
          .replace(/\)  +(?=\S)/g, ") ")
          .replace(/(  \n  \n)\s*---/g, "$1---");

      const label = kind
        ? "[!" +
          escape(kind) +
          "]" +
          (/^[+-]$/.test(a["data-callout-fold"])
            ? a["data-callout-fold"]
            : "") +
          " "
        : "";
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
      if (kind) {
        const title = norm(
          text(
            find(n, (q) =>
              /(?:^|\s)(?:admonition|callout)-title(?:\s|$)/.test(cls(q)),
            ),
          ),
        );
        if (title && !md.trim().startsWith(title)) md = title + "\n" + md;
      }
      if (kind) md = md.trim().replace(/\s*\n\s*/g, "\n");
      return pair(
        block((kind || "") + " " + plain),
        block(
          (
            label +
            md
              .trim()
              .replace(/  \n *  \n */g, "  \n  \n")
              .replace(/(?<! )\n\s*\n/g, "\n\n")
          ).replace(/^/gm, "> "),
        ),
      );
    }
    if (
      longform &&
      t === "div" &&
      n.parent.classes().includes("public-DraftStyleDefault-block") &&
      kids(n).length === 1 &&
      kids(n)[0].tag === "a"
    )
      return p;
    if (BLOCK_TAGS.has(t) || a["data-as"] === "p")
      return pair(block(plain.trim()), block(md.trim()));
    return pair(plain, md);
  }
  const thread = discussionContent(all, base, render);
  inDiscussion = false;
  const letter =
    cls(main).split(" ").includes("letter-body") &&
    kids(main.parent).find((n) => n.classes().includes("email-meta"));
  const intro = all.find((n) => n.classes().includes("single_post__excerpt"));
  if (letter) for (const n of letter.iterElements()) bounds.delete(n);
  const prefix =
    letter || (intro && main.classes().includes("single_post__content") && intro);
  let content = thread;
  if (!content) {
    const lead =
      !firstHeading && !bounds.size && headlinePhoto(main, model.title, render);
    content = prefix ? join([render(prefix), render(main)]) : render(main);
    if (lead) content = join([lead, content], "\n\n");
  }
  if (longform && !thread) {
    const view = main
      .ancestors()
      .find((q) => q.attrs["data-testid"] === "twitterArticleReadView");
    const lead =
      view &&
      find(
        view,
        (q) =>
          q.nodeId < main.nodeId && q.attrs["data-testid"] === "tweetPhoto",
      );
    const hero = lead && find(lead, (q) => q.tag === "img");
    if (hero) {
      bounds.delete(hero);
      const start = images.length;
      const img = render(hero);
      if (img.md) {
        if (images.length > start) images.unshift(images.pop());
        content.md = img.md + content.md;
      }
    }
  }
  // A paper's download link can precede the model's first prose block.
  // Look only at direct siblings of the paper body, away from toolbars.
  if (!thread && equations.length && bounds.size) {
    const pdf = kids(main).find(
      (q) =>
        bounds.has(q) &&
        /^(?:a|span|p)$/.test(q.tag) &&
        /^(?:(?:view|download|full text) )?pdf(?: version)?$/i.test(
          norm(text(q)),
        ) &&
        find(q, (v) => v.tag === "a" && /\.pdf(?:$|[?#])/i.test(v.attrs.href)),
    );
    if (pdf && !ignored(pdf) && !control(pdf)) {
      const a = find(
        pdf,
        (v) => v.tag === "a" && /\.pdf(?:$|[?#])/i.test(v.attrs.href),
      );
      const href = urlOf(a.attrs.href, base);
      if (href && !content.md.includes(href) && !ignored(a) && !control(a)) {
        const label = norm(text(pdf));
        content.md =
          block("[" + escape(label) + "](" + href + ")") + content.md;
        content.plain = block(label) + content.plain;
      }
    }
  }
  if (!thread && notes.definitions.size) {
    const lastDefinition = [...notes.definitions.keys()].at(-1);
    const see = all.find(
      (q) =>
        q.tag === "p" &&
        q.classes().includes("seealso") &&
        q.ancestors().includes(main) &&
        bounds.has(q) &&
        kids(q).some((x) => x.tag === "a") &&
        q.nodeId > lastDefinition.nodeId,
    );
    if (see) {
      inNote = true;
      const cross = render(see);
      inNote = false;
      content.md += cross.md;
      content.plain += cross.plain;
    }
  }
  if (letter) {
    const footer = kids(main.parent).find((n) =>
      n.classes().includes("letter-footer"),
    );
    if (footer) {
      for (const child of kids(footer)) {
        if (!/\bsignature-(?:delimiter|detail)\b/.test(cls(child))) continue;
        const part = render(child);
        content.plain += block(part.plain.trim());
        content.md += block(part.md.trim().replace(/^--$/, "\\--"));
      }
    }
  }
  if (!thread && !letter && !renderedTable) {
    for (const table of comparisonTables(all)) {
      if (ignored(table) || control(table)) continue;
      inTable = true;
      const value = documentTable(table, renderChildren, records);
      inTable = false;
      if (!value?.md) continue;
      const label = norm(table.attrs["aria-label"]);
      content.md += block("### " + escape(label)) + value.md;
      content.plain += block(label) + value.plain;
      cleanedStructure = true;
    }
  }
  // A subtitle next to a legacy table layout may carry the only visible credit.
  if (!thread && firstHeading?.parent === main) {
    const group = kids(main),
      index = group.indexOf(firstHeading);
    const sub = group[index + 1];
    if (
      sub &&
      /^h[23]$/.test(sub.tag) &&
      find(sub, (n) => n.tag === "a") &&
      /\b(?:19|20)\d\d\b/.test(text(sub)) &&
      !content.plain.includes(norm(text(sub))) &&
      group[index + 2] &&
      find(group[index + 2], (q) => q.tag === "table")
    ) {
      const label = norm(text(sub));
      content.md =
        block("#".repeat(+sub.tag[1]) + " " + escape(label)) + content.md;
      content.plain = block(label) + content.plain;
    }
  }
  // Some layouts separate the main heading from the selected article container.
  if (!thread && (!firstHeading || bounds.has(firstHeading))) {
    const header = all.find(
      (n) =>
        n.tag === "h1" &&
        (n.nodeId < main.nodeId || n === firstHeading) &&
        n.classes().includes("elementor-heading-title"),
    );
    if (
      header &&
      norm(text(header)) &&
      !title.includes(norm(text(header)).toLowerCase()) &&
      !content.md.includes(norm(text(header)))
    )
      content.md = block("## " + escape(norm(text(header)))) + content.md;
  }
  if (
    used.size &&
    !all.some(
      (n) => n.attrs.id === "footnote-label" && n.classes().includes("sr-only"),
    )
  ) {
    content.md = content.md.replace(
      /(?:\s*(?:---|#{1,6} (?:Footnotes|Notes|Endnotes)))+\s*$/i,
      "",
    );
    content.plain = content.plain.replace(
      /\n\s*(?:Footnotes|Notes|Endnotes)\s*$/i,
      "",
    );
  }
  if (
    used.size &&
    all.some(
      (n) => n.attrs.id === "footnote-label" && n.classes().includes("sr-only"),
    ) &&
    !/## Footnotes\s*$/.test(content.md)
  )
    content.md += block("## Footnotes");
  if (
    used.size &&
    all.some(
      (n) =>
        /^(?:footnotes|footnotes-segment)$/.test(cls(n)) &&
        kids(n)[0]?.tag === "hr",
    )
  )
    content.md += block("---");
  const markdownBody = content.md;
  for (const [def, number] of notes.definitions) {
    if (
      !used.has(number) &&
      !(
        def.attrs.id?.startsWith("cite_note") &&
        (main.classes().includes("mw-parser-output") ||
          def
            .ancestors()
            .some(
              (n) =>
                n.classes().includes("mw-parser-output") &&
                n.nodeId >= main.nodeId &&
                n.stop <= main.stop,
            ))
      )
    )
      continue;
    inNote = true;
    let p = cleaned(render(def, true));
    for (const next of notes.continuations.get(def) || [])
      p = cleaned(join([p, render(next, true)]));
    if (
      def.tag === "p" &&
      /note\d+$/i.test(def.attrs.id) &&
      p.plain.startsWith(number + ". ")
    )
      p = pair(p.plain.replace(/^\d+\.\s+/, ""), p.md.replace(/^\d+\.\s+/, ""));
    if (cls(def) === "footnote-footer")
      p = pair(p.plain.replace(/^\.\s*/, ""), p.md.replace(/^\.\s*/, ""));
    if (!p.plain && !p.md) continue;
    footnotes.push({ number, text: p.plain, markdown: p.md });
    content.plain += block("[" + number + "] " + p.plain);
    content.md += block("[^" + number + "]: " + p.md);
  }
  for (const [href, number] of citations) {
    if (!used.has(number)) continue;
    const label = new URL(href).hostname.replace(/^www\./, "");
    const markdown = "[" + escape(label) + "](" + href + ")";
    content.md += block("[^" + number + "]: " + markdown);
    content.plain += block("[" + number + "] " + label);
    footnotes.push({ number, text: label, markdown });
  }
  content.md = content.md
    .trim()
    .replace(/^---\s*\n/, "")
    .replace(
      /\n\s*---\s*\n\s*---\s*\n/g,
      main.classes().includes("markup") ||
        find(main, (q) => q.classes().includes("markup"))
        ? "\n\n---\n\n"
        : "\n\n",
    )
    .replace(/(?:\n\s*(?:---|#{1,6} [^\n]+))+\s*$/, "")
    .replace(/(\!\[[^\n]*?\]\([^\s]+?\))\n{3,} +\n+(?=!\[)/g, "$1 ");
  let { plain, md } = cleaned(content);
  if (/\bfeedCommentBody-/.test(cls(main))) {
    const known = new Set(images.map((img) => img.src));
    for (const file of attachments(main, base, fields.image)) {
      if (known.has(file.src)) continue;
      images.push(file);
      md += block("![" + escape(file.alt) + "](" + file.src + ")").trimEnd();
    }
  }
  const image = fields.image || images[0]?.src || null;
  const bodyText = project(
    model,
    plain,
    main,
    thread,
    cleanedStructure,
    equations,
    codeBlocks,
    footnotes,
  );
  const result = {
    ...fields,
    ...countWords(bodyText),
    extractorType: thread
      ? "discussion"
      : letter
        ? "email"
        : model.isArticle
          ? "article"
          : "document",
    bodyText,
    image,
    images,
    embeds,
    charts: [...chartByNode.values()],
    equations,
    codeBlocks,
    footnotes,
  };
  // HTML uses the shared Markdown representation, before code previews.
  if (formats.html) {
    result.html = documentHtml(
      thread?.linked
        ? cleaned(pair("", thread.linked)).md
        : footnotes.length
          ? cleaned(pair("", markdownBody)).md
          : md || escape(model.bodyText || ""),
      footnotes,
      embeds,
      base,
      records,
    );
  }
  if (formats.markdown) {
    result.markdown =
      (codeBlocks.length ? codePreview(md, codeBlocks) : md) ||
      escape(model.bodyText || "");
  }
  return result;
}
