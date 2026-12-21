"""Fast, zero-dependency HTML5-aware DOM tree builder and atomic block partitioner.

Key guarantees:
- Always self-closes HTML5 void elements (fixes BS4 ``html.parser`` nesting bugs).
- Applies HTML5 implicit-close rules for ``<p>``, ``<li>``, ``<dt>``/``<dd>``,
  table elements (``<tr>``/``<td>``/``<th>``/``<thead>``/``<tbody>``/``<tfoot>``),
  and ``<option>``/``<optgroup>``.
- Never destructively drops structural or chrome elements (``<footer>``, ``<aside>``,
  ``<nav>``, ``<button>``, sidebar/overlay/newsletter/comment/related wrappers);
  instead attaches soft structural annotations (:class:`NodeContext`) to every element.
- Partitions ``<body>`` into non-overlapping leaf :class:`AtomicBlock` instances so
  every visible word in ``<body>`` appears in exactly one block.
"""

from __future__ import annotations

import re
from collections.abc import Iterator
from dataclasses import dataclass, field
from html.parser import HTMLParser

# HTML5 void elements: never have closing tags and never nest children.
VOID_ELEMENTS: frozenset[str] = frozenset(
    {
        "area",
        "base",
        "br",
        "col",
        "embed",
        "hr",
        "img",
        "input",
        "link",
        "meta",
        "param",
        "source",
        "track",
        "wbr",
    }
)

# HTML5 raw text elements (CDATA in HTMLParser).
RAW_TEXT_TAGS: frozenset[str] = frozenset({"script", "style"})

# Non-rendered subtrees ignored during visible text and AtomicBlock extraction
# (kept intact in the DOM tree so metadata extraction can read JSON-LD, meta, etc.).
NON_VISIBLE_TAGS: frozenset[str] = frozenset(
    {"head", "script", "style", "noscript", "template", "svg", "canvas", "iframe"}
)

# Opening any of these tags implicitly closes an open <p> in current scope.
P_CLOSING_TAGS: frozenset[str] = frozenset(
    {
        "address",
        "article",
        "aside",
        "blockquote",
        "details",
        "dialog",
        "dd",
        "div",
        "dl",
        "dt",
        "fieldset",
        "figcaption",
        "figure",
        "footer",
        "form",
        "h1",
        "h2",
        "h3",
        "h4",
        "h5",
        "h6",
        "header",
        "hgroup",
        "hr",
        "li",
        "main",
        "nav",
        "ol",
        "p",
        "pre",
        "section",
        "table",
        "ul",
    }
)

# Scoping boundaries for implicit closing.
_P_SCOPE_BARRIERS: frozenset[str] = frozenset(
    {
        "#document",
        "html",
        "body",
        "table",
        "thead",
        "tbody",
        "tfoot",
        "tr",
        "td",
        "th",
        "caption",
        "template",
        "button",
        "article",
        "section",
        "div",
        "li",
        "blockquote",
        "aside",
        "nav",
        "header",
        "footer",
        "main",
        "form",
        "figure",
        "figcaption",
        "details",
        "dialog",
        "fieldset",
        "dd",
        "dt",
        "dl",
        "ol",
        "ul",
        "pre",
        "address",
        "hgroup",
    }
)
_LI_SCOPE_BARRIERS: frozenset[str] = frozenset(
    {"#document", "html", "body", "ul", "ol", "menu", "dir", "table", "td", "th", "template"}
)
_DL_SCOPE_BARRIERS: frozenset[str] = frozenset(
    {"#document", "html", "body", "dl", "table", "td", "th", "template"}
)
_TR_SCOPE_BARRIERS: frozenset[str] = frozenset(
    {"#document", "html", "body", "table", "thead", "tbody", "tfoot", "template"}
)
_CELL_SCOPE_BARRIERS: frozenset[str] = frozenset(
    {"#document", "html", "body", "tr", "table", "thead", "tbody", "tfoot", "template"}
)
_TSECTION_SCOPE_BARRIERS: frozenset[str] = frozenset(
    {"#document", "html", "body", "table", "template"}
)
_OPTION_SCOPE_BARRIERS: frozenset[str] = frozenset(
    {"#document", "html", "body", "select", "optgroup", "datalist", "template"}
)
_OPTGROUP_SCOPE_BARRIERS: frozenset[str] = frozenset(
    {"#document", "html", "body", "select", "template"}
)
_ENDTAG_BARRIERS: frozenset[str] = frozenset(
    {"#document", "html", "body", "table", "thead", "tbody", "tfoot", "tr", "td", "th", "template"}
)
_TABLE_STRUCTURE_TAGS: frozenset[str] = frozenset(
    {"table", "thead", "tbody", "tfoot", "tr", "td", "th", "caption", "colgroup"}
)

# Block-level elements used for readable text formatting and AtomicBlock partitioning.
BLOCK_TAGS: frozenset[str] = frozenset(
    {
        "address",
        "article",
        "aside",
        "blockquote",
        "body",
        "caption",
        "dd",
        "details",
        "dialog",
        "div",
        "dl",
        "dt",
        "fieldset",
        "figcaption",
        "figure",
        "footer",
        "form",
        "h1",
        "h2",
        "h3",
        "h4",
        "h5",
        "h6",
        "header",
        "hgroup",
        "hr",
        "li",
        "main",
        "nav",
        "ol",
        "p",
        "pre",
        "section",
        "summary",
        "table",
        "tbody",
        "td",
        "tfoot",
        "th",
        "thead",
        "tr",
        "ul",
    }
)

ATOMIC_STOP_TAGS: frozenset[str] = frozenset(
    {"pre", "h1", "h2", "h3", "h4", "h5", "h6", "figcaption"}
)
LAYOUT_TABLE_MARKERS: frozenset[str] = frozenset({"article", "main", "h1", "nav"})
HEADING_TAGS: frozenset[str] = frozenset({"h1", "h2", "h3", "h4", "h5", "h6"})
CODE_TAGS: frozenset[str] = frozenset({"code", "pre", "kbd", "samp"})
_READABLE_PARA_BLOCKS: frozenset[str] = frozenset(
    {
        "address",
        "article",
        "aside",
        "blockquote",
        "caption",
        "dd",
        "details",
        "dialog",
        "div",
        "dl",
        "dt",
        "fieldset",
        "figcaption",
        "figure",
        "footer",
        "form",
        "h1",
        "h2",
        "h3",
        "h4",
        "h5",
        "h6",
        "header",
        "hgroup",
        "hr",
        "main",
        "nav",
        "ol",
        "p",
        "pre",
        "section",
        "summary",
        "table",
        "ul",
    }
)

# Regexes for whitespace & soft structural annotations.
_WHITESPACE_RE = re.compile(r"\s+")
_CAMEL_1_RE = re.compile(r"([A-Z]+)([A-Z][a-z])")
_CAMEL_2_RE = re.compile(r"([a-z0-9])([A-Z])")
_NON_ALNUM_RE = re.compile(r"[^a-zA-Z0-9]+")
_HIDDEN_STYLE_RE = re.compile(
    r"(?:^|;)\s*(?:display\s*:\s*none|visibility\s*:\s*hidden)\s*(?:!important)?\s*(?:;|$)",
    re.IGNORECASE,
)
_SR_ONLY_CLASS_RE = re.compile(
    r"(?:^|\s)(?:sr[-_]?only|visually[-_]?hidden|screen[-_]?reader[-_]?(?:text|only)|"
    r"a11y[-_]?hidden|u-visually-hidden|offscreen)(?=\s|$)",
    re.IGNORECASE,
)

