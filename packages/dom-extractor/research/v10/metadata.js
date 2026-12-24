import { text, norm, cls, find } from "../../src/document-utils.js";
import { parseDateString } from "../../src/dates.js";

// Reconcile machine-readable labels and the document structure. Keep the
// model scores for matching candidates. A recovered field with no candidate
// has no learned confidence, so it gets the existing zero sentinel.
export function refineMetadata(f, result, names, url) {
  const { root, meta, schema } = f;
  const page = meta.pageTitle;
  const article = schema
    .flat(3)
    .find(
      (v) =>
        typeof v?.["@type"] === "string" && /Article|Posting/.test(v["@type"]),
    );
  const tags = root.findAll("meta");
  const explicit = new Set(
    tags
      .filter((n) =>
        /^(?:(?:og:)?article:)?author$/i.test(
          n.attrs.name || n.attrs.property,
        ),
      )
      .map((n) => norm(n.attrs.content || "")),
  );
  const [author] = explicit;
  const overrides = {};
  const name = article?.author?.name;
  const h1 = root.findAll("h1");
  const headings = new Set(h1.map((h) => norm(text(h))));
  const title = result.title;
  const og = meta.ogTitle;
  const articles = root.findAll("article");
  const post = articles.length === 1 && articles[0];
  let credit;
  // A publisher is not an implicit byline. Retain an organization when
  // credited in its own right, including in the heading or structured data.
  const keep = names.filter(({ value: v, p }) => {
    if (p < 0.5 || /^#\w+\.\w+|^(published|updated)\s+\w+\s+\d/i.test(v))
      return false;
    if (
      explicit.has(v) ||
      v === name ||
      f.blocks.some(
        (b) =>
          b.text.length < 140 && /\bby:?\s/i.test(b.text) && b.text.includes(v),
      )
    )
      return true;
    if (p >= 0.95) return true;
    const evidence = f.blocks.filter(
      (b) => b.text === v || b.text.startsWith(v + " "),
    );
    if (
      evidence.length &&
      evidence.every((b) =>
        b.element
          .ancestors()
          .concat(b.element)
          .some(
            (n) =>
              /(?:^|[\s_-])(?:footer|reply|comments?)(?:[\s_-]|$)/i.test(
                cls(n) + " " + (n.attrs.id || ""),
              ) || n.tag === "footer",
          ),
      )
    )
      return false;
    if (headings.has(v)) return false;
    // A partial label from an author biography is weak evidence.
    if (
      !evidence.length &&
      f.blocks.some(
        (b) =>
          b.text.endsWith(" " + v) &&
          b.element.ancestors().some((n) => /author-bio/.test(cls(n))),
      )
    )
      return false;
    if (v === title || v === page || v === meta.ogSiteName || v === og) {
      return false;
    }
    return true;
  });
  if (
    typeof name === "string" &&
    article.author["@type"] === "Person" &&
    keep.length === 1 &&
    /^\p{L}/u.test(name) &&
    name.endsWith(" " + keep[0].value)
  )
    credit = name;
  if (!keep.length) {
    credit = author?.match(
      /^(?:by )?([\p{L} .’'-]+?)\s+[-|]\s+https?:\/\//iu,
    )?.[1];
    const by = f.blocks
      .slice(0, 12)
      .find((b) =>
        /^[Bb]y [\p{Lu}][\p{L}’'.-]+ [\p{Lu}][\p{L}’'.-]+$/u.test(b.text),
      );
    if (by) credit = by.text.slice(3);
    if (!credit && result.publishedAtRaw) {
      const avatar = root
        .findAll("img")
        .find(
          (n) =>
            n.parent.tag === "a" &&
            n.attrs.alt &&
            norm(text(n.parent)) === n.attrs.alt &&
            +n.attrs.width <= 64 &&
            norm(text(n.parent.parent)).length < 120 &&
            norm(text(n.parent.parent)).includes(result.publishedAtRaw),
        );
      if (avatar) credit = avatar.attrs.alt;
    }
  }
  // When a document lacks headline metadata, a section heading or
  // formula may win over a clean page title. Keep corroborated branding
  // and long-form headlines containing a subtitle out of this fallback.
  if (
    page &&
    page !== title &&
    !og &&
    !article &&
    !meta.ogSiteName &&
    page.length <= 160 &&
    /\s/.test(page) &&
    !/^(?:home|untitled|index)\b|https?:|[{}]|^\S+-\S+ \S+-\S+$/i.test(page)
  ) {
    const split = page.match(/^(.+?)\s+\|\s+([^|]+)$/);
    if (split) {
      if (/^(?:updated|revised)\s+\d{4}$/i.test(split[2])) result.title = page;
      else if (
        /\s[-|]\s/.test(split[1]) &&
        (split[1].includes(title) || split[1].includes("|"))
      )
        result.title = split[1];
    } else if (
      !/\s[-·–—]\s|: /.test(page) &&
      !(
        title?.includes(": ") &&
        page.length < title.length &&
        result.titleConfidence > 0.9
      ) &&
      (!headings.has(title) ||
        !result.publishedAt ||
        page.startsWith(title + ",") ||
        result.titleConfidence < 0.5)
    ) {
      result.title = page;
    } else if (
      result.titleConfidence < 0.5 &&
      title &&
      (articles.length > 1 ||
        (page.startsWith(title + " - ") &&
          !h1.some((n) => norm(text(n)).toLowerCase() === title.toLowerCase())))
    ) {
      result.title = page;
    }
  }
  if (
    og &&
    ((page?.endsWith(": " + og) && title === page) ||
      (page === og && title?.startsWith(og + ": ")))
  )
    result.title = og;

  // Paired paragraphs under a headline sometimes credit multiple people
  // with job titles. Preserve the complete credit separately from the names.
  let contributors;
  if (!keep.length && !credit && result.publishedAtRaw && h1.length === 1) {
    const heading = h1[0];
    const siblings = heading.parent.children.filter((n) => n.tag);
    const group = siblings[siblings.indexOf(heading) + 1];
    if (group?.tag === "div" && group.children.length < 8) {
      const [day, by, extra] = group.children.filter((n) => n.tag);
      if (
        !extra &&
        day?.tag === "p" &&
        by?.tag === "p" &&
        norm(text(day)) === result.publishedAtRaw
      ) {
        const label = norm(text(by));
        const parts = label.split(/, and /);
        if (
          label.length < 200 &&
          parts.length >= 2 &&
          parts.every((s) =>
            /^\p{Lu}[\p{L}’'.-]+(?: \p{Lu}[\p{L}’'.-]+){1,3}, \p{Lu}/u.test(s),
          )
        ) {
          overrides.author = label;
          contributors = parts.map((s) => s.split(",")[0]);
        }
      }
    }
  }

  // A sidebar timestamp must not outrank a date attached to the headline.
  const raw = result.publishedAtRaw;
  if (
    post &&
    raw &&
    root
      .findAll("time")
      .some(
        (n) =>
          n.attrs.datetime === raw &&
          n.ancestors().some((a) => a.tag === "aside"),
      ) &&
    !tags.some((n) => n.attrs.content === raw) &&
    !article?.datePublished
  ) {
    const h = post.find("h1");
    const line =
      h &&
      find(
        post,
        (n) =>
          n.tag === "p" &&
          Math.abs(h.nodeId - n.nodeId) <= 3 &&
          /(?:meta|byline|date)/i.test(cls(n)) &&
          text(n).length < 64,
      );
    const date = line && parseDateString(norm(text(line)));
    if (date && !date.isAmbiguous) {
      result.publishedAt = date.iso;
      result.publishedAtRaw = date.rawMatch;
      result.publishedAtConfidence = 0;
    }
  }

  // A permalink credits the original speaker, never a quoted post or reply.
  credit =
    discussionMetadata(root, meta, result, url, {
      article,
      tags,
      page,
      og,
      keep,
      overrides,
    }) || credit;
  if (result.title !== title) result.titleConfidence = 0;
  if (credit?.trim() && credit.length < 120) {
    delete overrides.author;
    contributors = [norm(credit)];
  }
  if (contributors) {
    result.authors = contributors;
    result.authorConfidences = contributors.map(
      (value) => names.find((n) => n.value === value)?.p || 0,
    );
  } else {
    result.authors = keep.map((n) => n.value);
    result.authorConfidences = keep.map((n) => n.p);
  }
  if (contributors || keep.length !== names.filter((n) => n.p >= 0.5).length) {
    result.bylineConfidence = result.authorConfidences.reduce(
      (p, q) => Math.max(p, q),
      0,
    );
  }
  return overrides;
}

function discussionMetadata(root, meta, result, url, context) {
  const { article, tags, page, og, keep, overrides } = context;
  const title = result.title;
  let credit;
  const elements = new Map();
  let longform, tweet, hn, event, note, chat;
  for (const n of root.order) {
    const a = n.attrs;
    if (a.id === "hnmain") hn = n;
    if (a["data-testid"] === "twitter-article-title" && !n.context.isHidden)
      longform ||= n;
    if (a["data-testid"] === "tweet") tweet = true;
    if (a["data-message-author-role"]) chat = true;
    if (a["data-partnereventstore"]) event ||= a;
    if (/\bfeedCommentBody-/.test(cls(n))) note = true;
    if (
      a.class &&
      /fatitem|detailed-status|\bhP\b|timeline-comment-group|js-comment-body|\bgD\b|hnname|\blink\b/.test(
        a.class,
      )
    )
      for (const c of n.classes()) if (!elements.has(c)) elements.set(c, n);
  }
  const byClass = (c) => elements.get(c);
  const thread = byClass("fatitem");
  const link = byClass("link");
  const status = byClass("detailed-status");
  const subject = byClass("hP");
  const timeline = byClass("timeline-comment-group");
  if (event && !longform) {
    try {
      const entry = JSON.parse(event["data-partnereventstore"])[0];
      const headline = entry.announcement_body?.headline;
      if (
        headline &&
        typeof headline === "string" &&
        page?.includes(" - " + headline + " - ")
      ) {
        result.title = headline;
        const group = JSON.parse(event["data-groupvanityinfo"] || "[]")[0]
          ?.group_name;
        if (typeof group === "string" && page.startsWith(group + " - "))
          credit = group;
        if (url) overrides.site = new URL(url).hostname;
      }
    } catch {}
  }
  if (chat && /^https?:\/\/(?:www\.)?chatgpt\.com\//i.test(url))
    overrides.site = "ChatGPT";
  if (hn && (byClass("hnname") || (!thread && page)))
    overrides.site = norm(text(byClass("hnname"))) || page;
  if (
    article?.["@type"] === "DiscussionForumPosting" &&
    og &&
    page?.startsWith(og)
  )
    result.title = og.replace(/( · Issue #\d+) · [\w.-]+\/[\w.-]+$/, "$1");
  const profile = url?.match(
    /^https?:\/\/(?:www\.)?(?:x|twitter)\.com\/(\w+)\/(?:status|article)\/\d+/i,
  );
  if (thread && hn) {
    credit = text(find(thread, (n) => n.attrs.href?.startsWith("user?id=")));
    const age = find(thread, (n) => n.classes().includes("age"));
    const day = age?.attrs.title?.slice(0, 10);
    if (day && parseDateString(day)?.iso === day) {
      result.publishedAt = result.publishedAtRaw = day;
      result.publishedAtConfidence = 0;
    }
  } else if (link?.attrs["data-subreddit"] && link.attrs["data-author"]) {
    credit = link.attrs["data-author"];
    overrides.site = "r/" + link.attrs["data-subreddit"];
    result.title =
      norm(text(find(link, (n) => n.classes().includes("title")))) || title;
  } else if (subject?.attrs["data-legacy-thread-id"]) {
    credit = byClass("gD")?.attrs.name;
    overrides.site = page?.split(" - ").at(-1) || "Gmail";
    if (result.publishedAt) overrides.published = result.publishedAt;
    result.title = norm(text(subject)) || title;
  } else if (status) {
    credit = text(
      find(status, (n) => n.classes().includes("display-name__html")),
    );
    if (credit && meta.ogSiteName && og?.includes("(@"))
      result.title = "Post by " + credit + " on " + meta.ogSiteName;
  } else if (timeline && byClass("js-comment-body")) {
    if (page && / · (?:Issue|Pull Request) #\d+/.test(page)) {
      result.title = page;
      const project = url?.match(
        /^https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/(?:pull|issues)\//,
      );
      if (project && page.endsWith(" · " + project[1]))
        overrides.site = "GitHub - " + project[1];
    }
    credit = text(
      find(timeline, (n) => n.tag === "a" && n.classes().includes("author")),
    );
  } else if (
    longform ||
    (profile && (tweet || /^X (?:\(|$)/.test(meta.ogSiteName)))
  ) {
    const handle = tags.find((n) => n.attrs.itemprop === "additionalName")
      ?.attrs.content;
    if (handle && keep.length === 1)
      credit = keep[0].value + " (@" + handle.replace(/^@/, "") + ")";
    else if (profile) credit = "@" + profile[1];
    if (longform) result.title = norm(text(longform)) || title;
    else if (profile) result.title = "Post by @" + profile[1] + " on X";
    if (!meta.ogSiteName) overrides.site = "X";
  } else if (
    og &&
    page?.startsWith(og + ":") &&
    /\(@[\w.-]+\)$/.test(og) &&
    note
  ) {
    result.title = og;
    credit = og.replace(/\s*\(@[\w.-]+\)$/, "");
  }
  return credit;
}
