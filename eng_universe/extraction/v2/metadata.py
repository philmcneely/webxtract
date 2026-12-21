"""Structured page metadata extraction (titles, OpenGraph, meta tags, and JSON-LD).

Scans both ``<head>`` and ``<body>`` with zero byte-truncation limits.
"""

from __future__ import annotations

import html as html_lib
import json
import re
from dataclasses import dataclass, field
from typing import Any, Literal

from eng_universe.extraction.v2.html_tree import Node

EntityType = Literal["Person", "Organization", "Unknown"]

_WHITESPACE_RE = re.compile(r"\s+")
_URL_PREFIX_RE = re.compile(r"^(?:https?://|//|/)", re.IGNORECASE)
_HTML_COMMENT_WRAP_RE = re.compile(r"^\s*<!--\s*(.*?)\s*-->\s*$", re.DOTALL)
_CDATA_WRAP_RE = re.compile(r"^\s*<!\[CDATA\[\s*(.*?)\s*\]\]>\s*$", re.DOTALL)
_TRAILING_COMMA_RE = re.compile(r",\s*([}\]])")
_CONTROL_CHAR_RE = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f]")

_ARTICLE_TYPES: frozenset[str] = frozenset(
    {
        "Article",
        "BlogPosting",
        "NewsArticle",
        "TechArticle",
        "SocialMediaPosting",
        "ScholarlyArticle",
        "Report",
        "OpinionNewsArticle",
        "AnalysisNewsArticle",
        "LiveBlogPosting",
        "DiscussionForumPosting",
        "Posting",
    }
)
_WEBPAGE_TYPES: frozenset[str] = frozenset(
    {"WebPage", "ItemPage", "CollectionPage"}
)
_ORG_TYPES: frozenset[str] = frozenset(
    {
        "Organization",
        "NewsMediaOrganization",
        "Corporation",
        "EducationalOrganization",
        "GovernmentOrganization",
        "LocalBusiness",
        "Brand",
        "NGO",
        "PerformingGroup",
        "Project",
    }
)

_META_AUTHOR_KEYS: frozenset[str] = frozenset(
    {
        "author",
        "authors",
        "article:author",
        "dc.creator",
        "dcterms.creator",
        "parsely-author",
        "sailthru.author",
        "citation_author",
        "creator",
    }
)
_TWITTER_LABEL_RE = re.compile(r"^twitter:label(\d+)$", re.IGNORECASE)
_TWITTER_DATA_RE = re.compile(r"^twitter:data(\d+)$", re.IGNORECASE)
_TWITTER_AUTHOR_LABEL_RE = re.compile(
    r"^(?:written\s+by|authors?|by)\s*:?$", re.IGNORECASE
)

_META_PUBLISHED_DATE_KEYS: frozenset[str] = frozenset(
    {
        "article:published_time",
        "article:published",
        "og:published_time",
        "datepublished",
        "publishdate",
        "publish_date",
        "pubdate",
        "dc.date",
        "dc.date.issued",
        "dcterms.created",
        "dcterms.issued",
        "datecreated",
        "published_at",
        "parsely-pub-date",
        "sailthru.date",
        "citation_publication_date",
        "citation_online_date",
    }
)
_META_MODIFIED_DATE_KEYS: frozenset[str] = frozenset(
    {
        "article:modified_time",
        "article:modified",
        "datemodified",
        "og:updated_time",
        "og:modified_time",
        "last-modified",
        "dcterms.modified",
        "revised",
    }
)

