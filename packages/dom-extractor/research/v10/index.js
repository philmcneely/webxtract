import { pageFeatures } from "./page.js";
import * as forests from "./forest.js";
import { features } from "./features.js";
import { articleEdges, articleContent } from "./edges.js";
import { cls, text, norm, find, urlOf } from "../../src/document-utils.js";
import { refineMetadata } from "./metadata.js";
import { withFrontmatter } from "../../src/frontmatter.js";
import { outputFormats } from "../../src/formats.js";
import { renderDocument, spanRange } from "../../src/document.js";

function bodyTextOf(v) {
  if (v.tag !== "table" || !v.text.startsWith("- ") || !v.text.includes("\n  - ")) return v.text;
  const rows = [];
  for (const row of v.element.findAll("tr")) {
    if (row.ancestors().find((a) => a.tag === "table") !== v.element) continue;
    const cells = row.children.filter((c) => c.tag === "th" || c.tag === "td");
    if (cells.length) rows.push(cells.map((c) => c.spacedText()).join(" | "));
  }
  return rows.join("\n") || v.text;
}

export const modelVersion = __WEBXTRACT_VERSION__;
export class ExtractError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
    this.name = "ExtractError";
  }
}
function best(rows, score) {
  let top;
  for (const row of rows) {
    const p = score(row.x);
    if (!top || p > top.p) top = { ...row, p };
  }
  return top;
}
// A date can be locally plausible but describe another document. Retain
// independent page evidence when the same day also occurs in a citation.
function publicationDates(f, url) {
  let articles, heading, containers;
  return f.date.filter(({ node, bits, raw }) => {
    // JSON-LD, document meta and dated permalinks are independent
    // sources even if the same value also occurs in a child element.
    if (!node || bits[0] || bits[1] || bits[4] || bits[9]) return true;
    const path = [node, ...node.ancestors()];
    const owner = path.find((n) => n.tag === "article");
    if (owner) {
      articles ??= f.root.findAll("article");
      heading ??= f.root.find("h1") || false;
      if (articles.length > 1 && !containers) {
        containers = new Set(
          articles.filter((n, i) => articles[i + 1]?.nodeId <= n.stop),
        );
      }
      // An index heading lies outside its cards. A time linked to the
      // current permalink can identify the primary post in a thread.
      if (
        articles.length > 1 &&
        !owner.find("h1") &&
        !path.some(
          (n) =>
            n.tag === "a" &&
            n.attrs.href &&
            url &&
            urlOf(n.attrs.href, url) === url,
        ) &&
        (path.filter((n) => n.tag === "article").length > 1 ||
          (!containers.has(owner) &&
            owner.findAll("p").length < 2 &&
            (heading ? heading.nodeId < owner.nodeId : owner.find("a"))))
      )
        return false;
    }
    if (
      path.some(
        (n) =>
          n.tag === "cite" ||
          n.attrs.itemprop === "dateModified" ||
          (!/^(html|body|main)$/.test(n.tag) &&
            /(?:^|[\s_-])(?:related|recommend(?:ed|ations)?|more-stories|read-next|footnotes?|endnotes?|references|bibliography|reflist|citation|cite[-_]note|infobox|doc-noteref|fn\d+|updated-at|updated-time)(?:$|[\s_:-])/i.test(
              [cls(n), n.attrs.id, n.attrs.role, n.attrs.itemprop].join(" "),
            )),
      )
    )
      return false;
    const line = node.tag === "time" && node.parent ? node.parent : node;
    const value = (
      line.stop - line.nodeId < 24 ? text(line) : node.readableText()
    ).slice(0, 360);
    const pos = value.indexOf(raw);
    // A machine-readable timestamp may differ from its visible date.
    const before =
      pos >= 0
        ? value.slice(0, pos)
        : node !== line
          ? value.split(text(node))[0]
          : value;
    return !(
      /(?:updated|modified|revised)\s*(?:on|at)?\s*[:·-]?\s*$/i.test(before) ||
      (line.tag === "p" &&
        line.find("sup") &&
        /^\s*\d+\s*\w{0,12}\s*$/.test(before))
    );
  });
}

