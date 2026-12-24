import { urlOf, norm } from "./document-utils.js";

function words(body) {
  if (!body) return 0;
  if (
    typeof Intl.Segmenter === "function" &&
    /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}]/u.test(
      body,
    )
  ) {
    const tokenizer = new Intl.Segmenter("und", { granularity: "word" });
    let count = 0;
    for (const word of tokenizer.segment(body)) if (word.isWordLike) count++;
    return count;
  }
  return body.match(/\S+/g)?.length || 0;
}

const string = (v) => (typeof v === "string" ? v.trim() : "");
const valid = (v) => string(v) && !/[{}]/.test(v) && /[\p{L}\p{N}]/u.test(v);
const first = (...values) => string(values.find(valid));

// Reuse the article pipeline's parsed JSON-LD. Keep the original data available
// to callers even if it has no recognized article type.
export function documentMetadata(all, url, meta, schemaOrgData, model) {
  const metaTags = [],
    values = new Map(),
    icons = new Map();
  let htmlLang = "",
    baseHref = "";
  for (const { tag, attrs: a } of all) {
    if (tag === "html") htmlLang ||= a.lang;
    if (tag === "base") baseHref ||= a.href;
    if (tag === "link" && a.href && a.rel) {
      const rel = a.rel.trim().toLowerCase();
      if (!icons.has(rel)) icons.set(rel, a.href);
    }
    if (tag !== "meta" || !a.content) continue;
    metaTags.push({
      name: a.name || null,
      property: a.property || null,
      content: a.content,
    });
    for (const key of [a.name, a.property, a["http-equiv"]]) {
      if (key && !values.has(key.toLowerCase()))
        values.set(key.toLowerCase(), a.content.trim());
    }
  }
  const get = (k) => values.get(k);
  const records = schemaOrgData.filter((v) => v && typeof v === "object");
  const article = records.find((v) =>
    /Article|Posting|Report/.test(string(v["@type"])),
  );
  const website = records.find((v) => v["@type"] === "WebSite");
  const field = (k) =>
    string(article?.[k]) || string(records.find((v) => string(v[k]))?.[k]);
  let page;
  for (const link of [
    url,
    meta.ogUrl,
    get("twitter:url"),
    field("url"),
    article?.mainEntityOfPage?.url,
    meta.canonicalUrl,
    baseHref,
  ]) {
    if (!/^https?:\/\//i.test(string(link))) continue;
    try {
      page = new URL(link);
      break;
    } catch {}
  }
  const domain = page?.hostname.replace(/^www\./, "") || "";
  const base = urlOf(baseHref, page?.href) || page?.href;
  const resolve = (...sources) =>
    sources.map((x) => urlOf(x, base)).find(Boolean) || "";
  const favicon =
    resolve(
      get("og:image:favicon"),
      icons.get("icon"),
      icons.get("shortcut icon"),
      icons.get("apple-touch-icon"),
    ) || (page ? new URL("/favicon.ico", page).href : "");
  const img = article?.image ?? records.find((v) => v.image)?.image;
  const lead = Array.isArray(img) ? img[0] : img;
  const image = resolve(
    get("og:image"),
    get("og:image:url"),
    get("twitter:image"),
    get("twitter:image:src"),
    lead?.url,
    lead,
    get("sailthru.image.full"),
  );
  const description = norm(
    first(
      get("description"),
      get("og:description"),
      field("description"),
      get("twitter:description"),
      get("sailthru.description"),
    ),
  );
  const language = first(
    htmlLang,
    get("content-language"),
    get("og:locale"),
    field("inLanguage"),
  ).replaceAll("_", "-");
  const author = model.authors.join(", ");
  const suffix = meta.pageTitle?.match(/\s(?:\||-|–|—|·)\s([^|]{1,65})$/)?.[1];
  // The first title segment can be the brand. A generic section label
  // is not publisher evidence. Prefer a known host over a guessed suffix.
  const prefix =
    suffix && meta.pageTitle.split(/\s+[|–—·-]\s+/)[0].toLowerCase();
  const inferred =
    suffix && !/^(?:updated|revised)\s+\d{4}$/i.test(suffix)
      ? domain &&
        (domain.split(".").includes(prefix) ||
          /^(?:reference|documentation|docs|help|support|archive|index|overview|home|search|results)$/i.test(
            suffix,
          ))
        ? domain
        : suffix
      : "";
  const site = first(
    meta.ogSiteName === "Medium" ? article?.publisher?.name : "",
    meta.ogSiteName,
    website?.name,
    article?.publisher?.name,
    get("application-name"),
    inferred,
    model.authors.length === 1 ? author : "",
    domain,
  );
  const published = first(
    field("datePublished"),
    get("publishdate"),
    get("article:published_time"),
    model.publishedAtRaw,
    model.publishedAt,
  );
  return {
    base,
    fields: {
      description,
      domain,
      favicon,
      language,
      published,
      author,
      site,
      schemaOrgData,
      metaTags,
      image,
    },
  };
}

export function countWords(body) {
  // Quoted public property must survive internal feature-name mangling.
  // prettier-ignore
  return { "wordCount": words(body) };
}