# Title site-name stripping patterns.
_STRONG_SEP_RE = re.compile(r"\s+(?:\||::|»|·|•)\s+")
_DASH_SEP_RE = re.compile(r"\s+(?:—|–|-)\s+")
_ANY_SEP_RE = re.compile(r"\s+(?:\||::|»|·|•|—|–|-)\s+")
_SITE_INDICATOR_RE = re.compile(
    r"\b(?:blog|engineering|developers?|tech(?:nical|nology)?|talks?|labs?|news|"
    r"journal|insights|docs|documentation|magazine|press|dev|io)\b|"
    r"\.(?:com|dev|io|org|net|ai|co)\b",
    re.IGNORECASE,
)
_NOT_SITE_SUBTITLE_RE = re.compile(
    r"^(?:part\s+\d+|chapter\s+\d+|episode\s+\d+|vol\.?\s*\d+|"
    r"jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|"
    r"aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?|"
    r"q[1-4]\s+\d{4}|20\d{2}|19\d{2}|overview|introduction|intro|summary|"
    r"conclusion|faq|guide|tutorial|update|updates|release\s+notes?|"
    r"a\s+deep\s+dive|deep\s+dive|an\s+introduction|what'?s\s+new)\b",
    re.IGNORECASE,
)
_BRAND_NOISE_WORDS = frozenset({"the", "blog", "engineering", "tech", "technical", "official"})


@dataclass(frozen=True, slots=True)
class JsonLdAuthor:
    """An author entry extracted from JSON-LD structured data."""

    name: str
    entity_type: EntityType = "Unknown"
    url: str | None = None


@dataclass(slots=True)
class JsonLdArticle:
    """An article-like (or WebPage) entity extracted from JSON-LD."""

    types: tuple[str, ...]
    in_head: bool
    headline: str | None = None
    name: str | None = None
    url: str | None = None
    authors: list[JsonLdAuthor] = field(default_factory=list)
    date_published: str | None = None
    date_modified: str | None = None
    date_created: str | None = None
    structured_body: str | None = None

    @property
    def is_article_type(self) -> bool:
        return any(t in _ARTICLE_TYPES for t in self.types)


@dataclass(frozen=True, slots=True)
class MetaAuthor:
    """An author signal extracted from ``<meta>`` tags."""

    source_key: str
    value: str
    is_url: bool
    in_head: bool


@dataclass(frozen=True, slots=True)
class MetaDate:
    """A date signal extracted from ``<meta>`` tags."""

    source_key: str
    raw_value: str
    is_modified_only: bool
    in_head: bool


@dataclass(slots=True)
class PageMetadata:
    """All structured metadata extracted from a parsed HTML tree."""

    page_title: str | None = None
    page_title_stripped: str | None = None
    og_title: str | None = None
    twitter_title: str | None = None
    og_site_name: str | None = None
    og_type: str | None = None
    canonical_url: str | None = None
    og_url: str | None = None
    jsonld_articles: list[JsonLdArticle] = field(default_factory=list)
    meta_authors: list[MetaAuthor] = field(default_factory=list)
    meta_dates: list[MetaDate] = field(default_factory=list)


def _clean_text(value: str | None) -> str | None:
    if not value:
        return None
    cleaned = _WHITESPACE_RE.sub(" ", html_lib.unescape(value)).strip()
    return cleaned or None


def _norm_compare(value: str) -> str:
    return re.sub(r"[^a-z0-9]+", " ", value.casefold()).strip()


def _matches_site_name(segment: str, site_name: str) -> bool:
    seg_norm = _norm_compare(segment)
    site_norm = _norm_compare(site_name)
    if not seg_norm or not site_norm:
        return False
    if seg_norm == site_norm:
        return True
    # Match when one omits leading "the" or trailing "blog"/"engineering".
    seg_core = " ".join(w for w in seg_norm.split() if w not in _BRAND_NOISE_WORDS)
    site_core = " ".join(w for w in site_norm.split() if w not in _BRAND_NOISE_WORDS)
    if seg_core and site_core and seg_core == site_core:
        return True
    # Match when site_name is contained as a complete word phrase inside a short suffix
    # (e.g. site_name="Stripe" matching "Stripe Blog").
    if len(seg_norm.split()) <= 5:
        if f" {site_norm} " in f" {seg_norm} " or f" {seg_norm} " in f" {site_norm} ":
            return True
    return False