// A block span can cut a self-contained document in half. Prefer a single
// explicit content boundary when its internal structure supports that choice.
function documentRoot(f, articles, selected) {
  const candidates = [];
  const pageTitle = f.meta.pageTitle || "";
  for (const n of f.root.order) {
    if (
      n.tag === "div" &&
      n.attrs.hidden != null &&
      n.attrs.role !== "tabpanel" &&
      !n.ancestors().some((a) => a.attrs.role === "tabpanel") &&
      n.find("h1") &&
      selected.length &&
      selected.every(
        (i) =>
          f.blocks[i].element.nodeId >= n.nodeId &&
          f.blocks[i].element.nodeId <= n.stop,
      ) &&
      selected.some(
        (i) => f.blocks[i].tag === "p" && f.blocks[i].text.length > 100,
      )
    )
      return n;
    if (
      n.attrs["data-testid"] === "twitterArticleRichTextView" &&
      n
        .ancestors()
        .some((q) => q.attrs["data-testid"] === "twitterArticleReadView") &&
      !n.context.isHidden
    )
      return n;
    if (
      n.context.isHidden &&
      cls(n).includes("letter-body") &&
      n.find("h1") &&
      selected.length &&
      selected.every((i) => {
        const b = f.blocks[i];
        return b.tag !== "p" || b.element.ancestors().includes(n);
      }) &&
      selected.some((i) => f.blocks[i].tag === "p") &&
      !n.ancestors().some((a) => a.attrs.role === "tabpanel")
    )
      return n;
    if (n.context.isHidden || !/^(div|section)$/.test(n.tag)) continue;
    const c = cls(n);
    if (/\bfeedCommentBody-/.test(c)) {
      const intro = norm(text(n)).slice(0, 40);
      if (
        n.ancestors().some((a) => /\bfeedPermalinkUnit-/.test(cls(a))) ||
        (intro.length >= 24 && pageTitle.includes(intro))
      )
        return n;
    }
    if (
      c.includes("letter-body") &&
      (n.parent.children.some(
        (q) => q.tag && q.classes().includes("email-meta"),
      ) ||
        (n.find("h1") && n.find("p") && !articles.length))
    )
      return n;
    if (
      (n.attrs.itemprop === "articleBody" ||
        /(?:^|\s)(?:[\w-]*article-content|markdown-preview-view|single_post__content|letter-body)(?:\s|$)/i.test(
          c,
        )) &&
      !n.ancestors().some((a) => /^(aside|nav|footer|template)$/.test(a.tag)) &&
      find(n, (a) => a.tag === "p")
    )
      candidates.push(n);
  }
  if (candidates.length === 1) {
    const n = candidates[0];
    // A teaser, caption or isolated section can have the same class as
    // an article. Require multiple paragraphs and the first selected prose.
    const lead = f.blocks[selected.find((i) => f.blocks[i].tag === "p")];
    if (
      (!lead ||
        (lead.element.nodeId >= n.nodeId && lead.element.nodeId <= n.stop)) &&
      n.findAll("p").length > 1 &&
      (!articles.length ||
        (articles.length === 1 && n.ancestors().includes(articles[0])))
    )
      return n;
  }
  const outer = articles[0];
  if (!outer || outer.context.isHidden) return;
  if (articles.length > 1) {
    // A short index introduces a collection of sibling entries.
    if (
      articles.length >= 3 &&
      selected.length <= 2 &&
      articles
        .slice(1)
        .every(
          (n) => n.parent === articles[1].parent && n.stop <= outer.stop,
        ) &&
      selected.length &&
      selected.every((i) => f.blocks[i].element.nodeId < articles[1].nodeId) &&
      selected.every((i) => f.blocks[i].element.nodeId >= outer.nodeId) &&
      !articles[1]
        .ancestors()
        .some((n) => /related|recommend|comment/i.test(cls(n)))
    )
      return outer;
    return;
  }
  // Code samples and definitions are weak prose candidates. Preserve the
  // enclosing tutorial when a heading and explanation accompany the example.
  if (
    outer.findAll("p").length <= 6 &&
    find(outer, (n) => n.tag === "pre" || n.tag === "dl") &&
    find(outer, (n) => /^h[2-6]$/.test(n.tag)) &&
    find(outer, (n) => n.tag === "p") &&
    !find(outer, (n) => n.tag === "aside" || n.attrs.role === "tabpanel")
  )
    return outer;
}