# Combined single-pass chrome regex -> canonical flag name lookup.
_CHROME_COMBINED_RE = re.compile(
    r"\b("
    r"backdrop|breadcrumbs?|comments?|consent|cookies?|drawer|footer|lightbox|"
    r"menu|modal|newsletter|overlay|pagination|popup|promo|"
    r"recommend(?:ation|ations|ed)?|related|share|sidebar|social|subscribe|toast"
    r")\b"
)
_CHROME_CANONICAL: dict[str, str] = {
    "backdrop": "backdrop",
    "breadcrumb": "breadcrumb",
    "breadcrumbs": "breadcrumb",
    "comment": "comment",
    "comments": "comment",
    "consent": "consent",
    "cookie": "cookie",
    "cookies": "cookie",
    "drawer": "drawer",
    "footer": "footer",
    "lightbox": "lightbox",
    "menu": "menu",
    "modal": "modal",
    "newsletter": "newsletter",
    "overlay": "overlay",
    "pagination": "pagination",
    "popup": "popup",
    "promo": "promo",
    "recommend": "recommend",
    "recommendation": "recommend",
    "recommendations": "recommend",
    "recommended": "recommend",
    "related": "related",
    "share": "share",
    "sidebar": "sidebar",
    "social": "social",
    "subscribe": "subscribe",
    "toast": "toast",
}
_HERO_OVERLAY_RE = re.compile(r"\b(?:image|hero)\s+overlay\b")
_SIDEBAR_LAYOUT_RE = re.compile(
    r"\b(?:(?:with|has|and|no)\s+sidebar|sidebar\s+(?:enabled|layout|wrapper|grid))\b"
)
_SLUG_STOPWORDS: frozenset[str] = frozenset(
    {
        "a",
        "an",
        "and",
        "are",
        "as",
        "at",
        "be",
        "by",
        "for",
        "from",
        "how",
        "in",
        "into",
        "is",
        "it",
        "of",
        "on",
        "or",
        "our",
        "that",
        "the",
        "this",
        "to",
        "we",
        "what",
        "when",
        "why",
        "with",
        "you",
        "your",
    }
)

# Combined single-pass extraction-signal regex -> canonical flag name.
_EXTRACTION_COMBINED_RE = re.compile(
    r"(?P<author>\b(?:authors?|contributors?|writer)\b)|"
    r"(?P<byline>\b(?:byline|by\s+line)\b)|"
    r"(?P<date>\b(?:date|dateline|timestamp|posted\s+on|last\s+edited)\b)|"
    r"(?P<publish>(?<!status\s)\b(?:publish(?:ed|ing)?|pub\s*date|date\s*published)\b)|"
    r"(?P<time>(?<!read\s)(?<!reading\s)\b(?:time|datetime)\b)|"
    r"(?P<headline>\bheadline\b)|"
    r"(?P<title>\btitle\b)|"
    r"(?P<entry_content>\bentry\s+content\b)|"
    r"(?P<post_content>\b(?:post\s+content|post\s+body|blog\s+content|blog\s+body)\b)|"
    r"(?P<article_body>\b(?:article\s+body|article\s+content|story\s+body|"
    r"main\s+content|markdown\s+body|prose)\b)"
)
_EXTRACTION_GROUP_CANONICAL: dict[str, str] = {
    "author": "author",
    "byline": "byline",
    "date": "date",
    "publish": "publish",
    "time": "time",
    "headline": "headline",
    "title": "title",
    "entry_content": "entry-content",
    "post_content": "post-content",
    "article_body": "article-body",
}

# Punctuation rules for smart element-boundary spacing.
_NO_SPACE_BEFORE: frozenset[str] = frozenset(",.;:!?)]}")
_NO_SPACE_AFTER: frozenset[str] = frozenset("([{")


@dataclass(frozen=True, slots=True)
class NodeContext:
    """Soft structural annotations inherited down the DOM tree."""

    in_nav: bool = False
    in_footer: bool = False
    in_aside: bool = False
    in_header: bool = False
    in_main: bool = False
    in_article: bool = False
    in_form: bool = False
    in_code: bool = False
    in_button: bool = False
    is_hidden: bool = False
    is_sr_only: bool = False
    chrome_class_flags: frozenset[str] = frozenset()
    extraction_class_flags: frozenset[str] = frozenset()


_EMPTY_CONTEXT = NodeContext()


def _normalize_tokens(value: str) -> str:
    """Normalize CamelCase, snake_case, and kebab-case identifiers into lowercase words."""
    if not value:
        return ""
    if not value.islower():
        value = _CAMEL_1_RE.sub(r"\1 \2", value)
        value = _CAMEL_2_RE.sub(r"\1 \2", value)
        value = value.lower()
    return _NON_ALNUM_RE.sub(" ", value).strip()


def _is_slugified_section_id(raw_id: str) -> bool:
    """Return True if a <section id=...> looks like a prose heading/article slug."""
    norm = _normalize_tokens(raw_id)
    if not norm:
        return False
    tokens = norm.split()
    if len(tokens) >= 4:
        return True
    if len(tokens) >= 3 and any(t in _SLUG_STOPWORDS for t in tokens):
        return True
    return False


def _should_use_id_for_chrome(tag: str, raw_id: str) -> bool:
    """Ignore slugified IDs on <article>, <section>, and <h1>-<h6> wrappers."""
    if not raw_id:
        return False
    if tag in HEADING_TAGS or tag == "article":
        return False
    if tag == "section":
        return not _is_slugified_section_id(raw_id)
    return True


def _extract_chrome_flags(norm: str, *, in_code: bool) -> frozenset[str]:
    found: set[str] | None = None
    skip_overlay: bool | None = None
    skip_sidebar: bool | None = None
    for m in _CHROME_COMBINED_RE.finditer(norm):
        flag = _CHROME_CANONICAL[m.group(1)]
        if flag == "comment" and in_code:
            continue
        if flag == "overlay":
            if skip_overlay is None:
                skip_overlay = bool(_HERO_OVERLAY_RE.search(norm))
            if skip_overlay:
                continue
        elif flag == "sidebar":
            if skip_sidebar is None:
                skip_sidebar = bool(_SIDEBAR_LAYOUT_RE.search(norm))
            if skip_sidebar:
                continue
        if found is None:
            found = {flag}
        else:
            found.add(flag)
    return frozenset(found) if found is not None else _EMPTY_FROZENSET


def _extract_extraction_flags(norm: str) -> frozenset[str]:
    found: set[str] | None = None
    for m in _EXTRACTION_COMBINED_RE.finditer(norm):
        key = m.lastgroup
        if key is not None:
            flag = _EXTRACTION_GROUP_CANONICAL[key]
            if found is None:
                found = {flag}
            else:
                found.add(flag)
    return frozenset(found) if found is not None else _EMPTY_FROZENSET


_EMPTY_FROZENSET: frozenset[str] = frozenset()