def _looks_like_brand_token(segment: str) -> bool:
    """Return True if a short dash-separated suffix looks like a standalone brand/site name."""
    seg = segment.strip()
    if not seg or len(seg) > 35:
        return False
    if _NOT_SITE_SUBTITLE_RE.search(seg):
        return False
    if _SITE_INDICATOR_RE.search(seg):
        return True
    words = seg.split()
    if 1 <= len(words) <= 2:
        # Proper-noun / CamelCase / ALL-CAPS brand token (e.g. "Hashrocket", "GoCardless", "8th Light").
        if all(
            (w[0].isupper() or w[0].isdigit()) and not w.endswith(("?", "."))
            for w in words
        ):
            return True
    return False


def strip_site_name(title: str, site_name: str | None = None) -> str:
    """Smartly strip a trailing (or leading) site/brand suffix while protecting real titles."""
    cleaned = _WHITESPACE_RE.sub(" ", title).strip()
    if not cleaned:
        return cleaned

    # Step 1: Exact/fuzzy match against known og:site_name.
    if site_name:
        site_clean = _WHITESPACE_RE.sub(" ", site_name).strip()
        if site_clean:
            # Try stripping rightmost matching suffix first (may strip once).
            matches = list(_ANY_SEP_RE.finditer(cleaned))
            if matches:
                last = matches[-1]
                left = cleaned[: last.start()].strip()
                right = cleaned[last.end() :].strip()
                if left and right and _matches_site_name(right, site_clean):
                    if len(left) >= 2:
                        return left
                # Also check leftmost prefix match (e.g. "8th Light | Article Title").
                first = matches[0]
                prefix = cleaned[: first.start()].strip()
                rest = cleaned[first.end() :].strip()
                if prefix and rest and _matches_site_name(prefix, site_clean):
                    if len(rest) >= len(prefix) and len(rest.split()) >= 2:
                        return rest

    # Step 2: Strong brand separators (|, ::, », ·, •) without site_name match.
    strong_matches = list(_STRONG_SEP_RE.finditer(cleaned))
    if strong_matches:
        last = strong_matches[-1]
        left = cleaned[: last.start()].strip()
        right = cleaned[last.end() :].strip()
        if (
            left
            and right
            and not _NOT_SITE_SUBTITLE_RE.search(right)
            and len(right) <= 45
            and len(right.split()) <= 5
            and (len(left.split()) >= 2 or len(left) >= 12)
        ):
            return left
        # Leading short brand prefix before strong separator (e.g. "Brand | Long Article Title").
        first = strong_matches[0]
        prefix = cleaned[: first.start()].strip()
        rest = cleaned[first.end() :].strip()
        if (
            prefix
            and rest
            and not _NOT_SITE_SUBTITLE_RE.search(prefix)
            and len(prefix) <= 25
            and len(prefix.split()) <= 3
            and len(rest.split()) >= 4
            and not prefix.endswith((":", "?", "!"))
            and (_SITE_INDICATOR_RE.search(prefix) or len(prefix) * 2 <= len(rest))
        ):
            return rest

    # Step 3: Conservative dash separator stripping (-, —, –) only when suffix looks like a site.
    dash_matches = list(_DASH_SEP_RE.finditer(cleaned))
    if dash_matches:
        last = dash_matches[-1]
        left = cleaned[: last.start()].strip()
        right = cleaned[last.end() :].strip()
        if (
            left
            and right
            and len(left.split()) >= 3
            and _looks_like_brand_token(right)
        ):
            return left

    return cleaned