function selection(f, selected, notes, clip) {
  const articles = f.root.findAll("article");
  const whole = documentRoot(f, articles, selected);
  if (whole) {
    // A publishing wrapper can also contain navigation after the article.
    if (clip && selected.length && !whole.context.isHidden) {
      let links = 0, chrome = false;
      for (let i = selected.at(-1) + 1; i < f.blocks.length; i++) {
        const b = f.blocks[i];
        if (b.element.nodeId > whole.stop) break;
        if (b.element.nodeId < whole.nodeId) continue;
        if (b.linkWordCount && b.linkWordCount * 2 >= b.wordCount) links++;
        chrome ||= b.context.chromeClassFlags.size > 0;
      }
      if (links >= 3 && chrome) {
        const picked = selected.map(i => f.blocks[i]);
        return spanRange(whole, f.root.order, f.root, f.blocks, notes, picked, true);
      }
    }
    return { main: whole, bounds: new Set() };
  }
  const landmark = articles.length === 1 && !articles[0].auxiliary ? articles[0] : f.root.find("main");
  // A complete document needs a container. For article spans the
  // block models already provide its boundaries, so skip the root forest.
  if (!clip) {
    const region = best(
      f
        .roots()
        .filter(
          ({ node }) =>
            !node.context.isHidden ||
            !(
              node.attrs.role === "tabpanel" ||
              node.ancestors().some((a) => a.attrs.role === "tabpanel")
            ),
        ),
      forests.root,
    );
    return {
      main:
        (region?.p >= 0.5 && region.node) ||
        landmark ||
        f.root.find("body") ||
        f.root,
      bounds: new Set(),
    };
  }
  // Multiple main landmarks can split the masthead and the story.
  // Do not restrict the span to a date or heading in the first one.
  let main = landmark || f.root.find("body") || f.root;
  if (main.tag === "main" && f.root.findAll("main").length > 1) {
    const lead = selected.find(i => prose(f.blocks[i]) && f.blocks[i].wordCount >= 15);
    if (lead != null)
      main = f.blocks[lead].element.ancestors().find(n => n.tag === "main") || main;
  }
  const members = selected.filter((i) => {
    const n = f.blocks[i].element;
    return main.nodeId <= n.nodeId && n.nodeId <= main.stop;
  });
  const picked = (members.length ? members : selected).map((i) => f.blocks[i]);
  return spanRange(main, f.root.order, f.root, f.blocks, notes, picked, clip);
}
function contentBlock(b) {
  const c = b.context;
  return !b.bio && !c.isHidden && !c.inAside &&
    !c.chromeClassFlags.size && !c.extractionClassFlags.has("byline") &&
    !c.inNav && !c.inHeader && !c.inFooter && !c.inForm && !c.inButton &&
    b.linkWordCount * 4 < b.wordCount;
}

const prose = b => b.tag === "p" && contentBlock(b);

// Use local block predictions when the page model is unsure.
// Do not pool unrelated cards, menus, bylines or hidden content.
function pageScore(f, scores) {
  const page = forests.page(f.doc);
  if (page >= 0.5 || page < 0.25) return page;
  let parent, count = 0, sum = 0, words = 0;
  for (let i = 0; i < scores.length; i++) {
    const b = f.blocks[i];
    if (scores[i] < 0.5 || !prose(b)) {
      parent = null;
      continue;
    }
    if (parent !== b.element.parent) {
      parent = b.element.parent;
      count = sum = words = 0;
    }
    sum += scores[i];
    count++;
    words += b.wordCount - b.linkWordCount;
    // Give a strong local prediction equal weight with a weak page vote.
    if (count >= 3 && words >= 80 && sum / count >= 0.75)
      return (page + sum / count) / 2;
  }
  return page;
}

// A position prior can fade partway through a chapter. Require sustained
// evidence on both sides of the cutoff, under the same immediate parent.
// Never pool a page's separate cards, replies or sidebar paragraphs.
function continueSection(blocks, selected, scores) {
  if (selected.length < 3) return selected;
  const sections = new Map();
  for (let i = selected[0]; i < blocks.length; i++) {
    const b = blocks[i];
    if (!prose(b)) continue;
    const parent = b.element.parent;
    let run = sections.get(parent);
    if (!run) {
      if (scores[i] < 0.5) continue;
      run = { first: i, style: cls(b.element), hits: 0, words: 0, gaps: 0, missing: 0 };
      sections.set(parent, run);
    }
    if (cls(b.element) !== run.style) continue;
    if (scores[i] >= 0.5) {
      run.hits++;
      run.words += b.wordCount;
    } else if (run.hits >= 3 && run.words >= 80) {
      run.gaps++;
      run.missing += b.wordCount;
      run.end = i;
    }
  }
  for (const [parent, run] of sections) {
    if (run.gaps < 3 || run.missing < 80) sections.delete(parent);
  }
  if (!sections.size) return selected;
  const result = [];
  let j = 0;
  for (let i = selected[0]; i < blocks.length; i++) {
    if (i === selected[j]) {
      result.push(selected[j++]);
      continue;
    }
    const b = blocks[i], p = b.element.parent;
    const run = sections.get(b.tag === "li" ? p.parent : p);
    if (!run || i <= run.first || i > run.end) continue;
    if (!contentBlock(b)) continue;
    if (b.tag === "p" ? cls(b.element) === run.style : /^(h[2-6]|pre|li|blockquote)$/.test(b.tag))
      result.push(i);
  }
  return result;
}