def _compute_element_context(
    node: Node,
    parent_ctx: NodeContext,
    class_cache: dict[tuple[str, bool], tuple[frozenset[str], frozenset[str], bool]],
) -> NodeContext:
    """Compute NodeContext for ``node`` by combining local signals with ``parent_ctx``."""
    tag = node.tag
    attrs = node.attrs

    if not attrs:
        # Fast path for elements without attributes (very common: <p>, <li>, <a>, <strong>, etc.).
        in_nav = parent_ctx.in_nav or tag == "nav"
        in_footer = parent_ctx.in_footer or tag == "footer"
        in_aside = parent_ctx.in_aside or tag == "aside"
        in_header = parent_ctx.in_header or tag == "header"
        in_main = parent_ctx.in_main or tag == "main"
        in_article = parent_ctx.in_article or tag == "article"
        in_form = parent_ctx.in_form or tag == "form"
        in_code = parent_ctx.in_code or tag in CODE_TAGS
        in_button = parent_ctx.in_button or tag == "button"
        extraction_flags = parent_ctx.extraction_class_flags
        if tag == "time" and "time" not in extraction_flags:
            extraction_flags = extraction_flags | {"time"}
        if (
            in_nav == parent_ctx.in_nav
            and in_footer == parent_ctx.in_footer
            and in_aside == parent_ctx.in_aside
            and in_header == parent_ctx.in_header
            and in_main == parent_ctx.in_main
            and in_article == parent_ctx.in_article
            and in_form == parent_ctx.in_form
            and in_code == parent_ctx.in_code
            and in_button == parent_ctx.in_button
            and extraction_flags is parent_ctx.extraction_class_flags
        ):
            return parent_ctx
        return NodeContext(
            in_nav=in_nav,
            in_footer=in_footer,
            in_aside=in_aside,
            in_header=in_header,
            in_main=in_main,
            in_article=in_article,
            in_form=in_form,
            in_code=in_code,
            in_button=in_button,
            is_hidden=parent_ctx.is_hidden,
            is_sr_only=parent_ctx.is_sr_only,
            chrome_class_flags=parent_ctx.chrome_class_flags,
            extraction_class_flags=extraction_flags,
        )

    role = attrs.get("role", "").strip().lower()

    in_nav = parent_ctx.in_nav or tag == "nav" or role == "navigation"
    in_footer = parent_ctx.in_footer or tag == "footer" or role == "contentinfo"
    in_aside = parent_ctx.in_aside or tag == "aside" or role == "complementary"
    in_header = parent_ctx.in_header or tag == "header" or role == "banner"
    in_main = parent_ctx.in_main or tag == "main" or role == "main"
    in_article = parent_ctx.in_article or tag == "article" or role == "article"
    in_form = parent_ctx.in_form or tag == "form" or role == "search"
    in_code = parent_ctx.in_code or tag in CODE_TAGS
    in_button = parent_ctx.in_button or tag == "button" or role == "button"

    class_attr = attrs.get("class", "")
    class_chrome = _EMPTY_FROZENSET
    class_ext = _EMPTY_FROZENSET
    class_sr_only = False
    if class_attr and tag not in {"#document", "html", "body"}:
        cache_key = (class_attr, in_code)
        cached = class_cache.get(cache_key)
        if cached is None:
            sr_flag = bool(_SR_ONLY_CLASS_RE.search(class_attr))
            norm_cls = _normalize_tokens(class_attr)
            if norm_cls:
                c_flags = _extract_chrome_flags(norm_cls, in_code=in_code)
                e_flags = _extract_extraction_flags(norm_cls)
            else:
                c_flags = _EMPTY_FROZENSET
                e_flags = _EMPTY_FROZENSET
            cached = (c_flags, e_flags, sr_flag)
            class_cache[cache_key] = cached
        class_chrome, class_ext, class_sr_only = cached
    elif class_attr:
        class_sr_only = bool(_SR_ONLY_CLASS_RE.search(class_attr))

    is_sr_only = parent_ctx.is_sr_only or class_sr_only

    is_hidden = parent_ctx.is_hidden
    if not is_hidden:
        if "hidden" in attrs:
            is_hidden = True
        elif attrs.get("aria-hidden", "").strip().lower() == "true":
            is_hidden = True
        else:
            style = attrs.get("style", "")
            if style and _HIDDEN_STYLE_RE.search(style):
                is_hidden = True

    chrome_flags = parent_ctx.chrome_class_flags
    extraction_flags = parent_ctx.extraction_class_flags

    if tag not in {"#document", "html", "body"}:
        if class_chrome and not class_chrome.issubset(chrome_flags):
            chrome_flags = chrome_flags | class_chrome
        if class_ext and not class_ext.issubset(extraction_flags):
            extraction_flags = extraction_flags | class_ext

        raw_id = attrs.get("id", "")
        testid = attrs.get("data-testid", "")
        # Extra chrome attrs (id / role / data-testid).
        if raw_id or role or testid:
            extra_c: list[str] = []
            if raw_id and _should_use_id_for_chrome(tag, raw_id):
                extra_c.append(raw_id)
            if role:
                extra_c.append(role)
            if testid:
                extra_c.append(testid)
            if extra_c:
                norm_extra_c = _normalize_tokens(" ".join(extra_c))
                if norm_extra_c:
                    ef = _extract_chrome_flags(norm_extra_c, in_code=in_code)
                    if ef and not ef.issubset(chrome_flags):
                        chrome_flags = chrome_flags | ef

        # Extra extraction attrs (id / itemprop / rel / data-testid / aria-label).
        itemprop = attrs.get("itemprop", "")
        rel = attrs.get("rel", "")
        aria_label = attrs.get("aria-label", "")
        if raw_id or itemprop or rel or testid or aria_label:
            extra_e: list[str] = []
            if raw_id and tag not in HEADING_TAGS and tag != "article":
                extra_e.append(raw_id)
            if itemprop:
                extra_e.append(itemprop)
            if rel:
                extra_e.append(rel)
            if testid:
                extra_e.append(testid)
            if aria_label:
                extra_e.append(aria_label)
            if extra_e:
                norm_extra_e = _normalize_tokens(" ".join(extra_e))
                if norm_extra_e:
                    ef = _extract_extraction_flags(norm_extra_e)
                    if ef and not ef.issubset(extraction_flags):
                        extraction_flags = extraction_flags | ef

        if tag == "time" and "time" not in extraction_flags:
            extraction_flags = extraction_flags | {"time"}

    if (
        in_nav == parent_ctx.in_nav
        and in_footer == parent_ctx.in_footer
        and in_aside == parent_ctx.in_aside
        and in_header == parent_ctx.in_header
        and in_main == parent_ctx.in_main
        and in_article == parent_ctx.in_article
        and in_form == parent_ctx.in_form
        and in_code == parent_ctx.in_code
        and in_button == parent_ctx.in_button
        and is_hidden == parent_ctx.is_hidden
        and is_sr_only == parent_ctx.is_sr_only
        and chrome_flags is parent_ctx.chrome_class_flags
        and extraction_flags is parent_ctx.extraction_class_flags
    ):
        return parent_ctx

    return NodeContext(
        in_nav=in_nav,
        in_footer=in_footer,
        in_aside=in_aside,
        in_header=in_header,
        in_main=in_main,
        in_article=in_article,
        in_form=in_form,
        in_code=in_code,
        in_button=in_button,
        is_hidden=is_hidden,
        is_sr_only=is_sr_only,
        chrome_class_flags=chrome_flags,
        extraction_class_flags=extraction_flags,
    )