def _parse_json_relaxed(raw: str) -> Any:
    """Parse JSON-LD text with fallbacks for raw control characters and minor syntax quirks."""
    text = raw.strip()
    if not text:
        return None
    # Fast path: standard JSON.
    try:
        return json.loads(text)
    except (json.JSONDecodeError, ValueError):
        pass

    # Fallback 1: strict=False permits unescaped newlines/tabs/control chars inside strings
    # (fixes Hashrocket and Octo JSON-LD blocks).
    try:
        return json.loads(text, strict=False)
    except (json.JSONDecodeError, ValueError):
        pass

    # Fallback 2: strip HTML comments / CDATA wrappers, clean control chars & trailing commas.
    cleaned = text
    m_comment = _HTML_COMMENT_WRAP_RE.match(cleaned)
    if m_comment:
        cleaned = m_comment.group(1)
    m_cdata = _CDATA_WRAP_RE.match(cleaned)
    if m_cdata:
        cleaned = m_cdata.group(1)
    cleaned = _CONTROL_CHAR_RE.sub(" ", cleaned)
    cleaned = _TRAILING_COMMA_RE.sub(r"\1", cleaned)
    try:
        return json.loads(cleaned, strict=False)
    except (json.JSONDecodeError, ValueError):
        pass

    # Fallback 3: HTML-unescape if entities leaked into JSON-LD.
    if "&quot;" in cleaned or "&#34;" in cleaned:
        try:
            return json.loads(html_lib.unescape(cleaned), strict=False)
        except (json.JSONDecodeError, ValueError):
            pass

    return None


def _first_body_id(root: Node) -> int | None:
    body = root.find("body")
    return body.node_id if body is not None else None


def _is_in_head(node: Node, first_body_id: int | None = None) -> bool:
    """Return True if ``node`` is inside ``<head>`` or in an implicit HTML5 head before ``<body>``."""
    for anc in node.ancestors():
        if anc.tag == "head":
            return True
        if anc.tag == "body":
            return False
    # HTML5 permits omitting <head>...</head>; nodes directly under <html> before <body>
    # belong to the document head (e.g., blog.octo.com).
    if first_body_id is not None and node.node_id < first_body_id:
        return True
    return False


def _normalize_types(raw_type: Any) -> tuple[str, ...]:
    if isinstance(raw_type, str):
        t = raw_type.strip()
        # Strip full schema.org URL prefix if present.
        if "/" in t:
            t = t.rsplit("/", 1)[-1]
        return (t,) if t else ()
    if isinstance(raw_type, list):
        out: list[str] = []
        for item in raw_type:
            if isinstance(item, str):
                t = item.strip()
                if "/" in t:
                    t = t.rsplit("/", 1)[-1]
                if t and t not in out:
                    out.append(t)
        return tuple(out)
    return ()


def _index_ids(obj: Any, id_index: dict[str, dict[str, Any]], depth: int = 0) -> None:
    """Build a merged lookup index of every JSON-LD object with an ``@id``."""
    if depth > 25:
        return
    if isinstance(obj, list):
        for item in obj:
            _index_ids(item, id_index, depth + 1)
    elif isinstance(obj, dict):
        raw_id = obj.get("@id")
        if isinstance(raw_id, str) and raw_id.strip():
            key = raw_id.strip()
            existing = id_index.get(key)
            if existing is None:
                id_index[key] = dict(obj)
            else:
                # Merge so richer definitions overwrite/fill stub {"@id": "..."} references.
                for k, v in obj.items():
                    if k not in existing or (
                        existing[k] in (None, "", []) and v not in (None, "", [])
                    ):
                        existing[k] = v
                    elif k == "@type" and not existing.get("@type") and v:
                        existing[k] = v
        for v in obj.values():
            if isinstance(v, (dict, list)):
                _index_ids(v, id_index, depth + 1)


def _resolve_entity(
    obj: dict[str, Any],
    id_index: dict[str, dict[str, Any]],
    seen: set[str] | None = None,
) -> dict[str, Any]:
    raw_id = obj.get("@id")
    if not isinstance(raw_id, str) or not raw_id.strip():
        return obj
    key = raw_id.strip()
    target = id_index.get(key)
    if target is None or target is obj:
        return obj
    if seen is None:
        seen = set()
    if key in seen:
        return obj
    seen.add(key)
    merged = dict(target)
    for k, v in obj.items():
        if v not in (None, "", []):
            merged[k] = v
    return merged