function restoreProse(f, selected, scores) {
  // Only expand an article span with corroborating evidence. A description
  // alone is not enough: it must appear as visible prose before the body.

  const first = selected[0];
  const previous = f.blocks[first - 1];
  if (
    previous?.tag === "p" &&
    previous.text.length >= 50 &&
    !previous.element.context.isHidden &&
    !previous.element
      .ancestors()
      .some((n) => /^(aside|nav|footer|a)$/.test(n.tag)) &&
    f.root
      .findAll("meta")
      .some(
        (n) =>
          /^(?:og:)?description$/i.test(n.attrs.name || n.attrs.property) &&
          norm(n.attrs.content || "") === norm(previous.text),
      )
  )
    selected.unshift(first - 1);
  // Bridge short gaps only between strong anchors in the same section.
  // Every intervening paragraph must independently clear the safety checks.
  for (let j = selected.length - 1; j > 0; j--) {
    const lo = selected[j - 1], hi = selected[j];
    if (hi - lo < 2 || hi - lo > 3 || Math.min(scores[lo], scores[hi]) < 0.85)
      continue;
    const left = f.blocks[lo], right = f.blocks[hi];
    const parent = left.element.parent;
    if (left.tag !== "p" || right.tag !== "p" || parent !== right.element.parent)
      continue;
    const gap = [];
    for (let k = lo + 1; k < hi; k++) {
      const mid = f.blocks[k];
      if (scores[k] < 0.35 || mid.text.length < 80 || !prose(mid)) break;
      const path = mid.element.ancestors();
      if (!path.includes(parent) || [mid.element, ...path].some(n =>
        n.tag === "a" || /related|recommend|promot|newsletter|advert/i.test(cls(n))))
        break;
      gap.push(k);
    }
    if (gap.length === hi - lo - 1) selected.splice(j, 0, ...gap);
  }
}