def _join_spaced_chunks(chunks: list[str]) -> str:
    """Join text chunks inserting spaces across element boundaries except tight punctuation."""
    out: list[str] = []
    for raw in chunks:
        if not raw:
            continue
        collapsed = _WHITESPACE_RE.sub(" ", raw)
        if not collapsed:
            continue
        if not out:
            stripped = collapsed.lstrip()
            if stripped:
                out.append(stripped)
            continue
        prev = out[-1]
        if prev.endswith(" ") or collapsed.startswith(" "):
            if prev.endswith(" ") and collapsed.startswith(" "):
                collapsed = collapsed[1:]
            if collapsed:
                out.append(collapsed)
        else:
            first_ch = collapsed[0]
            last_ch = prev[-1]
            if first_ch in _NO_SPACE_BEFORE or last_ch in _NO_SPACE_AFTER:
                out.append(collapsed)
            else:
                out.append(" ")
                out.append(collapsed)
    return "".join(out).strip()


def _extract_pre_text(node: Node) -> str:
    """Extract text inside a <pre> block preserving exact indentation and newlines."""
    parts: list[str] = []

    def walk(cur: Node) -> None:
        for child in cur.children:
            if isinstance(child, str):
                parts.append(child)
            else:
                if child.tag in NON_VISIBLE_TAGS:
                    continue
                if child.tag == "br":
                    parts.append("\n")
                    continue
                is_line_block = child.tag in {"div", "p", "li", "tr"}
                before_len = len(parts)
                walk(child)
                if is_line_block and len(parts) > before_len:
                    if not parts[-1].endswith("\n"):
                        parts.append("\n")

    walk(node)
    text = "".join(parts).replace("\r\n", "\n").replace("\r", "\n")
    # Strip leading/trailing completely blank lines while preserving internal indentation.
    lines = text.split("\n")
    while lines and not lines[0].strip():
        lines.pop(0)
    while lines and not lines[-1].strip():
        lines.pop()
    return "\n".join(lines)


def _direct_table_rows(table: Node) -> list[Node]:
    """Return all <tr> elements belonging directly to ``table`` (not nested tables)."""
    rows: list[Node] = []

    def walk(cur: Node) -> None:
        for child in cur.children:
            if not isinstance(child, Node):
                continue
            if child.tag == "table":
                continue
            if child.tag == "tr":
                rows.append(child)
            elif child.tag in {"thead", "tbody", "tfoot"}:
                walk(child)

    walk(table)
    return rows


def _direct_row_cells(row: Node) -> list[Node]:
    return [
        child
        for child in row.children
        if isinstance(child, Node) and child.tag in {"th", "td"}
    ]


def _cell_is_bold_only(cell: Node) -> bool:
    full = cell.spaced_text()
    if not full:
        return False
    for child in cell.descendants(skip_tags=NON_VISIBLE_TAGS):
        if child.tag in {"b", "strong"} and child.spaced_text() == full:
            return True
    return False


def _format_table_readable(table: Node) -> str:
    """Format a data <table> into clean readable text."""
    rows = _direct_table_rows(table)
    if not rows:
        return table.spaced_text()

    cell_rows = [_direct_row_cells(row) for row in rows]
    cell_rows = [r for r in cell_rows if r]
    if not cell_rows:
        return table.spaced_text()

    caption_node: Node | None = None
    for child in table.children:
        if isinstance(child, Node) and child.tag == "caption":
            caption_node = child
            break
    caption_text = caption_node.spaced_text() if caption_node is not None else ""

    # Check if this table qualifies for clean header-value list formatting.
    first_cells = cell_rows[0]
    first_row = rows[0]
    has_header = (
        (first_row.parent is not None and first_row.parent.tag == "thead")
        or any(c.tag == "th" for c in first_cells)
        or (len(first_cells) >= 2 and all(_cell_is_bold_only(c) for c in first_cells))
    )
    width = len(first_cells)
    uniform_simple = (
        has_header
        and len(cell_rows) >= 2
        and 2 <= width <= 16
        and all(
            len(r) == width
            and all(
                c.get_attr("colspan", "1") == "1" and c.get_attr("rowspan", "1") == "1"
                for c in r
            )
            for r in cell_rows
        )
    )

    if uniform_simple:
        matrix = [[c.spaced_text() for c in r] for r in cell_rows]
        if all(val for val in matrix[0][1:]) and all(
            val for r in matrix[1:] for val in r
        ):
            headers = matrix[0]
            lines: list[str] = []
            for r in matrix[1:]:
                lines.append(f"- {r[0]}")
                for idx in range(1, width):
                    lines.append(f"  - {headers[idx]}: {r[idx]}")
            body = "\n".join(lines)
            return f"{caption_text}\n\n{body}" if caption_text else body

    # Fallback: pipe-separated clean rows so cells never concatenate without separation.
    row_lines: list[str] = []
    for r in cell_rows:
        vals = [c.spaced_text() for c in r]
        vals = [v for v in vals if v]
        if vals:
            row_lines.append(" | ".join(vals))
    body = "\n".join(row_lines)
    if caption_text and body:
        return f"{caption_text}\n\n{body}"
    return caption_text or body