def _entity_type_from_types(types: tuple[str, ...]) -> EntityType:
    for t in types:
        if t.casefold() == "person":
            return "Person"
    for t in types:
        if t in _ORG_TYPES or t.casefold() == "organization":
            return "Organization"
    return "Unknown"


def _extract_url_str(value: Any) -> str | None:
    if isinstance(value, str):
        v = value.strip()
        return v or None
    if isinstance(value, dict):
        for k in ("url", "@id"):
            sub = value.get(k)
            if isinstance(sub, str) and sub.strip():
                return sub.strip()
    if isinstance(value, list):
        for item in value:
            found = _extract_url_str(item)
            if found:
                return found
    return None


def _extract_first_str(value: Any) -> str | None:
    if isinstance(value, str):
        return _clean_text(value)
    if isinstance(value, list):
        for item in value:
            if isinstance(item, str):
                cleaned = _clean_text(item)
                if cleaned:
                    return cleaned
    return None


def _extract_authors(
    raw_author: Any,
    id_index: dict[str, dict[str, Any]],
    depth: int = 0,
) -> list[JsonLdAuthor]:
    if raw_author is None or depth > 10:
        return []
    if isinstance(raw_author, str):
        name = _clean_text(raw_author)
        return [JsonLdAuthor(name=name, entity_type="Unknown", url=None)] if name else []
    if isinstance(raw_author, list):
        out: list[JsonLdAuthor] = []
        for item in raw_author:
            out.extend(_extract_authors(item, id_index, depth + 1))
        return out
    if not isinstance(raw_author, dict):
        return []

    resolved = _resolve_entity(raw_author, id_index)
    types = _normalize_types(resolved.get("@type"))
    entity_type = _entity_type_from_types(types)
    raw_url = resolved.get("url")
    raw_name = resolved.get("name")

    # Handle Elastic-style list of names: {"name": ["Joe Chin", "Greg Crist"], "url": [...]}.
    if isinstance(raw_name, list):
        authors: list[JsonLdAuthor] = []
        url_list = raw_url if isinstance(raw_url, list) else None
        single_url = _extract_url_str(raw_url) if url_list is None else None
        for idx, entry in enumerate(raw_name):
            if not isinstance(entry, str):
                continue
            name = _clean_text(entry)
            if not name:
                continue
            entry_url: str | None = single_url
            if url_list is not None and idx < len(url_list):
                entry_url = _extract_url_str(url_list[idx])
            authors.append(
                JsonLdAuthor(name=name, entity_type=entity_type, url=entry_url)
            )
        return authors

    name = _clean_text(raw_name) if isinstance(raw_name, str) else None
    if not name:
        given = _clean_text(resolved.get("givenName")) if isinstance(resolved.get("givenName"), str) else None
        family = _clean_text(resolved.get("familyName")) if isinstance(resolved.get("familyName"), str) else None
        if given or family:
            name = " ".join(part for part in (given, family) if part)
    if not name and isinstance(resolved.get("alternateName"), str):
        name = _clean_text(resolved["alternateName"])
    if not name:
        return []

    url = _extract_url_str(raw_url)
    if url is None and isinstance(resolved.get("@id"), str):
        cand_id = resolved["@id"].strip()
        if cand_id.startswith(("http://", "https://")) and "#" not in cand_id:
            url = cand_id

    return [JsonLdAuthor(name=name, entity_type=entity_type, url=url)]


def _dedupe_authors(authors: list[JsonLdAuthor]) -> list[JsonLdAuthor]:
    seen: set[tuple[str, EntityType, str | None]] = set()
    out: list[JsonLdAuthor] = []
    for author in authors:
        key = (author.name, author.entity_type, author.url)
        if key not in seen:
            seen.add(key)
            out.append(author)
    return out