// The page and block classifiers sometimes disagree on link-heavy pages
// and single-block documents. Use one contiguous run of sibling prose as
// independent evidence. Weight the block votes by unlinked text, so menu
// labels and isolated high-confidence fragments cannot carry a section.
function recoverProse(f, scores, page) {
  const blocks = f.blocks;
  const heading = f.root.find("h1");
  const article = f.meta.ogType === "article" || f.meta.jsonldArticles.length;
  let best, parent, start, sum, local, longest, weight = 0, words = 0;
  for (let i = 0; i < blocks.length; i++) {
    const b = blocks[i];
    // Preformatted essays are common in old HTML, but so are raw
    // numeric dumps and programs. Require sentence evidence in a pre.
    if (!contentBlock(b) || !/^(p|div|#inline|blockquote|pre|table)$/.test(b.tag) ||
        (b.tag === "pre" && !/\p{L}(?:[.!?](?:\s|$)|[。！？])/u.test(b.text)) ||
        (b.tag === "table" && !b.element.find("p") && !b.element.find("br") && !/[.!?。！？]/.test(b.text))) {
      words = 0;
      continue;
    }
    if (!words || b.element.parent !== parent) {
      parent = b.element.parent;
      start = i;
      local = sum = words = longest = 0;
    }
    const n = b.wordCount - b.linkWordCount;
    longest = Math.max(longest, n);
    words += n;
    sum += scores[i] * n;
    local += forests.passage(f.body[i].x) * n;
    // Many short product names can also add up to a long run.
    if (longest < 15 || sum <= weight) continue;
    const vote = sum / words;
    const sentence = /[.!?。！？]/.test(b.text);
    // For brief stories, require a heading or article metadata plus
    // sentence evidence and agreement between the two predictions.
    const anchored = (article || heading && heading.nodeId < b.element.nodeId) && sentence;
    const corroborated = vote >= 0.5 && local >= words * 0.5;
    // A heading alone does not distinguish a list of cards from a story.
    // Require one main heading for short copy when multiple posts compete.
    const brief = anchored && corroborated && !f.meta.ogType?.startsWith("product") &&
      (f.doc[6] <= 1 || f.doc[4] === 1 && !!f.meta.ogTitle);
    if (!brief && words < (start === i ? 60 : 40)) continue;
    let confidence = page;
    if (page < 0.5) {
      const sustained = start !== i || words >= 80 && sentence;
      confidence = brief || sustained && corroborated || blocks.length === 1 && words >= 160
        ? vote : (page + vote) / 2;
    }
    if (vote < 0.25 || confidence < 0.5) continue;
    best = { start, end: i, confidence, brief };
    weight = sum;
  }
  return best;
}

// Score substantial blocks first. Run the region model on the entire
// page only if it finds enough missing prose to change the selection.
// Preserve strong paragraphs and keep article replies separate.
function passageScores(f, raw) {
  const alt = [];
  let mass = 0, added = 0, lost = 0;
  for (let i = 0; i < raw.length; i++) {
    const b = f.blocks[i], w = b.wordCount - b.linkWordCount;
    if (raw[i] >= 0.5) {
      mass += b.wordCount;
    } else if (w >= 15 && !b.isHidden && !b.context.chromeClassFlags.has("comment") &&
        !b.context.chromeClassFlags.has("sidebar") && b.unique &&
        !/^h[1-6]$/.test(b.tag) && (alt[i] = forests.passage(f.body[i].x)) >= 0.5) {
      added += w;
    }
  }
  if (mass && !added) return { scores: raw, mass };
  if (mass && added <= mass / 4) {
    for (let i = 0; i < raw.length; i++) {
      const b = f.blocks[i], w = b.wordCount - b.linkWordCount;
      if (raw[i] >= 0.5 && w >= 15 && (alt[i] = forests.passage(f.body[i].x)) < 0.25) lost += w;
    }
    if (added + lost <= mass / 4) return { scores: raw, mass };
  }
  const scores = raw.map((p, i) => {
    const b = f.blocks[i];
    if (mass && (
      (p >= 0.85 && b.tag === "p") ||
      (!b.unique && b.wordCount >= 15) ||
      b.context.chromeClassFlags.has("comment") ||
      (b.wordCount < 15 && p < 0.25 && (i === raw.length - 1 || !i))
    )) return p;
    return (2 * (alt[i] ?? forests.passage(f.body[i].x)) + p) / 3;
  });
  return { scores, mass };
}

const enc = new TextEncoder();
export async function extract(html, options = {}) {
  if (typeof html !== "string")
    throw new ExtractError("invalidInput", "html must be a string");
  if (!html.trim()) throw new ExtractError("emptyInput", "html is empty");
  if (
    html.length * 3 > 10 * 1024 * 1024 &&
    enc.encode(html).length > 10 * 1024 * 1024
  )
    throw new ExtractError("inputTooLarge", "HTML exceeds 10 MB");
  if (!/<[a-zA-Z][^>]*>/u.test(html))
    throw new ExtractError("parseError", "HTML has no usable DOM elements");
  const { url = null } = options ?? {};
  const formats = outputFormats(options);
  if (url !== null && typeof url !== "string")
    throw TypeError("url must be a string or null");
  const start = performance.now(),
    f = features(html, formats.rich, url);
  const raw = f.body.map(b => forests.body(b.x));
  const page = pageScore(f, raw);
  let { scores, mass } = passageScores(f, raw);
  let selected = [];
  for (let i = 0; i < scores.length; i++)
    if (scores[i] >= 0.5) selected.push(i);
  if (!selected.length && mass) {
    scores = raw;
    for (let i = 0; i < raw.length; i++) if (raw[i] >= 0.5) selected.push(i);
  }
  const fallback = page < 0.5 || !selected.length
    ? recoverProse(f, raw, page) ?? (scores !== raw ? recoverProse(f, scores, page) : null)
    : null;
  // A storefront can have a strong prose region. Keep the text and
  // metadata available, but let the page model veto the article label.
  // The cutoff is the lower tail of held-out article scores (train_page.py).
  const region = fallback?.confidence ?? page;
  const hasRegion = region >= 0.5;
  const intent = hasRegion ? forests.intent(pageFeatures(f, raw)) : 1;
  const p = intent < 0.047 ? intent : region;
  const isArticle = p >= 0.5;
  const enabled = hasRegion || formats.rich;
  const title = enabled && best(f.title, forests.title),
    date = enabled && best(publicationDates(f, url), forests.date);
  const names = enabled
    ? f.author.map((c) => ({ ...c, p: forests.author(c.x) }))
    : [];
  const credit = names.filter((c) => c.p >= 0.5);
  const presence = names.reduce((v, c) => Math.max(v, c.p), 0);
  if (!enabled) selected = [];
  if (fallback && !selected.length) {
    for (let i = fallback.start; i <= fallback.end; i++) selected.push(i);
  }
  // A positive page decision can still yield no blocks when averaging
  // incompatible predictions. In that case trust the independent passage
  // vote for visible, low-link copy, leaving rich region ranking intact.
  if (hasRegion && !selected.length) {
    for (let i = 0; i < f.blocks.length; i++) {
      const b = f.blocks[i];
      if (!b.isHidden && !b.context.inNav && !b.context.inFooter &&
          !b.context.inButton && b.linkWordCount * 2 < b.wordCount &&
          forests.passage(f.body[i].x) >= 0.5) selected.push(i);
    }
  }
  // A short UI label can outrank a single unwrapped post. Require a
  // unique substantial low-link block inside an explicit article.
  if (hasRegion && selected.length <= 1 && (f.blocks[selected[0]]?.wordCount || 0) < 5) {
    const posts = f.blocks.filter((b, i) => b.context.inArticle &&
      /^(div|p)$/.test(b.tag) && contentBlock(b) && b.wordCount >= 80 && scores[i] >= 0.35);
    if (posts.length === 1) selected = [posts[0].blockId];
  }
  // A recovered run may cover just one part of a longer document.
  // Let the rich renderer keep ranking complete regions on these pages.
  const bounded = !fallback || (fallback.brief && (f.doc[6] <= 1 || selected.length === 1));
  const clip = !!mass && bounded && hasRegion && selected.length > 0 && forests.complete(f.doc) < 0.5;
  if (hasRegion && selected.length) {
    selected = continueSection(f.blocks, selected, scores);
    restoreProse(f, selected, scores);
    if (clip && selected.length > 1)
      selected = articleEdges(f.blocks, selected, scores);
  }
  if (selected.length) selected = articleContent(f, selected, title?.value);
  const result = {
    modelVersion,
    isArticle,
    isArticleConfidence: isArticle ? p : 1 - p,
    title: title?.value || null,
    titleConfidence: title?.p || 0,
    publishedAt: date?.p >= 0.5 ? date.value : null,
    publishedAtRaw: date?.p >= 0.5 ? date.raw : null,
    publishedAtConfidence: date?.p >= 0.5 ? date.p : 1 - (date?.p || 0),
    authors: credit.map((c) => c.value),
    authorConfidences: credit.map((c) => c.p),
    authorPresence: enabled ? presence : null,
    bylineConfidence: credit.length ? presence : 1 - presence,
    bodyBlockIds: selected,
    bodyText: selected.map((i) => bodyTextOf(f.blocks[i])).join("\n\n") || null,
    bodyConfidence:
      selected.reduce((a, i) => a + scores[i], 0) / (selected.length || 1),
  };
  if (formats.rich) {
    const overrides = refineMetadata(f, result, names, url);
    // Preserve the text fallback until metadata and rendering are complete.
    Object.assign(
      result,
      renderDocument(
        f.root,
        url,
        result,
        f.blocks,
        f.meta,
        f.schema,
        (_all, _root, _model, _blocks, notes) =>
          selection(f, selected, notes, clip),
        (model, plain) => plain || model.bodyText,
        formats,
      ),
    );
    Object.assign(result, overrides);
    if (formats.markdown && options.frontmatter)
      result.markdown = withFrontmatter(result, url, result.markdown);
    if (!formats.text) delete result.bodyText;
    result.parseTime = Math.round(performance.now() - start);
  }
  return result;
}
export async function extractMany(htmls, options) {
  if (!Array.isArray(htmls))
    throw new ExtractError("invalidInput", "Expected an array");
  const results = [];
  for (const html of htmls) {
    try {
      const { modelVersion: _, ...result } = await extract(html, options);
      results.push({ status: "ok", result });
    } catch (e) {
      results.push({
        status: "error",
        error: { code: e.code || "internalError", message: e.message },
      });
    }
  }
  return { modelVersion, results };
}