@dataclass(slots=True)
class Node:
    """Lightweight HTML DOM element node."""

    node_id: int
    tag: str
    attrs: dict[str, str] = field(default_factory=dict)
    parent: Node | None = None
    children: list[Node | str] = field(default_factory=list)
    is_raw_text: bool = False
    depth: int = 0
    context: NodeContext = _EMPTY_CONTEXT

    def get_attr(self, name: str, default: str | None = None) -> str | None:
        return self.attrs.get(name.lower(), default)

    def has_attr(self, name: str) -> bool:
        return name.lower() in self.attrs

    def classes(self) -> tuple[str, ...]:
        raw = self.attrs.get("class", "")
        if not raw:
            return ()
        return tuple(raw.split())

    def ancestors(self, *, include_self: bool = False) -> Iterator[Node]:
        """Yield ancestors from parent up to root (excluding ``#document``)."""
        cur = self if include_self else self.parent
        while cur is not None and cur.tag != "#document":
            yield cur
            cur = cur.parent

    def iter_elements(
        self, *, skip_tags: frozenset[str] | set[str] | None = None
    ) -> Iterator[Node]:
        """Pre-order traversal of element nodes starting from ``self``."""
        stack: list[Node] = [self]
        while stack:
            cur = stack.pop()
            if cur.tag != "#document":
                if skip_tags and cur.tag in skip_tags:
                    continue
                yield cur
            # Push element children in reverse so leftmost is popped first.
            for child in reversed(cur.children):
                if isinstance(child, Node):
                    stack.append(child)

    def descendants(
        self, *, skip_tags: frozenset[str] | set[str] | None = None
    ) -> Iterator[Node]:
        """Pre-order traversal of element nodes strictly below ``self``."""
        stack: list[Node] = [
            child for child in reversed(self.children) if isinstance(child, Node)
        ]
        while stack:
            cur = stack.pop()
            if skip_tags and cur.tag in skip_tags:
                continue
            yield cur
            for child in reversed(cur.children):
                if isinstance(child, Node):
                    stack.append(child)

    def find(
        self,
        tag: str | set[str] | frozenset[str],
        *,
        skip_tags: frozenset[str] | set[str] | None = None,
    ) -> Node | None:
        if isinstance(tag, str):
            target = tag.lower()
            for el in self.iter_elements(skip_tags=skip_tags):
                if el.tag == target:
                    return el
            return None
        targets = {t.lower() for t in tag}
        for el in self.iter_elements(skip_tags=skip_tags):
            if el.tag in targets:
                return el
        return None

    def find_all(
        self,
        tag: str | set[str] | frozenset[str],
        *,
        skip_tags: frozenset[str] | set[str] | None = None,
    ) -> list[Node]:
        if isinstance(tag, str):
            target = tag.lower()
            return [el for el in self.iter_elements(skip_tags=skip_tags) if el.tag == target]
        targets = {t.lower() for t in tag}
        return [el for el in self.iter_elements(skip_tags=skip_tags) if el.tag in targets]

    def raw_text(self) -> str:
        """Raw visible text preserving original whitespace/newlines (skips non-visible children)."""
        parts: list[str] = []

        def walk(cur: Node) -> None:
            for child in cur.children:
                if isinstance(child, str):
                    parts.append(child)
                else:
                    if child.tag in NON_VISIBLE_TAGS:
                        continue
                    if child.tag == "br":
                        parts.append("\n")
                    else:
                        walk(child)

        walk(self)
        return "".join(parts)

    def text(self) -> str:
        """Concatenated visible text with normalized whitespace (no invented inline spaces)."""
        if self.is_raw_text:
            return "".join(c for c in self.children if isinstance(c, str))
        parts: list[str] = []

        def walk(cur: Node) -> None:
            for child in cur.children:
                if isinstance(child, str):
                    parts.append(child)
                else:
                    if child.tag in NON_VISIBLE_TAGS:
                        continue
                    if child.tag == "br":
                        parts.append(" ")
                    else:
                        walk(child)

        walk(self)
        return _WHITESPACE_RE.sub(" ", "".join(parts)).strip()

    def spaced_text(self) -> str:
        """Visible text with spaces inserted across adjacent child element boundaries."""
        if self.is_raw_text:
            return "".join(c for c in self.children if isinstance(c, str)).strip()
        chunks: list[str] = []

        def walk(cur: Node) -> None:
            for child in cur.children:
                if isinstance(child, str):
                    if child:
                        chunks.append(child)
                else:
                    if child.tag in NON_VISIBLE_TAGS:
                        continue
                    if child.tag == "br":
                        chunks.append(" ")
                    else:
                        walk(child)

        walk(self)
        return _join_spaced_chunks(chunks)

    def readable_text(self, prose_only: bool = False) -> str:
        """Clean human-readable text preserving blocks, ``<pre><code>``, lists, and tables."""
        if self.tag == "pre":
            return _extract_pre_text(self)
        if self.tag == "table":
            return _format_table_readable(self)

        parts: list[str] = []
        placeholders: list[str] = []

        def append_inline(value: str, *, after_element: bool) -> None:
            collapsed = _WHITESPACE_RE.sub(" ", value)
            if not collapsed:
                return
            if not parts:
                stripped = collapsed.lstrip()
                if stripped:
                    parts.append(stripped)
                return
            prev = parts[-1]
            if prev.endswith("\n") or prev.endswith(" "):
                if collapsed.startswith(" "):
                    collapsed = collapsed[1:]
                if collapsed:
                    parts.append(collapsed)
                return
            if collapsed.startswith(" "):
                parts.append(collapsed)
                return
            if after_element:
                first_ch = collapsed[0]
                last_ch = prev[-1]
                if first_ch not in _NO_SPACE_BEFORE and last_ch not in _NO_SPACE_AFTER:
                    parts.append(" ")
            parts.append(collapsed)

        def walk(cur: Node, *, in_code_inline: bool = False, in_katex_dedup: bool = False) -> None:
            prev_was_element = False
            cur_in_katex_dedup = in_katex_dedup
            if not cur_in_katex_dedup and "katex" in cur.classes():
                # Only suppress duplicate .katex-html when a sibling .katex-mathml/<math> exists.
                cur_in_katex_dedup = cur.find("math") is not None
            for child in cur.children:
                if isinstance(child, str):
                    if not child:
                        continue
                    if not child.strip():
                        # Preserve inter-element whitespace if we already have text.
                        if parts and not parts[-1].endswith((" ", "\n")):
                            parts.append(" ")
                        prev_was_element = False
                        continue
                    append_inline(child, after_element=False)
                    prev_was_element = False
                else:
                    ctag = child.tag
                    if ctag in NON_VISIBLE_TAGS or (cur_in_katex_dedup and ctag == "annotation"):
                        continue
                    if cur_in_katex_dedup and (
                        "katex-html" in child.classes()
                        or child.get_attr("aria-hidden", "").lower() == "true"
                    ):
                        continue
                    if ctag == "br":
                        parts.append("\n")
                        prev_was_element = False
                        continue
                    if prose_only and ctag in ("pre", "table"):
                        parts.append("\n\n")
                        continue
                    if ctag == "pre":
                        pre_txt = _extract_pre_text(child)
                        if pre_txt:
                            idx = len(placeholders)
                            placeholders.append(pre_txt)
                            parts.append(f"\n\n\x00{idx}\x00\n\n")
                        prev_was_element = False
                        continue
                    if ctag == "table":
                        tbl_txt = _format_table_readable(child)
                        if tbl_txt:
                            idx = len(placeholders)
                            placeholders.append(tbl_txt)
                            parts.append(f"\n\n\x00{idx}\x00\n\n")
                        prev_was_element = False
                        continue
                    if ctag == "li":
                        if parts and not parts[-1].endswith("\n"):
                            parts.append("\n")
                        walk(child, in_code_inline=in_code_inline, in_katex_dedup=cur_in_katex_dedup)
                        if parts and not parts[-1].endswith("\n"):
                            parts.append("\n")
                        prev_was_element = False
                        continue
                    if ctag in _READABLE_PARA_BLOCKS:
                        parts.append("\n\n")
                        walk(child, in_code_inline=in_code_inline, in_katex_dedup=cur_in_katex_dedup)
                        parts.append("\n\n")
                        prev_was_element = False
                        continue

                    # Inline element (e.g., <span>, <a>, <em>, <strong>, <code>, <time>).
                    child_in_code = in_code_inline or ctag in CODE_TAGS
                    # Insert space between two adjacent inline sibling elements when outside <code>.
                    before_len = len(parts)
                    if (
                        prev_was_element
                        and not child_in_code
                        and parts
                        and not parts[-1].endswith((" ", "\n"))
                    ):
                        # Peek whether this child starts with tight closing punctuation.
                        first_text = _first_visible_char(child)
                        if first_text is not None:
                            if (
                                first_text not in _NO_SPACE_BEFORE
                                and parts[-1][-1] not in _NO_SPACE_AFTER
                            ):
                                parts.append(" ")
                    walk(child, in_code_inline=child_in_code, in_katex_dedup=cur_in_katex_dedup)
                    if len(parts) > before_len:
                        prev_was_element = True

        walk(self, in_code_inline=self.tag in CODE_TAGS)
        text = "".join(parts)
        text = re.sub(r"[ \t]*\n[ \t]*", "\n", text)
        text = re.sub(r"\n{3,}", "\n\n", text).strip()
        if placeholders:
            text = re.sub(
                r"\x00(\d+)\x00",
                lambda m: placeholders[int(m.group(1))],
                text,
            )
        return text