def extract_jsonld(root: Node) -> list[JsonLdArticle]:
    """Parse all ``<script type="application/ld+json">`` blocks across the full DOM."""
    parsed_blocks: list[tuple[bool, Any]] = []
    id_index: dict[str, dict[str, Any]] = {}
    body_id = _first_body_id(root)

    for script in root.find_all("script"):
        raw_type = (script.get_attr("type") or "").split(";", 1)[0].strip().lower()
        if raw_type != "application/ld+json":
            continue
        raw_text = "".join(c for c in script.children if isinstance(c, str))
        if not raw_text.strip():
            continue
        data = _parse_json_relaxed(raw_text)
        if data is None:
            continue
        in_head = _is_in_head(script, body_id)
        parsed_blocks.append((in_head, data))
        _index_ids(data, id_index)

    articles: list[JsonLdArticle] = []

    def walk(obj: Any, *, in_head: bool, depth: int = 0) -> None:
        if depth > 25:
            return
        if isinstance(obj, list):
            for item in obj:
                walk(item, in_head=in_head, depth=depth + 1)
            return
        if not isinstance(obj, dict):
            return

        types = _normalize_types(obj.get("@type"))
        is_article = any(t in _ARTICLE_TYPES for t in types)
        is_webpage = any(t in _WEBPAGE_TYPES for t in types)

        if is_article or is_webpage:
            headline = _extract_first_str(obj.get("headline"))
            name = _extract_first_str(obj.get("name"))
            date_published = _extract_first_str(obj.get("datePublished"))
            date_modified = _extract_first_str(obj.get("dateModified"))
            date_created = _extract_first_str(obj.get("dateCreated"))

            raw_author = obj.get("author")
            authors = _extract_authors(raw_author, id_index)
            if not authors and obj.get("creator") is not None:
                authors = _extract_authors(obj.get("creator"), id_index)
            authors = _dedupe_authors(authors)

            url = _extract_url_str(obj.get("url"))
            if url is None:
                url = _extract_url_str(obj.get("mainEntityOfPage"))

            # Include Article-family always; include WebPage-family when it carries
            # article-relevant metadata (headline, dates, or authors).
            if is_article or any(
                (headline, date_published, date_modified, date_created, authors)
            ):
                articles.append(
                    JsonLdArticle(
                        types=types,
                        in_head=in_head,
                        headline=headline,
                        name=name,
                        url=url,
                        authors=authors,
                        date_published=date_published,
                        date_modified=date_modified,
                        date_created=date_created,
                        structured_body=(
                            obj["articleBody"] if isinstance(obj.get("articleBody"), str) else None
                        ),
                    )
                )

        # Continue recursing into graph/nested structures (e.g., @graph, mainEntity, blogPost).
        for key, value in obj.items():
            if key in ("author", "creator", "publisher", "image", "logo"):
                continue
            if isinstance(value, (dict, list)):
                walk(value, in_head=in_head, depth=depth + 1)

    for in_head, data in parsed_blocks:
        walk(data, in_head=in_head)

    return articles


