import {
  cls,
  find,
  text,
  norm,
  pair,
  join,
  block,
  cleaned,
  escape,
  urlOf,
} from "./document-utils.js";

const has = (n, c) => n.classes().includes(c);
const by = (n, c) => find(n, (v) => has(v, c));
const get = (n, c) => norm(text(by(n, c)));
const who = (n) => norm(text(n));

// Only compact exact X profile links. Skip
// posts containing code so link-like examples remain literal.
function readableHandles(markdown) {
  if (!markdown.includes("[@") || markdown.includes("\x60")) return markdown;
  return markdown.replace(
    /(?<![!\\])\[@((?:[a-z0-9]|\\_){1,15})\]\(https?:\/\/(?:www\.)?(?:x|twitter)\.com\/(\w{1,15})\/?\)/gi,
    (link, handle, user) =>
      handle.replaceAll("\\_", "_").toLowerCase() === user.toLowerCase()
        ? "@" + handle
        : link,
  );
}

function entry(
  author,
  date,
  body,
  score = "",
  href = "",
  quote = true,
  preserveBreaks = false,
) {
  const label = [author, date, score].filter(Boolean).join(" · ");
  const title = [
    author && "**" + escape(author) + "**",
    date && href ? "[" + escape(date) + "](" + href + ")" : escape(date || ""),
    escape(score),
  ]
    .filter(Boolean)
    .join(" · ");
  const s =
    title +
    "\n\n" +
    (preserveBreaks
      ? cleaned(body).md.replace(/  \n\n/g, "  \n  \n")
      : cleaned(body).md.replace(/  \n/g, "\n")
    ).replace(/^(\d+)\. /gm, "$1\\. ");
  return pair(
    block(label + "\n" + body.plain.trim()),
    block(quote ? s.replace(/^/gm, "> ") : s),
  );
}
const discussion = (lead, comments) =>
  comments.length
    ? join([
        lead,
        pair(block("Comments"), block("---\n\n## Comments")),
        ...comments,
      ])
    : lead;

function nest(comments) {
  const result = [];
  for (const { body, level } of comments) {
    const parent = result.at(-1);
    if (!level || !parent) {
      result.push(body);
      continue;
    }
    const prefix = "> ".repeat(Math.min(16, level));
    parent.plain += body.plain;
    parent.md =
      parent.md.trimEnd() +
      "\n" +
      prefix +
      "\n" +
      body.md.trim().replace(/^/gm, prefix) +
      "\n\n";
  }
  return result;
}