def _first_visible_char(node: Node) -> str | None:
    """Return the first non-whitespace visible character inside ``node``, if any."""
    for child in node.children:
        if isinstance(child, str):
            s = child.lstrip()
            if s:
                return s[0]
        else:
            if child.tag in NON_VISIBLE_TAGS or child.tag == "br":
                continue
            ch = _first_visible_char(child)
            if ch is not None:
                return ch
    return None


class _HTML5TreeBuilder(HTMLParser):
    """Zero-dependency HTML5-aware DOM tree builder on top of stdlib HTMLParser."""

    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.root = Node(node_id=0, tag="#document", depth=0)
        self._stack: list[Node] = [self.root]
        self._next_id = 1

    def _auto_close(self, target_tags: frozenset[str], barriers: frozenset[str]) -> None:
        stack = self._stack
        for idx in range(len(stack) - 1, 0, -1):
            t = stack[idx].tag
            if t in target_tags:
                del stack[idx:]
                return
            if t in barriers:
                return

    def _apply_implicit_closes(self, tag: str) -> None:
        if tag in P_CLOSING_TAGS:
            self._auto_close(_P_SET, _P_SCOPE_BARRIERS)
        if tag == "li":
            self._auto_close(_LI_SET, _LI_SCOPE_BARRIERS)
        elif tag in ("dt", "dd"):
            self._auto_close(_DT_DD_SET, _DL_SCOPE_BARRIERS)
        elif tag == "tr":
            self._auto_close(_TR_SET, _TR_SCOPE_BARRIERS)
        elif tag in ("td", "th"):
            self._auto_close(_TD_TH_SET, _CELL_SCOPE_BARRIERS)
        elif tag in ("thead", "tbody", "tfoot"):
            self._auto_close(_TSECTION_SET, _TSECTION_SCOPE_BARRIERS)
        elif tag == "option":
            self._auto_close(_OPTION_SET, _OPTION_SCOPE_BARRIERS)
        elif tag == "optgroup":
            self._auto_close(_OPTGROUP_SET, _OPTGROUP_SCOPE_BARRIERS)
        elif tag == "body":
            self._auto_close(_HEAD_SET, _ROOT_BARRIERS)

    def _create_node(
        self, tag: str, attrs: list[tuple[str, str | None]], *, push: bool
    ) -> None:
        self._apply_implicit_closes(tag)
        parent = self._stack[-1]
        attr_dict: dict[str, str] = {}
        for k, v in attrs:
            lk = k.lower()
            if lk not in attr_dict:
                attr_dict[lk] = "" if v is None else v
        node = Node(
            node_id=self._next_id,
            tag=tag,
            attrs=attr_dict,
            parent=parent,
            is_raw_text=tag in RAW_TEXT_TAGS,
            depth=parent.depth + 1,
        )
        self._next_id += 1
        parent.children.append(node)
        if push and tag not in VOID_ELEMENTS:
            self._stack.append(node)

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        self._create_node(tag.lower(), attrs, push=True)

    def handle_startendtag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        self._create_node(tag.lower(), attrs, push=False)

    def handle_endtag(self, tag: str) -> None:
        ltag = tag.lower()
        if ltag in VOID_ELEMENTS:
            return
        stack = self._stack
        is_root_or_table = ltag in _ENDTAG_BARRIERS or ltag in _TABLE_STRUCTURE_TAGS
        for idx in range(len(stack) - 1, 0, -1):
            cur_tag = stack[idx].tag
            if cur_tag == ltag:
                del stack[idx:]
                return
            if not is_root_or_table and cur_tag in _ENDTAG_BARRIERS:
                return
            if cur_tag in ("html", "body") and ltag not in ("html", "body"):
                return

    def handle_data(self, data: str) -> None:
        if not data:
            return
        children = self._stack[-1].children
        if children and isinstance(children[-1], str):
            children[-1] += data
        else:
            children.append(data)

    def handle_comment(self, data: str) -> None:
        # Deliberately ignore HTML comments so they never leak into visible text.
        return


_P_SET = frozenset({"p"})
_LI_SET = frozenset({"li"})
_DT_DD_SET = frozenset({"dt", "dd"})
_TR_SET = frozenset({"tr"})
_TD_TH_SET = frozenset({"td", "th"})
_TSECTION_SET = frozenset({"thead", "tbody", "tfoot"})
_OPTION_SET = frozenset({"option"})
_OPTGROUP_SET = frozenset({"optgroup"})
_HEAD_SET = frozenset({"head"})
_ROOT_BARRIERS = frozenset({"#document", "html"})


def annotate_tree(root: Node) -> None:
    """Populate ``node.context`` on every element in ``root`` in a single O(N) pass."""
    class_cache: dict[tuple[str, bool], tuple[frozenset[str], frozenset[str], bool]] = {}
    stack: list[tuple[Node, NodeContext]] = [(root, _EMPTY_CONTEXT)]
    while stack:
        node, parent_ctx = stack.pop()
        ctx = (
            _EMPTY_CONTEXT
            if node.tag == "#document"
            else _compute_element_context(node, parent_ctx, class_cache)
        )
        node.context = ctx
        for child in reversed(node.children):
            if isinstance(child, Node):
                stack.append((child, ctx))


def parse_html(html: str) -> Node:
    """Parse an HTML string into an annotated DOM :class:`Node` tree."""
    builder = _HTML5TreeBuilder()
    builder.feed(html)
    builder.close()
    annotate_tree(builder.root)
    return builder.root


@dataclass(slots=True)
class AtomicBlock:
    """A single non-overlapping leaf block partitioned from ``<body>``."""

    block_id: int
    element: Node
    nodes: tuple[Node | str, ...]
    tag: str
    text: str
    raw_text: str
    word_count: int
    char_count: int
    link_count: int
    link_word_count: int
    context: NodeContext
    ancestor_tags: tuple[str, ...]
    ancestor_classes: tuple[str, ...]
    dom_depth: int
    is_hidden: bool


def _collect_ancestor_info(node: Node) -> tuple[tuple[str, ...], tuple[str, ...], bool]:
    """Return ``(ancestor_tags, ancestor_classes, has_link_ancestor)`` for ``node``."""
    tags: list[str] = []
    seen_classes: dict[str, None] = {}
    in_link = node.tag == "a"

    # Include self classes first, then walk ancestors up to (excluding) html/#document.
    if node.tag not in {"#document", "html", "body"}:
        for cls in node.classes():
            seen_classes[cls] = None

    cur = node.parent
    while cur is not None and cur.tag != "#document":
        tags.append(cur.tag)
        if cur.tag == "a":
            in_link = True
        if cur.tag not in {"html", "body"}:
            for cls in cur.classes():
                seen_classes[cls] = None
        cur = cur.parent

    return tuple(tags), tuple(seen_classes.keys()), in_link