def extract_metadata(root: Node) -> PageMetadata:
    """Extract all structured metadata from ``root`` (scanning both ``<head>`` and ``<body>``)."""
    meta = PageMetadata()
    body_id = _first_body_id(root)

    # 1. Extract <title> (prefer <head><title>; strictly ignore <svg><title>).
    head_title: str | None = None
    fallback_title: str | None = None
    for title_node in root.find_all("title", skip_tags=frozenset({"svg", "math"})):
        t = _clean_text(title_node.text())
        if not t:
            continue
        if _is_in_head(title_node, body_id):
            if head_title is None:
                head_title = t
        elif fallback_title is None:
            fallback_title = t
    meta.page_title = head_title or fallback_title

    # 2. Extract <link rel="canonical" href="...">.
    canonical_head: str | None = None
    canonical_body: str | None = None
    for link_node in root.find_all("link"):
        rel_tokens = (link_node.get_attr("rel") or "").lower().split()
        if "canonical" in rel_tokens:
            href = (link_node.get_attr("href") or "").strip()
            if href:
                if _is_in_head(link_node, body_id):
                    if canonical_head is None:
                        canonical_head = href
                elif canonical_body is None:
                    canonical_body = href
    meta.canonical_url = canonical_head or canonical_body

    # 3. Scan all <meta> tags across the entire DOM (zero truncation).
    og_fields_head: dict[str, str] = {}
    og_fields_body: dict[str, str] = {}
    twitter_labels: dict[tuple[str, bool], str] = {}
    twitter_data: dict[tuple[str, bool], str] = {}
    twitter_labels_any: dict[str, str] = {}
    twitter_data_order: list[tuple[str, str, bool]] = []

    for meta_node in root.find_all("meta"):
        content = _clean_text(meta_node.get_attr("content"))
        if not content:
            continue
        in_head = _is_in_head(meta_node, body_id)

        # A <meta> tag can specify name, property, itemprop, or http-equiv.
        keys: list[str] = []
        for attr_name in ("name", "property", "itemprop", "http-equiv"):
            raw_key = (meta_node.get_attr(attr_name) or "").strip().lower()
            if raw_key and raw_key not in keys:
                keys.append(raw_key)

        for key in keys:
            if key in ("og:title", "twitter:title", "og:site_name", "og:type", "og:url"):
                bucket = og_fields_head if in_head else og_fields_body
                if key not in bucket:
                    bucket[key] = content

            if key in _META_AUTHOR_KEYS:
                meta.meta_authors.append(
                    MetaAuthor(
                        source_key=key,
                        value=content,
                        is_url=bool(_URL_PREFIX_RE.match(content)),
                        in_head=in_head,
                    )
                )

            if key in _META_PUBLISHED_DATE_KEYS:
                meta.meta_dates.append(
                    MetaDate(
                        source_key=key,
                        raw_value=content,
                        is_modified_only=False,
                        in_head=in_head,
                    )
                )
            elif key in _META_MODIFIED_DATE_KEYS:
                meta.meta_dates.append(
                    MetaDate(
                        source_key=key,
                        raw_value=content,
                        is_modified_only=True,
                        in_head=in_head,
                    )
                )

            m_lbl = _TWITTER_LABEL_RE.match(key)
            if m_lbl:
                idx = m_lbl.group(1)
                twitter_labels[(idx, in_head)] = content
                twitter_labels_any.setdefault(idx, content)
            else:
                m_dat = _TWITTER_DATA_RE.match(key)
                if m_dat:
                    idx = m_dat.group(1)
                    twitter_data[(idx, in_head)] = content
                    twitter_data_order.append((idx, content, in_head))

    # Pair twitter:data<N> with twitter:label<N> ONLY when label indicates author/written by.
    seen_tw_data: set[tuple[str, str]] = set()
    for idx, data_val, in_head in twitter_data_order:
        label = twitter_labels.get((idx, in_head)) or twitter_labels_any.get(idx)
        if not label or not _TWITTER_AUTHOR_LABEL_RE.match(label.strip()):
            continue
        dedupe_key = (idx, data_val)
        if dedupe_key in seen_tw_data:
            continue
        seen_tw_data.add(dedupe_key)
        meta.meta_authors.append(
            MetaAuthor(
                source_key=f"twitter:data{idx}",
                value=data_val,
                is_url=bool(_URL_PREFIX_RE.match(data_val)),
                in_head=in_head,
            )
        )

    def _pick_og(key: str) -> str | None:
        return og_fields_head.get(key) or og_fields_body.get(key)

    meta.og_title = _pick_og("og:title")
    meta.twitter_title = _pick_og("twitter:title")
    meta.og_site_name = _pick_og("og:site_name")
    meta.og_type = _pick_og("og:type")
    meta.og_url = _pick_og("og:url")

    if meta.page_title:
        meta.page_title_stripped = strip_site_name(meta.page_title, meta.og_site_name)

    # 4. Full JSON-LD extraction across <head> and <body>.
    meta.jsonld_articles = extract_jsonld(root)

    return meta
