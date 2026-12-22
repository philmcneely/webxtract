import {
  cls,
  kids,
  find,
  text,
  norm,
  escape,
  pair,
  block,
} from "./document-utils.js";

// Evaluate descendants only when the document renderer visits them. Never
// mutate nodes shared with the classifier or prune a whole React stream.
const interactive =
  /(?:^|[\s_-])(?:carousel|slider|swiper|testimonials?|tabs?)(?:[\s_-]|$)/i;
const isPanel = (n) =>
  n.attrs.role === "tabpanel" ||
  n.attrs["aria-roledescription"] === "slide" ||
  interactive.test(cls(n));
export function control(n) {
  const a = n.attrs,
    role = a.role;
  if (/^(?:tablist|tab|menubar|menu|menuitem|scrollbar)$/.test(role))
    return true;
  if (
    role === "tabpanel" &&
    (a["aria-hidden"] === "true" ||
      a.hidden != null ||
      a["data-state"] === "inactive" ||
      a.inert != null)
  )
    return true;
  if (
    n.tag === "aside" &&
    /^(?:you may (?:also )?like|what to read next|recommended (?:articles|stories)|read (?:more|next)|related (?:stories|articles))\b/i.test(
      norm(text(n.children.find((v) => typeof v !== "string" || v.trim()))),
    ) &&
    find(n, (v) => v.tag === "a")
  )
    return true;
  if (/^(?:div|span|p|ol|ul|section|li|a)$/.test(n.tag)) {
    const hidden = a["aria-hidden"] === "true";
    if (
      hidden &&
      !/^(?:S:|react-)/.test(a.id) &&
      (a["aria-roledescription"] === "slide" ||
        /(?:^|[\s_-])(?:slide|panel|pagination|measure|counter|dots)(?:[\s_-]|$)/i.test(
          cls(n),
        ) ||
        kids(n.parent).some((v) => v.attrs.role === "tablist"))
    )
      return true;
    if (
      /(?:carousel|slider|swiper|slide)[-_ ]*(?:navigation|controls?|dots|pagination|counter|indicators?)\b/i.test(
        cls(n),
      )
    )
      return true;
    if (
      /(?:^|[\s_-])(?:pagination|counter|dots|controls|indicators)(?:[\s_-]|$)/i.test(
        cls(n),
      ) &&
      n.ancestors().some(isPanel)
    )
      return true;
    if (
      (hidden || /count|position/i.test(cls(n))) &&
      /^\d{1,4}\s*(?:\/|of)\s*\d{1,4}$/i.test(norm(text(n))) &&
      n.ancestors().some(isPanel)
    )
      return true;
  }
  return false;
}

const logo = /(?:^|[\s_-])(?:logo|wordmark|brandmark)(?:[\s_-]|$)/i;
export function decorative(n) {
  const a = n.attrs;
  if (!(
    logo.test(a.alt) ||
    logo.test(cls(n)) ||
    logo.test(cls(n.parent)) ||
    a.role === "presentation" ||
    a["aria-hidden"] === "true"
  ))
    return false;
  for (const q of n.ancestors().slice(0, 7)) {
    if (
      q.tag === "figure" &&
      kids(q).some((x) => x.tag === "figcaption") &&
      !find(q, (v) => v.tag === "blockquote")
    )
      return false;
    if (isPanel(q) || q.attrs.role === "tablist") return true;
    if (q.tag === "article" || q.tag === "main") break;
    if (
      kids(q).some((x) => x.tag === "blockquote") &&
      kids(q).some((x) => x.tag === "figcaption")
    )
      return true;
  }
  return false;
}