def _count_links_in_items(
    items: tuple[Node | str, ...], *, in_link_ancestor: bool, total_words: int
) -> tuple[int, int]:
    """Return ``(link_count, link_word_count)`` for a block's items."""
    link_count = 0
    link_words = 0

    def walk(cur: Node, inside_a: bool) -> None:
        nonlocal link_count, link_words
        if cur.tag in NON_VISIBLE_TAGS:
            return
        if cur.tag == "a":
            link_count += 1
            if not inside_a:
                link_words += len(cur.spaced_text().split())
            # Still walk descendants in case of unusual nested markup, marking inside_a=True.
            for child in cur.children:
                if isinstance(child, Node):
                    walk(child, True)
            return
        for child in cur.children:
            if isinstance(child, Node):
                walk(child, inside_a)

    for item in items:
        if isinstance(item, Node):
            walk(item, in_link_ancestor)

    if in_link_ancestor:
        link_count = max(link_count, 1)
        link_words = total_words
    elif link_words > total_words:
        link_words = total_words
    return link_count, link_words


def _format_inline_run(items: list[Node | str]) -> tuple[str, str]:
    """Return ``(clean_text, raw_text)`` for a contiguous inline run."""
    # Clean readable text with smart spacing across sibling inline elements.
    parts: list[str] = []
    raw_parts: list[str] = []
    prev_was_element = False

    def collect_raw(cur: Node) -> None:
        for ch in cur.children:
            if isinstance(ch, str):
                raw_parts.append(ch)
            elif ch.tag == "br":
                raw_parts.append("\n")
            elif ch.tag not in NON_VISIBLE_TAGS:
                collect_raw(ch)

    for item in items:
        if isinstance(item, str):
            raw_parts.append(item)
            if not item.strip():
                if parts and not parts[-1].endswith((" ", "\n")):
                    parts.append(" ")
                prev_was_element = False
                continue
            collapsed = _WHITESPACE_RE.sub(" ", item)
            if not parts:
                stripped = collapsed.lstrip()
                if stripped:
                    parts.append(stripped)
            else:
                prev = parts[-1]
                if prev.endswith((" ", "\n")):
                    if collapsed.startswith(" "):
                        collapsed = collapsed[1:]
                    if collapsed:
                        parts.append(collapsed)
                else:
                    parts.append(collapsed)
            prev_was_element = False
        else:
            if item.tag in NON_VISIBLE_TAGS:
                continue
            if item.tag == "br":
                raw_parts.append("\n")
                parts.append("\n")
                prev_was_element = False
                continue
            collect_raw(item)
            sub = item.readable_text()
            if not sub:
                continue
            if prev_was_element and parts and not parts[-1].endswith((" ", "\n")):
                first_ch = sub[0]
                last_ch = parts[-1][-1]
                if first_ch not in _NO_SPACE_BEFORE and last_ch not in _NO_SPACE_AFTER:
                    parts.append(" ")
            parts.append(sub)
            prev_was_element = True

    clean = "".join(parts)
    clean = re.sub(r"[ \t]*\n[ \t]*", "\n", clean)
    clean = re.sub(r"\n{3,}", "\n\n", clean).strip()
    return clean, "".join(raw_parts)


def _trim_inline_items(items: list[Node | str]) -> tuple[Node | str, ...]:
    """Drop leading/trailing whitespace-only strings and non-visible nodes from an inline run."""
    filtered: list[Node | str] = []
    for item in items:
        if isinstance(item, Node) and item.tag in NON_VISIBLE_TAGS:
            continue
        filtered.append(item)
    while filtered and isinstance(filtered[0], str) and not filtered[0].strip():
        filtered.pop(0)
    while filtered and isinstance(filtered[-1], str) and not filtered[-1].strip():
        filtered.pop()
    return tuple(filtered)


def _effective_block_context(
    primary: Node, items: tuple[Node | str, ...]
) -> NodeContext:
    """Compute the tightest NodeContext shared by ALL visible text leaves in ``items``.

    Because NodeContext inherits top-down, intersecting contexts across every
    non-empty visible text leaf in a leaf block refines flags like ``is_sr_only``,
    ``is_hidden``, ``in_button``, ``in_code``, and ``extraction_class_flags`` when
    100% of a block's visible text lives inside a narrower inline wrapper
    (e.g. ``<header><span class="sr-only">Skip</span></header>`` or
    ``<div><button>Copy</button></div>``).
    """
    base_ctx = primary.context
    # Fast path: single element with no element children at all.
    if len(items) == 1 and items[0] is primary:
        if not any(isinstance(c, Node) for c in primary.children):
            return base_ctx

    leaf_contexts: list[NodeContext] = []

    def collect(cur: Node) -> None:
        for ch in cur.children:
            if isinstance(ch, str):
                if ch.strip():
                    leaf_contexts.append(cur.context)
            elif ch.tag not in NON_VISIBLE_TAGS:
                collect(ch)

    for item in items:
        if isinstance(item, str):
            if item.strip():
                leaf_contexts.append(base_ctx)
        elif item.tag not in NON_VISIBLE_TAGS:
            collect(item)

    if not leaf_contexts:
        return base_ctx

    first = leaf_contexts[0]
    if len(leaf_contexts) == 1:
        return first

    # If every leaf already shares the exact same context object, return immediately.
    if all(c is first for c in leaf_contexts):
        return first

    in_nav = all(c.in_nav for c in leaf_contexts)
    in_footer = all(c.in_footer for c in leaf_contexts)
    in_aside = all(c.in_aside for c in leaf_contexts)
    in_header = all(c.in_header for c in leaf_contexts)
    in_main = all(c.in_main for c in leaf_contexts)
    in_article = all(c.in_article for c in leaf_contexts)
    in_form = all(c.in_form for c in leaf_contexts)
    in_code = all(c.in_code for c in leaf_contexts)
    in_button = all(c.in_button for c in leaf_contexts)
    is_hidden = all(c.is_hidden for c in leaf_contexts)
    is_sr_only = all(c.is_sr_only for c in leaf_contexts)

    chrome_flags = first.chrome_class_flags
    ext_flags = first.extraction_class_flags
    for c in leaf_contexts[1:]:
        if chrome_flags:
            chrome_flags = chrome_flags & c.chrome_class_flags
        if ext_flags:
            ext_flags = ext_flags & c.extraction_class_flags

    if (
        in_nav == base_ctx.in_nav
        and in_footer == base_ctx.in_footer
        and in_aside == base_ctx.in_aside
        and in_header == base_ctx.in_header
        and in_main == base_ctx.in_main
        and in_article == base_ctx.in_article
        and in_form == base_ctx.in_form
        and in_code == base_ctx.in_code
        and in_button == base_ctx.in_button
        and is_hidden == base_ctx.is_hidden
        and is_sr_only == base_ctx.is_sr_only
        and chrome_flags == base_ctx.chrome_class_flags
        and ext_flags == base_ctx.extraction_class_flags
    ):
        return base_ctx

    return NodeContext(
        in_nav=in_nav,
        in_footer=in_footer,
        in_aside=in_aside,
        in_header=in_header,
        in_main=in_main,
        in_article=in_article,
        in_form=in_form,
        in_code=in_code,
        in_button=in_button,
        is_hidden=is_hidden,
        is_sr_only=is_sr_only,
        chrome_class_flags=chrome_flags,
        extraction_class_flags=ext_flags,
    )


