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
function entry(author, date, body, score = "", href = "", quote = true) {
  const label = [author, date, score].filter(Boolean).join(" · ");
  const title = [
    author && "**" + escape(author) + "**",
    date && href ? "[" + escape(date) + "](" + href + ")" : escape(date || ""),
    escape(score),
  ]
    .filter(Boolean)
    .join(" · ");
  const s = title + "\n\n" + body.md.trim();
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

// Some document types contain a sequence of independent messages. Preserve
// their order, drop repeated UI and quotes, and keep dates next to speakers.
export function discussionContent(all, base, render) {
  const one = (c) => all.find((n) => has(n, c));
  const many = (c) => all.filter((n) => has(n, c));
  const link = (n) => urlOf(n?.attrs.href, base);
  const date = (n) => n?.attrs.datetime?.match(/^\d{4}-\d{2}-\d{2}/)?.[0] || "";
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
        entry(get(n, "gD"), get(n, "g3"), pair(trim(r.plain), trim(r.md))),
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
              /media-gallery|status-card/.test(
                cls(n.parent) + " " + cls(n.parent.parent),
              ),
          )
          .map((n) => render(n)),
      ]);
      author ??= name;
      if (!replies.length && author === name) main.push(body);
      else
        replies.push(
          entry(name + " " + handle, date(time), body, "", link(time?.parent)),
        );
    }
    return discussion(join(main, "\n\n"), replies);
  }
  if (one("commentarea") && one("md")) {
    const [main, ...replies] = many("md").map((part) => {
      const box = part
        .ancestors()
        .find((n) => has(n, "thing") && has(n, "comment"));
      if (!box) return render(part);
      const time = find(box, (n) => n.tag === "time");
      return entry(
        get(box, "author"),
        date(time),
        render(part),
        get(box, "score"),
        link(by(box, "bylink")),
      );
    });
    return discussion(main, replies);
  }
  if (all.some((n) => n.attrs.id === "hnmain")) {
    const article = one("fatitem");
    const single = !one("titleline");
    const comments = many("commtext").map((part) => {
      const box = part.ancestors().find((n) => n.tag === "tr") || part.parent;
      const age = by(box, "age"),
        user = find(box, (n) => n.attrs.href?.startsWith("user?id="));
      return entry(
        who(user),
        age?.attrs.title?.slice(0, 10),
        render(part),
        get(box, "score"),
        age && link(find(age, (n) => n.tag === "a")),
        !single,
      );
    });
    if (article && comments.length) {
      const line = by(article, "titleline");
      if (!line) return join(comments);
      const href = link(find(line, (n) => n.tag === "a"));
      return discussion(
        pair(href, "[" + escape(href) + "](" + href + ")"),
        comments,
      );
    }
    if (!article && one("titleline")) {
      const rows = many("titleline").map((line) => {
        const tr = line.ancestors().find((n) => n.tag === "tr");
        if (!tr) return render(line);
        const sub = tr.parent.children[tr.parent.children.indexOf(tr) + 1];
        const meta = sub?.tag
          ? sub
          : tr.parent.children[tr.parent.children.indexOf(tr) + 2];
        const r = render(line);
        const rest =
          meta?.tag && by(meta, "subtext")
            ? render(by(meta, "subtext"))
            : pair();
        return pair(
          r.plain + " " + rest.plain,
          "1. " + r.md + "  \n   " + rest.md,
        );
      });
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
      posts = [];
    for (const tweet of tweets) {
      const field = (k) => find(tweet, (n) => n.attrs["data-testid"] === k);
      const body =
        field("tweetText") ||
        find(
          tweet,
          (n) =>
            n.attrs.dir === "auto" &&
            has(n, "font-normal") &&
            !who(n).startsWith("@"),
        );
      if (!body || seen.has(who(body))) continue;
      seen.add(who(body));
      const profile = field("User-Name");
      const name = profile
        ? Array.from(profile.iterElements())
            .filter((n) => n.tag === "a" && !find(n, (v) => v.tag === "time"))
            .map(who)
            .join(" ")
        : who(
            find(tweet, (n) => n.attrs.dir === "auto" && has(n, "font-bold")),
          );
      const time = find(tweet, (n) => n.tag === "time");
      const anchor = find(
        tweet,
        (n) =>
          n.tag === "a" &&
          /\/status\/\d+/.test(n.attrs.href) &&
          who(n) &&
          !who(n).includes("Views"),
      );
      const href = link(anchor);
      const handle = href.match(/\/([^/]+)\/status\//)?.[1];
      let when = date(time);
      if (!when && anchor) {
        const label = who(anchor).split("·").at(-1).trim();
        const year = all.find(
          (n) =>
            n.tag === "a" &&
            /\/status\//.test(n.attrs.href) &&
            /·.*20\d\d$/.test(who(n)),
        );
        const stamp = Date.parse(
          label +
            (/\d{4}/.test(label) || !year ? "" : ", " + who(year).slice(-4)) +
            " UTC",
        );
        if (Number.isFinite(stamp))
          when = new Date(stamp).toISOString().slice(0, 10);
      }
      const media = Array.from(tweet.iterElements()).filter(
        (n) => n.tag === "img" && /\/media\//.test(n.attrs.src),
      );
      const content = join([render(body), ...media.map((n) => render(n))]);
      const post = posts.length
        ? entry(
            name + (handle && !name.includes("@") ? " @" + handle : ""),
            when,
            content,
            "",
            href,
          )
        : content;
      if (tweet.ancestors().some((n) => n.tag === "article") && posts.length)
        posts[posts.length - 1] = join([posts.at(-1), post]);
      else posts.push(post);
    }
    if (posts.length) return discussion(posts[0], posts.slice(1));
  }
}