// A quoted customer may be named only by the active tab or the logo alt.
export function attribution(n, render) {
  if (!kids(n.parent).some((q) => q.tag === "blockquote")) return;
  const panel = n.ancestors().slice(0, 6).find(isPanel);
  const icon = find(n.parent, (q) => q.tag === "img" && logo.test(q.attrs.alt));
  const company = icon?.attrs.alt
    ?.replace(/(?:^logo (?:of |for )?|\s+logo$)/i, "")
    .trim();
  const label = panel?.attrs["aria-label"];
  const name =
    company || (label && !/^\d|slide|testimonial/i.test(label) ? label : "");
  if (
    !name ||
    name.length > 90 ||
    norm(text(n)).toLowerCase().includes(name.toLowerCase())
  )
    return;
  const value = render(n);
  if (!value.plain.trim()) return;
  return pair(
    block(value.plain.trim() + ", " + name),
    block(value.md.trim() + ", " + escape(name)),
  );
}

export function inlineGap(parent, prev, next) {
  if (prev?.tag !== "span" || next.tag !== "span") return "";
  if (
    !/^(?:th|td|figcaption)$/.test(parent.tag) &&
    !/^(?:cell|columnheader|rowheader)$/.test(parent.attrs.role)
  )
    return "";
  if (
    /(?:^|[_\s-])(?:category|title|label)\b/i.test(cls(prev)) &&
    /(?:^|[_\s-])(?:subtitle|benchmark|name|description)\b/i.test(cls(next))
  )
    return " — ";
  if (
    /(?:^|[_\s-])(?:qualifier|detail|note|unit|subtitle)\b/i.test(cls(next)) ||
    (/%\s*$/.test(text(prev)) && /^\p{L}/u.test(text(next)))
  )
    return " ";
  return "";
}

export function chart(n) {
  const labels = [],
    axes = [],
    ticks = [],
    points = [];
  let description = "";
  for (const child of n.iterElements()) {
    if (child.tag === "desc") description = norm(text(child));
    if (child.tag !== "text") continue;
    const label = norm(text(child));
    if (!label) continue;
    labels.push(label);
    if (/axis[-_]?label/i.test(cls(child))) axes.push(label);
    else if (/tick/i.test(cls(child)) || /^[-+−]?\d[\d.,]*%?$/.test(label))
      ticks.push(label);
    else points.push(label);
  }
  const fig = n
    .ancestors()
    .slice(0, 5)
    .find((v) => v.tag === "figure");
  const title =
    n.attrs["aria-label"] || norm(text(find(n, (v) => v.tag === "title")));
  const named =
    title &&
    !(fig && text(find(fig, (v) => v.tag === "figcaption")).includes(title));
  if (
    axes.length ||
    (ticks.length >= 3 && (title || description || /chart|plot/i.test(cls(n))))
  ) {
    const lines = [named ? title : "", description];
    if (axes.length) lines.push("Axes: " + axes.join(" / "));
    if (points.length)
      lines.push((axes.length ? "Labels: " : "") + points.join(", "));
    const legend =
      fig &&
      find(
        fig,
        (q) =>
          q.tag === "ul" &&
          (q.attrs["aria-label"] === "Series" || /legend/i.test(cls(q))),
      );
    if (legend)
      lines.push(
        "Series: " +
          kids(legend)
            .map((q) => norm(text(q)))
            .filter(Boolean)
            .join(", "),
      );
    const summary = lines.filter(Boolean).join("\n");
    if (summary)
      return pair(
        block(summary),
        block(escape(summary).replace(/\n/g, "  \n")),
      );
  }
  const s = description || labels.join(" ") || (named ? title : "");
  return pair(s, escape(s));
}

// A small symbol in a list often describes the purpose of a UI affordance
// in its <desc>. Keep named graphics and labeled artwork elsewhere.
export function listIcon(n) {
  const a = n.attrs;
  return (
    !a.role &&
    !a["aria-label"] &&
    (n.parent.tag === "li" ||
      n.parent.attrs.role === "listitem" ||
      /(?:^|[ _-])item(?:$|[ _-])/.test(cls(n.parent))) &&
    Number.parseFloat(a.width) <= 32 &&
    Number.parseFloat(a.height) <= 32 &&
    !find(n, (q) => q.tag === "text") &&
    !!find(n, (q) => q.tag === "desc") &&
    kids(n.parent).some((q) => q !== n)
  );
}