def extract_blocks(root: Node) -> list[AtomicBlock]:
    """Partition ``<body>`` (or ``root`` if fragment) into non-overlapping leaf blocks.

    Guarantees that every visible word inside ``<body>`` (outside
    :data:`NON_VISIBLE_TAGS`) appears in **exactly one** :class:`AtomicBlock`.
    """
    # Locate top-level body node(s); exclude nested <body> inside another <body>
    # (seen on malformed pages like code.blender.org and kogan-002).
    bodies = [
        el
        for el in root.iter_elements(skip_tags=NON_VISIBLE_TAGS)
        if el.tag == "body" and not any(a.tag == "body" for a in el.ancestors())
    ]
    roots = bodies if bodies else [root]

    # Precompute bottom-up structural sets in a single O(N) post-order pass:
    # - has_block_desc: node_ids that contain at least one visible descendant in BLOCK_TAGS
    # - layout_tables: table node_ids that contain article/main/h1/nav descendants
    from eng_universe.extraction.v2.dates import MONTH_MAP

    has_block_desc: set[int] = set()
    layout_tables: set[int] = set()
    prose_rows: set[int] = set()

    for start in roots:
        post_order: list[Node] = []
        visit_stack: list[Node] = [start]
        while visit_stack:
            cur = visit_stack.pop()
            if cur.tag != "#document" and cur.tag in NON_VISIBLE_TAGS:
                continue
            post_order.append(cur)
            for child in cur.children:
                if isinstance(child, Node):
                    visit_stack.append(child)

        has_layout_marker: set[int] = set()
        for cur in reversed(post_order):
            cid = cur.node_id
            child_has_block = False
            child_has_layout = False
            for child in cur.children:
                if not isinstance(child, Node) or child.tag in NON_VISIBLE_TAGS:
                    continue
                if child.tag in BLOCK_TAGS or child.node_id in has_block_desc:
                    child_has_block = True
                if child.tag in LAYOUT_TABLE_MARKERS or child.node_id in has_layout_marker:
                    child_has_layout = True
            # Malformed tables can swallow the remaining post in a non-cell subtree.
            if cur.tag == "table" and any(
                isinstance(c, Node)
                and c.tag in ("div", "section")
                and c.node_id in has_block_desc
                for c in cur.children
            ):
                child_has_layout = True
            # Older sites put an entire essay beside a navigation cell. Keep grids
            # and header tables atomic, even when they contain long descriptions.
            if cur.tag == "table" and not child_has_layout:
                rows = _direct_table_rows(cur)
                if len(rows) == 1 and cur.find("th") is None and cur.find("caption") is None:
                    for cell in _direct_row_cells(rows[0]):
                        long_paras = [
                            p
                            for p in cell.readable_text(prose_only=True).split("\n\n")
                            if len(p) >= 100
                        ]
                        if len(long_paras) >= 3:
                            prose_rows.add(rows[0].node_id)
                            child_has_layout = True
                            break
            if child_has_block:
                has_block_desc.add(cid)
            if child_has_layout:
                has_layout_marker.add(cid)
                if cur.tag == "table":
                    layout_tables.add(cid)

    blocks: list[AtomicBlock] = []

    def emit_element_block(
        node: Node,
        items: tuple[Node | str, ...] | None = None,
        tag: str | None = None,
        clean: str | None = None,
        raw: str | None = None,
    ) -> None:
        eff_clean = node.readable_text() if clean is None else clean
        if not eff_clean:
            return
        eff_raw = node.raw_text() if raw is None else raw
        eff_items = (node,) if items is None else items
        eff_tag = node.tag if tag is None else tag
        words = eff_clean.split()
        word_count = len(words)
        ancestor_tags, ancestor_classes, in_link = _collect_ancestor_info(node)
        link_count, link_word_count = _count_links_in_items(
            eff_items, in_link_ancestor=in_link, total_words=word_count
        )
        ctx = _effective_block_context(node, eff_items)
        blocks.append(
            AtomicBlock(
                block_id=len(blocks),
                element=node,
                nodes=eff_items,
                tag=eff_tag,
                text=eff_clean,
                raw_text=eff_raw,
                word_count=word_count,
                char_count=len(eff_clean),
                link_count=link_count,
                link_word_count=link_word_count,
                context=ctx,
                ancestor_tags=ancestor_tags,
                ancestor_classes=ancestor_classes,
                dom_depth=node.depth,
                is_hidden=ctx.is_hidden,
            )
        )

    def flush_inline(container: Node, pending: list[Node | str], prose: bool = False) -> None:
        if not pending:
            return
        trimmed = _trim_inline_items(pending)
        pending.clear()
        if not trimmed:
            return
        clean, raw = _format_inline_run(list(trimmed))
        if not clean:
            return
        if len(trimmed) == 1 and isinstance(trimmed[0], Node):
            primary = trimmed[0]
        else:
            primary = container
        if prose:
            # Skip a standalone month/year dateline without inventing a day.
            dm = re.match(r"^(\S+) \d{4}$", clean)
            if dm and dm.group(1).lower() in MONTH_MAP:
                return
        emit_element_block(primary, trimmed, "p" if prose else "#inline", clean, raw)

    def walk(node: Node, prose: bool = False) -> None:
        tag = node.tag
        if tag == "td" and node.parent is not None and node.parent.node_id in prose_rows:
            # Ignore link-only navigation cells next to the essay.
            words = len(node.spaced_text().split())
            if words and _count_links_in_items((node,), in_link_ancestor=False, total_words=words)[1] >= words:
                return
            prose = True
        if tag != "#document" and tag in NON_VISIBLE_TAGS:
            return

        # Atomic stop tags.
        if tag in ATOMIC_STOP_TAGS:
            emit_element_block(node)
            return
        if tag == "table" and node.node_id not in layout_tables:
            # Small linked callouts embedded in a prose cell can precede the story.
            if (
                prose
                and node.find("a") is not None
                and node.find("img") is not None
                and len(_direct_table_rows(node)) == 1
                and len(node.spaced_text()) < 100
            ):
                return
            emit_element_block(node)
            return

        # Any leaf block container (other than <body>/#document) with no block descendants.
        if not prose and tag in BLOCK_TAGS and tag != "body" and node.node_id not in has_block_desc:
            emit_element_block(node)
            return

        # Container with block descendants (or <body>/#document): walk children and
        # flush contiguous inline runs between block children.
        pending: list[Node | str] = []
        br = False
        for child in node.children:
            if prose:
                if br and isinstance(child, str) and not child.strip():
                    continue
                if isinstance(child, Node) and child.tag == "br" and br:
                    flush_inline(node, pending, True)
                    br = False
                    continue
                br = isinstance(child, Node) and child.tag == "br"
            if isinstance(child, str):
                pending.append(child)
                continue
            ctag = child.tag
            if ctag in NON_VISIBLE_TAGS:
                continue
            if (
                ctag in BLOCK_TAGS
                or child.node_id in has_block_desc
                or (prose and ctag == "font" and child.find("br") is not None)
            ):
                flush_inline(node, pending, prose)
                walk(child, prose)
            else:
                pending.append(child)
        flush_inline(node, pending, prose)

    for start in roots:
        walk(start)

    return blocks