// Some document types contain a sequence of independent messages. Preserve
// their order, drop repeated UI and quotes, and keep dates next to speakers.
export function discussionContent(all, base, render) {
  const one = (c) => all.find((n) => has(n, c));
  const many = (c) => all.filter((n) => has(n, c));
  const link = (n) => urlOf(n?.attrs.href, base);
  const date = (n) => n?.attrs.datetime?.match(/^\d{4}-\d{2}-\d{2}/)?.[0] || "";
  const turns = all.filter((n) =>
    /^(user|assistant)$/.test(n.attrs["data-message-author-role"]),
  );
  if (turns.length) {
    const parts = [];
    let last = "";
    for (const turn of turns) {
      const role = turn.attrs["data-message-author-role"];
      if (role !== last) {
        if (last) parts.push(pair("", block("---")));
        const speaker = role === "user" ? "You said" : "ChatGPT said";
        parts.push(pair(block(speaker), block("**" + speaker + "**")));
      }
      parts.push(render(turn));
      last = role;
    }
    return join(parts);
  }
  const issue = all.find((n) => n.attrs["data-testid"] === "issue-body");
  if (issue) {
    const viewer = find(issue, (n) => n.attrs.id === "issue-body-viewer");
    if (viewer) {
      const login = find(
        issue,
        (n) => n.tag === "a" && cls(n).includes("authorLoginLink"),
      );
      const badge = find(
        issue,
        (n) =>
          n.tag === "span" &&
          /^(?:Contributor|Member|Owner|Collaborator)$/.test(text(n).trim()),
      );
      const heading = find(issue, (n) => n.tag === "h2");
      return join([
        heading
          ? pair(block(who(heading)), block("## " + escape(who(heading))))
          : pair(),
        login ? render(login) : pair(),
        badge ? pair(block(who(badge)), block(escape(who(badge)))) : pair(),
        render(viewer),
      ]);
    }
  }
  if (one("js-comment-body") && one("timeline-comment-group")) {
    const [main, ...others] = many("js-comment-body");
    return discussion(
      render(main),
      others.map((body) => {
        const parent =
          body.ancestors().find((v) => has(v, "timeline-comment-group")) ||
          body.parent;
        return entry(
          get(parent, "author"),
          date(find(parent, (v) => v.tag === "relative-time")),
          render(body),
        );
      }),
    );
  }
  if (one("adn") && one("a3s")) {
    const mail = many("adn").flatMap((n) => {
      const body = by(n, "a3s");
      if (!body) return [];
      const r = cleaned(render(body));
      const trim = (s) =>
        s
          .split(/\n\s*(?:(?:&gt;|>)\s*)?On [^\n]{1,220}wrote:|\n\s*--\s*\n/)[0]
          .trim();
      return [
        entry(
          get(n, "gD"),
          get(n, "g3"),
          pair(trim(r.plain), trim(r.md)),
          "",
          "",
          true,
          by(body, "im")?.tag === "span",
        ),
      ];
    });
    if (mail.length) return join(mail);
  }
  if (one("status__content__text") && one("display-name")) {
    const replies = [],
      main = [];
    let author;
    for (const part of many("status__content__text")) {
      const box =
        part
          .ancestors()
          .find(
            (n) => has(n, "status__wrapper") || has(n, "detailed-status"),
          ) || part.parent;
      const handle = get(box, "display-name__account"),
        name = get(box, "display-name__html");
      const time = find(box, (n) => n.tag === "time");
      const body = join([
        render(part),
        ...Array.from(box.iterElements())
          .filter(
            (n) =>
              n.tag === "img" &&
              /media-gallery/.test(cls(n.parent) + " " + cls(n.parent.parent)),
          )
          .map((n) => render(n)),
      ]);
      const card = by(box, "status-card");
      if (card) {
        const title = get(card, "status-card__title"),
          description = get(card, "status-card__description");
        const href = link(card),
          picture = find(card, (n) => n.tag === "img");
        const caption = escape(title);
        const linkTo = (value) =>
          href ? "[" + value + "](" + href + ")" : value;
        if (picture) {
          const image = render(picture).md.trim();
          if (image)
            body.md += block(
              linkTo(image.replace(/^!\[\]/, () => "![" + caption + "]")),
            );
        }
        if (title) body.md += block(linkTo(caption));
        if (description) body.md += block(escape(description));
        body.plain += block([title, description].filter(Boolean).join("\n"));
      }
      author ??= name;
      if (!replies.length && author === name) main.push(body);
      else
        replies.push({
          level:
            by(box, "status--in-thread") && !by(box, "status--first-in-thread")
              ? 1
              : 0,
          body: entry(
            name + " " + handle,
            date(time),
            body,
            "",
            link(time?.parent),
          ),
        });
    }
    const lead = join(main, "\n\n");
    lead.md = main.map((p) => p.md.trim()).join("\n\n---\n\n");
    return discussion(lead, nest(replies));
  }
  if (one("commentarea") && one("md")) {
    const [main, ...replies] = many("md").map((part) => {
      const box = part
        .ancestors()
        .find((n) => has(n, "thing") && has(n, "comment"));
      if (!box) return { body: render(part), level: 0 };
      const time = find(box, (n) => n.tag === "time");
      return {
        level: box.ancestors().filter((v) => has(v, "comment")).length,
        body: entry(
          get(box, "author"),
          date(time),
          render(part),
          get(box, "score"),
          urlOf(box.attrs["data-permalink"], base)?.replace(
            "https://old.reddit.com/",
            "https://reddit.com/",
          ) || link(by(box, "bylink")),
        ),
      };
    });
    return discussion(main.body, nest(replies));
  }
  if (all.some((n) => n.attrs.id === "hnmain")) {
    const article = one("fatitem");
    const single = !one("titleline");
    const comments = many("commtext").map((part) => {
      const box = part.ancestors().find((n) => n.tag === "tr") || part.parent;
      const age = by(box, "age"),
        user = find(box, (n) => n.attrs.href?.startsWith("user?id="));
      const ind = by(box, "ind");
      const width = ind && find(ind, (q) => q.tag === "img")?.attrs.width;
      return {
        level: Math.max(0, Math.floor(+width / 40) || 0),
        body: entry(
          who(user),
          age?.attrs.title?.slice(0, 10),
          render(part),
          get(box, "score"),
          !single && age && link(find(age, (n) => n.tag === "a")),
          !single,
        ),
      };
    });
    if (article && comments.length) {
      const line = by(article, "titleline");
      if (!line) return join(comments.map((v) => v.body));
      const href = link(find(line, (n) => n.tag === "a"));
      return discussion(
        pair(href, "[" + escape(href) + "](" + href + ")"),
        nest(comments),
      );
    }
    if (!article && one("titleline")) {
      const rows = many("titleline").map((line, i) => {
        const tr = line.ancestors().find((n) => n.tag === "tr");
        if (!tr) return render(line);
        const sub = tr.parent.children[tr.parent.children.indexOf(tr) + 1];
        const meta = sub?.tag
          ? sub
          : tr.parent.children[tr.parent.children.indexOf(tr) + 2];
        const anchor = find(line, (n) => n.tag === "a");
        if (!anchor || !meta?.tag) return render(line);
        const site = get(line, "sitestr"),
          user = find(meta, (n) => n.attrs.href?.startsWith("user?id="));
        const comments = find(
          meta,
          (n) => n.tag === "a" && /comments|discuss/i.test(who(n)),
        );
        const info = [
          get(meta, "score"),
          user && "by " + escape(who(user)),
          comments && render(comments).md.replace(/\s+/g, " "),
        ]
          .filter(Boolean)
          .join(" · ");
        const title = render(anchor);
        return pair(
          [
            title.plain,
            site,
            get(meta, "score"),
            who(user),
            who(comments),
          ].join(" "),
          i +
            1 +
            ". " +
            title.md +
            (site ? " (" + escape(site) + ")" : "") +
            (info ? "  \n\t" + info : ""),
        );
      });
      if (one("morelink")) rows.push(pair(), render(one("morelink")));
      return join(rows, "\n");
    }
  }
  const tweets = all.filter((n) => n.tag === "article");
  if (
    tweets.length > 1 &&
    (/(?:^|\/\/)(?:www\.)?(x|twitter)\.com\//.test(base) ||
      all.some((n) => n.attrs["data-testid"] === "tweetText"))
  ) {
    const seen = new Set(),
      posts = [],
      linked = [];
    const skipQuotes = new Set(["article"]);
    const year = all.find(
      (n) =>
        n.tag === "a" &&
        /\/status\//.test(n.attrs.href) &&
        /·.*20\d\d$/.test(who(n)),
    );
    for (const tweet of tweets) {
      // A quoted post is a separate article. Its profile, media and time
      // belong to that post even when it precedes the outer timestamp.
      const own = [];
      for (const child of tweet.children)
        if (child.tag)
          for (const node of child.iterElements(skipQuotes)) own.push(node);
      const field = (k) => own.find((n) => n.attrs["data-testid"] === k);
      const body =
        field("tweetText") ||
        own.find(
          (n) =>
            n.attrs.dir === "auto" &&
            has(n, "font-normal") &&
            !who(n).startsWith("@"),
        );
      if (!body) continue;
      const profile = field("User-Name");
      const name = profile
        ? Array.from(profile.iterElements())
            .filter((n) => n.tag === "a" && !find(n, (v) => v.tag === "time"))
            .map(who)
            .join(" ")
        : who(own.find((n) => n.attrs.dir === "auto" && has(n, "font-bold")));
      const time = own.find((n) => n.tag === "time");
      const permalink = (n) =>
        n.tag === "a" && /\/status\/\d+(?:[/?#]|$)/.test(n.attrs.href);
      const anchor =
        time?.ancestors().find((n) => permalink(n) && own.includes(n)) ||
        own.find(
          (n) =>
            permalink(n) &&
            who(n) &&
            !who(n).includes("Views") &&
            !n.ancestors().includes(body),
        );
      const href = link(anchor);
      const handle = href.match(/\/([^/]+)\/status\//)?.[1];
      const id = href.match(/\/status\/(\d+)/)?.[1];
      const key = id || JSON.stringify([name, time?.attrs.datetime, who(body)]);
      if (seen.has(key)) continue;
      seen.add(key);
      let when = date(time);
      if (!when && anchor) {
        const label = who(anchor).split("·").at(-1).trim();
        const stamp = Date.parse(
          label +
            (/\d{4}/.test(label) || !year ? "" : ", " + who(year).slice(-4)) +
            " UTC",
        );
        if (Number.isFinite(stamp))
          when = new Date(stamp).toISOString().slice(0, 10);
      }
      const media = own.filter(
        (n) => n.tag === "img" && /\/media\//.test(n.attrs.src),
      );
      const content = join([render(body), ...media.map((n) => render(n))]);
      const author =
        handle && !name.includes("@")
          ? [name, "@" + handle].filter(Boolean).join(" ")
          : name;
      const ancestors = tweet.ancestors();
      const parent = ancestors.findIndex((n) => n.tag === "article");
      const quoted = parent >= 0;
      const card =
        quoted &&
        ancestors.slice(0, parent).some((n) => n.attrs.role === "link");
      // Keep full navigation targets in HTML. A clickable quote card
      // already represents the cited post. Render its date as plain text.
      const compact = readableHandles(content.md);
      const append = (list, value, target) => {
        const post = list.length
          ? entry(author, when, value, "", target)
          : value;
        if (quoted && list.length)
          list[list.length - 1] = join([list.at(-1), post]);
        else list.push(post);
      };
      append(linked, content, href);
      append(posts, pair(content.plain, compact), card ? "" : href);
    }
    if (posts.length) {
      const result = discussion(posts[0], posts.slice(1));
      result.linked = discussion(linked[0], linked.slice(1)).md;
      return result;
    }
  }
}
