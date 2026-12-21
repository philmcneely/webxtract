"""Fast, zero-PyTorch candidate harvesting and feature extraction for V2 models.

Provides self-contained, high-recall candidate and block feature extractors for
all four V2 semantic extraction tasks:

1. :func:`extract_body_features` -> :class:`BodyInputs` (atomic blocks + page features)
2. :func:`extract_title_candidates` -> :class:`TitleInputs`
3. :func:`extract_date_candidates` -> :class:`DateInputs`
4. :func:`extract_author_candidates` -> :class:`AuthorInputs`

Every function relies exclusively on Python stdlib + NumPy + the V2 core modules
(:mod:`html_tree`, :mod:`metadata`, :mod:`dates`, :mod:`author_text`,
:mod:`text_hash`) so the entire feature pipeline is fast (< 15 ms/page) and
straightforward to port bit-for-bit to JavaScript.
"""

from __future__ import annotations

import bisect
import datetime as dt
import math
import re
import unicodedata
from collections import Counter
from collections.abc import Iterable, Sequence
from dataclasses import dataclass
from urllib.parse import unquote, urlparse

import numpy as np

from eng_universe.extraction.v2.author_text import (
    CleanedAuthorSpan,
    clean_author_span,
    is_org_like_name,
    normalize_author_key,
)
from eng_universe.extraction.v2.dates import (
    ParsedDate,
    extract_date_from_element,
    extract_date_mentions_from_text,
    parse_date_string,
)
from eng_universe.extraction.v2.html_tree import (
    BLOCK_TAGS,
    CODE_TAGS,
    HEADING_TAGS,
    NON_VISIBLE_TAGS,
    AtomicBlock,
    Node,
)
from eng_universe.extraction.v2.metadata import PageMetadata, strip_site_name
from eng_universe.extraction.v2.text_hash import hash_text_batch, hash_text_tokens, hash_tokens

__all__ = [
    "AUTHOR_CONTEXT_BUCKETS",
    "AUTHOR_FEATURE_DIM",
    "AUTHOR_FEATURE_NAMES",
    "AUTHOR_NAME_BUCKETS",
    "AUTHOR_TOKEN_LEN",
    "AuthorCandidate",
    "AuthorInputs",
    "BODY_FEATURE_DIM",
    "BODY_FEATURE_NAMES",
    "BODY_TEXT_BUCKETS",
    "BODY_TOKEN_LEN",
    "BodyInputs",
    "DATE_CONTEXT_BUCKETS",
    "DATE_FEATURE_DIM",
    "DATE_FEATURE_NAMES",
    "DATE_TOKEN_LEN",
    "DateCandidate",
    "DateInputs",
    "MAX_AUTHOR_CANDIDATES",
    "MAX_DATE_CANDIDATES",
    "MAX_TITLE_CANDIDATES",
    "PAGE_FEATURE_DIM",
    "PAGE_FEATURE_NAMES",
    "PageContext",
    "TITLE_FEATURE_DIM",
    "TITLE_FEATURE_NAMES",
    "TITLE_TEXT_BUCKETS",
    "TITLE_TOKEN_LEN",
    "TitleCandidate",
    "TitleInputs",
    "build_page_context",
    "extract_author_candidates",
    "extract_body_features",
    "extract_date_candidates",
    "extract_title_candidates",
    "text_similarity_features",
    "token_f1",
    "url_slug_tokens",
]

# ---------------------------------------------------------------------------
# Hash bucket & token length constants (shared by Python training & JS runtime)
# ---------------------------------------------------------------------------

BODY_TEXT_BUCKETS = 4096
BODY_TOKEN_LEN = 16

TITLE_TEXT_BUCKETS = 2048
TITLE_TOKEN_LEN = 16
MAX_TITLE_CANDIDATES = 64

DATE_CONTEXT_BUCKETS = 2048
DATE_TOKEN_LEN = 16
MAX_DATE_CANDIDATES = 64

AUTHOR_NAME_BUCKETS = 4096
AUTHOR_CONTEXT_BUCKETS = 4096
AUTHOR_TOKEN_LEN = 16
MAX_AUTHOR_CANDIDATES = 64

# ---------------------------------------------------------------------------
# Ordered feature schemas (model inputs match these indices exactly)
# ---------------------------------------------------------------------------

PAGE_FEATURE_NAMES: tuple[str, ...] = (
    "log_total_words",
    "log_total_blocks",
    "overall_link_word_ratio",
    "prose_block_fraction",
    "log_max_contiguous_prose_words",
    "log_longest_p_words",
    "log_median_p_words",
    "log_num_prose_blocks_ge_20w",
    "log_num_h1",
    "log_num_h2_h3",
    "log_num_article_tags",
    "log_num_time_tags",
    "log_repeated_card_count",
    "card_heading_link_fraction",
    "og_type_is_article",
    "has_jsonld_article",
    "has_jsonld_author",
    "has_jsonld_date",
    "has_meta_pub_date",
    "url_looks_like_listing",
    "log_best_h1_words",
    "first_prose_pos",
    "text_to_link_ratio",
    "p_to_a_ratio",
)
PAGE_FEATURE_DIM = len(PAGE_FEATURE_NAMES)

BODY_FEATURE_NAMES: tuple[str, ...] = (
    # Tag indicators (13)
    "tag_p",
    "tag_h1",
    "tag_h2",
    "tag_h3",
    "tag_h4_6",
    "tag_pre",
    "tag_blockquote",
    "tag_li",
    "tag_table",
    "tag_figcaption",
    "tag_div_section",
    "tag_inline",
    "tag_dt_dd",
    # Length & prose density (11)
    "log_chars",
    "log_words",
    "chars_per_word",
    "log_sentences",
    "punctuation_ratio",
    "digit_ratio",
    "upper_ratio",
    "link_word_fraction",
    "log_link_count",
    "is_single_link",
    "has_code_tag",
    # Soft structural context flags (21)
    "in_article",
    "in_main",
    "in_header",
    "in_footer",
    "in_aside",
    "in_nav",
    "in_form",
    "in_code",
    "in_button",
    "is_hidden",
    "is_sr_only",
    "chrome_nav_menu",
    "chrome_related_promo",
    "chrome_footer_legal",
    "chrome_comment_box",
    "chrome_share_social",
    "chrome_subscribe_form",
    "chrome_bio_author",
    "chrome_pagination",
    "extraction_content",
    "extraction_meta",
    # Position & DOM geometry (6)
    "dom_depth_norm",
    "relative_block_pos",
    "relative_word_pos",
    "dist_from_best_heading_blocks",
    "before_best_heading",
    "is_best_heading_block",
    # Neighbor / local window features (8)
    "prev3_mean_log_words",
    "next3_mean_log_words",
    "prev3_link_density",
    "next3_link_density",
    "prev3_prose_frac",
    "next3_prose_frac",
    "log_same_parent_siblings",
    "in_repeated_card_grid",
    # Metadata & boilerplate cues (9)
    "f1_with_best_title",
    "f1_with_og_title",
    "contains_date_mention",
    "looks_like_byline",
    "looks_like_copyright_or_legal",
    "looks_like_cta_or_subscribe",
    "looks_like_prev_next_nav",
    "looks_like_share_or_tags",
    "is_reading_time_only",
    "in_secondary_post_article",
)
BODY_FEATURE_DIM = len(BODY_FEATURE_NAMES)

TITLE_FEATURE_NAMES: tuple[str, ...] = (
    # Provenance & tag (12)
    "seen_visible",
    "seen_in_head",
    "best_tag_is_h1",
    "best_tag_is_h2",
    "best_tag_is_h3",
    "best_tag_is_other",
    "has_headline_attr",
    "has_title_class",
    "is_first_h1",
    "is_first_heading",
    "is_inside_link",
    "is_link_to_home",
    # Structural context (9)
    "in_header",
    "in_main",
    "in_article",
    "in_nav",
    "in_footer",
    "in_aside",
    "in_related",
    "in_repeated_card",
    "is_hidden",
    # Position & size (6)
    "rel_pos",
    "dom_depth_norm",
    "log_words",
    "log_chars",
    "upper_ratio",
    "ends_with_period_or_punct",
    # Metadata & URL agreement (9)
    "f1_og_title",
    "f1_og_stripped",
    "f1_page_title_stripped",
    "f1_twitter_title",
    "f1_jsonld_headline",
    "f1_url_slug",
    "containment_in_head_title",
    "matches_site_name",
    "is_short_brand_like",
    # Local prose & metadata context (5)
    "log_prose_words_after",
    "log_prose_words_before",
    "before_main_prose",
    "has_byline_or_date_nearby",
    "log_sighting_count",
    # Page context (3)
    "log_num_candidates_on_page",
    "page_link_word_ratio",
    "log_page_max_prose_words",
)
TITLE_FEATURE_DIM = len(TITLE_FEATURE_NAMES)

DATE_FEATURE_NAMES: tuple[str, ...] = (
    # Sighting & attribute provenance (12)
    "log_visible_mentions",
    "in_time_tag",
    "has_datetime_attr",
    "has_data_date_attr",
    "has_itemprop_published",
    "has_itemprop_modified",
    "in_head_meta_pub",
    "in_head_jsonld_pub",
    "in_body_jsonld_pub",
    "in_meta_or_jsonld_mod",
    "jsonld_pub_eq_mod",
    "matches_url_date",
    # Visible DOM context (12)
    "visible_in_article",
    "visible_in_main",
    "visible_in_header",
    "visible_in_footer",
    "visible_in_aside",
    "visible_in_sidebar",
    "visible_in_nav",
    "visible_in_related",
    "visible_in_repeated_card",
    "visible_in_code",
    "visible_in_headline",
    "visible_in_author_elem",
    # Position & layout (6)
    "min_block_dist_to_title_norm",
    "before_title",
    "after_title",
    "before_main_prose",
    "after_main_prose",
    "rel_pos",
    # Linguistic & format cues (10)
    "has_published_cue",
    "has_updated_cue",
    "has_copyright_cue",
    "has_reading_time_cue",
    "has_byline_cue",
    "is_press_dateline",
    "is_ambiguous_numeric",
    "is_epoch_ms",
    "is_textless_time",
    "in_editors_note",
    # Cross-candidate & metadata agreement (6)
    "agrees_with_head_pub_exact",
    "agrees_with_head_pub_1d",
    "has_any_visible_date_on_page",
    "log_total_unique_dates_on_page",
    "is_earliest_date",
    "is_latest_date",
    # Additional context & page stats (6)
    "seen_visible",
    "jsonld_article_matches_page",
    "visible_is_hidden",
    "log_page_time_tag_count",
    "page_link_word_ratio",
    "log_page_max_prose_words",
)
DATE_FEATURE_DIM = len(DATE_FEATURE_NAMES)

AUTHOR_FEATURE_NAMES: tuple[str, ...] = (
    # Visible DOM provenance (14)
    "seen_visible",
    "log_visible_sightings",
    "has_rel_author",
    "has_itemprop_author",
    "has_author_class_or_id",
    "has_byline_class_or_id",
    "has_meta_class_or_id",
    "has_author_href",
    "has_social_profile_href",
    "in_link",
    "in_address_or_dl",
    "in_button",
    "in_heading_tag",
    "in_avatar_or_bio_block",
    # Structured metadata provenance (10)
    "in_jsonld_head",
    "in_jsonld_body",
    "jsonld_is_person",
    "jsonld_is_org",
    "jsonld_has_url",
    "jsonld_article_matches_page",
    "in_meta_author",
    "in_article_author",
    "in_twitter_data",
    "meta_in_head",
    # Cross-source & page-level signals (5)
    "seen_both_visible_and_meta",
    "has_strong_visible_author_on_page",
    "meta_only_while_visible_author_exists",
    "matches_site_name",
    "f1_with_best_title",
    # Structural context of best visible sighting (10)
    "in_article",
    "in_main",
    "in_header",
    "in_footer",
    "in_aside",
    "in_nav",
    "in_related",
    "in_comment",
    "in_repeated_card",
    "is_hidden",
    # Position & proximity (7)
    "rel_pos",
    "dist_to_title_norm",
    "before_title",
    "dist_to_nearest_date_norm",
    "before_main_prose",
    "after_main_prose",
    "near_prose_end",
    # Span cleaning cues (7)
    "had_by_prefix",
    "had_role_suffix",
    "had_embedded_date",
    "had_reading_time",
    "had_handle",
    "had_secondary_credit",
    "is_org_like",
    # Name morphology & peer group (9)
    "word_count_norm",
    "char_count_norm",
    "is_two_to_three_words",
    "is_single_word",
    "all_words_titlecase",
    "has_digit",
    "has_non_ascii_letter",
    "log_group_size",
    "log_num_candidates_on_page",
    # Relative-to-article, secondary-role, UI/CTA, peer-group & explicit-label signals (8)
    "dist_from_prose_start_norm",
    "is_pure_secondary_role_card",
    "is_ui_or_cta_phrase",
    "shares_block_with_strong_author",
    "is_category_or_tag_href",
    "has_explicit_author_label",
    "is_pure_role_or_dept_phrase",
    "has_longer_same_person_on_page",
)
AUTHOR_FEATURE_DIM = len(AUTHOR_FEATURE_NAMES)
AUTHOR_STAGE1_EXTRA_DIM = 10
AUTHOR_STAGE2_FEATURE_DIM = AUTHOR_FEATURE_DIM + AUTHOR_STAGE1_EXTRA_DIM

# ---------------------------------------------------------------------------
# Compiled regexes & lookup sets
# ---------------------------------------------------------------------------

_ALNUM_WORD_RE = re.compile(r"[^\W_]+", re.UNICODE)
_ASCII_ALNUM_WORD_RE = re.compile(r"[a-z0-9]+")
_B_ASCII_ALPHA = b"abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ"
_B_ASCII_UPPER = b"ABCDEFGHIJKLMNOPQRSTUVWXYZ"
_B_DIGITS = b"0123456789"
_B_PUNCT = b""".,;:!?'"()-"""
_SENTENCE_END_RE = re.compile(r"[.!?]+(?:\s|$)")
_HAS_ALPHA_RE = re.compile(r"[^\W\d_]", re.UNICODE)
_FAST_CLEAN_NAME_RE = re.compile(r"^[A-Z][a-z]{1,18}(?: [A-Z][a-z]{1,18}){1,2}$")
_FAST_NAME_SKIP_WORDS: frozenset[str] = frozenset(
    {
        # Prefixes, roles, titles, orgs, months, prose starters, UI phrases
        "a", "about", "accept", "advisor", "advocate", "all", "an", "analyst", "and",
        "app", "apr", "april", "architect", "article", "articles", "as", "assistant",
        "associate", "at", "aug", "august", "author", "authored", "authors", "backend",
        "back", "blog", "building", "business", "by", "center", "centre", "chief",
        "close", "cloud", "co", "colleagues", "comment", "comments", "community",
        "company", "consultant", "contents", "contributor", "contributors", "cookie",
        "cookies", "corp", "corporation", "created", "creator", "data", "dec", "december",
        "deep", "deploying", "designer", "designing", "dev", "developer", "developers",
        "development", "devrel", "director", "distinguished", "dive", "edited", "editor",
        "editorial", "editors", "engineer", "engineering", "engineers", "exploring",
        "extending", "feb", "february", "fellow", "follow", "for", "formatting",
        "foundation", "founder", "from", "frontend", "fullstack", "get", "getting",
        "global", "google", "group", "guest", "guide", "hardware", "head", "help",
        "home", "hours", "how", "in", "inc", "infrastructure", "inside", "institute",
        "intern", "introducing", "investor", "is", "jan", "january", "jul", "july",
        "jun", "june", "lab", "labs", "lead", "learning", "like", "link", "listen",
        "ltd", "machine", "making", "manage", "manager", "mar", "march", "marketing",
        "may", "media", "meet", "member", "menu", "migrating", "min", "mins", "minute",
        "minutes", "modern", "more", "name", "necessary", "news", "newsletter", "newsroom",
        "next", "nov", "november", "oct", "october", "of", "office", "on", "only",
        "operations", "optimizing", "or", "org", "organization", "other", "others",
        "our", "page", "par", "partner", "partners", "partnerships", "payments",
        "people", "platform", "platforms", "podcast", "policy", "post", "posted",
        "posts", "preferences", "presented", "president", "press", "previous",
        "principal", "privacy", "product", "program", "project", "publication",
        "published", "read", "reading", "regional", "reject", "relations", "research",
        "researcher", "rethinking", "reviewed", "reviewer", "running", "sandbox",
        "scaling", "scientist", "search", "security", "senior", "sep", "sept",
        "september", "services", "share", "show", "sign", "software", "solutions",
        "specialist", "staff", "start", "story", "stripe", "studio", "studios",
        "subscribe", "support", "systems", "table", "team", "teams", "tech",
        "technical", "technologies", "technologist", "terms", "testing", "the",
        "this", "to", "understanding", "university", "updated", "using", "ventures",
        "vice", "view", "was", "we", "what", "when", "where", "who", "why", "with",
        "working", "works", "workspace", "writer", "writers", "writing", "written",
        "you", "your",
    }
)
_UI_BUTTON_NOISE_RE = re.compile(
    r"(?i)^(?:\d+\s*(?:followers?|following|claps?|likes?|comments?|views?|replies?|min(?:ute)?s?)|"
    r"get\s+app|follow(?:\s+publication)?|listen|save|bookmark|copy(?:\s+code|\s+link)?|"
    r"accept(?:\s+all)?|reject(?:\s+all)?|decline|only\s+necessary|manage\s+preferences|"
    r"cookie\s+settings|your\s+privacy|got\s+it|ok|dismiss|show\s+more|load\s+more|"
    r"view\s+sandbox|expand|collapse|play|pause|mute|unmute|opens\s+in\s+a\s+new\s+window.*)$"
)
_CHROME_MODAL_COOKIE_SET = frozenset({"cookie", "consent", "modal", "popup", "overlay", "toast", "backdrop", "lightbox"})
_TRAILING_DECORATIVE_GLYPH_RE = re.compile(r"(?:\s*[¬¶§🔗]+|\s+#)\s*$")
_TRAILING_HEX_ID_RE = re.compile(r"-[0-9a-f]{8,}$", re.IGNORECASE)
_URL_EXT_RE = re.compile(r"\.(?:html?|php|aspx?|jsp|md|xml|cfm)$", re.IGNORECASE)

# Fast sound prefilter covering all 10 date formats in dates.py.
_DATE_PREFILTER_RE = re.compile(
    r"199\d|20[0-3]\d|\d{1,2}[/.\s-]\d{1,2}[/.\s-]\d{2}(?!\d)"
)

# URL date patterns: /YYYY/MM/DD/ or YYYY-MM-DD in URL path.
_URL_DATE_SLASH_RE = re.compile(
    r"(?:^|/)(?P<y>199\d|20[0-3]\d)[/-](?P<m>0?[1-9]|1[0-2])[/-](?P<d>0?[1-9]|[12]\d|3[01])(?:/|$|[?#._-])"
)
_URL_DATE_DASH_RE = re.compile(
    r"(?<!\d)(?P<y>199\d|20[0-3]\d)-(?P<m>0[1-9]|1[0-2])-(?P<d>0[1-9]|[12]\d|3[01])(?!\d)"
)
_URL_LISTING_RE = re.compile(
    r"(?i)^/(?:blog|news|articles?|posts?|engineering|tech|stories|insights|updates|"
    r"category(?:/[^/]+)?|categories(?:/[^/]+)?|tags?(?:/[^/]+)?|topics?(?:/[^/]+)?|"
    r"authors?(?:/[^/]+)?|archive(?:/\d{4}(?:/\d{2})?)?|page/\d+|search|index(?:\.html?)?)?/?$"
)
_URL_PAGE_QUERY_RE = re.compile(r"(?:^|&)page=\d+", re.IGNORECASE)

# Boilerplate & linguistic cue patterns.
_BYLINE_TEXT_RE = re.compile(
    r"(?i)(?:^\s*(?:by\s*:?|written\s+by|authored\s+by|co-authored\s+by|posted\s+by|"
    r"published\s+by|authors?\s*:|contributors?\s*:|about\s+the\s+authors?|par\s+)|"
    r"\b(?:written\s+by|authored\s+by|co-authored\s+by|posted\s+by|about\s+the\s+authors?)\b)"
)
_STRONG_BYLINE_ANYWHERE_RE = re.compile(
    r"(?i)(?:^\s*(?:by|par)\s+[^\W\d_]|"
    r"\b(?:written\s+by|authored\s+by|co-authored\s+by|posted\s+by|published\s+by|"
    r"about\s+the\s+authors?|authors?\s*:|contributors?\s*:)\b)"
)
_COPYRIGHT_LEGAL_RE = re.compile(
    r"(?i)(?:©|\bcopyright\b|\ball\s+rights\s+reserved\b|\bprivacy\s+policy\b|"
    r"\bterms\s+of\s+(?:service|use)\b|\bcookie\s+(?:policy|settings|preferences)\b)"
)
_CTA_SUBSCRIBE_RE = re.compile(
    r"(?i)\b(?:subscribe|sign\s+up|newsletter|get\s+notified|join\s+our|follow\s+us|"
    r"download\s+(?:now|the)|try\s+(?:for\s+)?free|book\s+a\s+demo|start\s+(?:a\s+)?free\s+trial|"
    r"leave\s+a\s+(?:comment|reply)|get\s+started\s+for\s+free|request\s+a\s+demo)\b"
)
_PREV_NEXT_NAV_RE = re.compile(
    r"(?i)\b(?:previous\s+(?:article|post|story)|next\s+(?:article|post|story)|"
    r"older\s+posts?|newer\s+posts?|back\s+to\s+(?:blog|all|top|home)|"
    r"read\s+more|continue\s+reading|related\s+(?:articles?|posts?|stories)|"
    r"recommended\s+(?:for\s+you|reading|posts?)|more\s+from|you\s+might\s+also\s+like)\b"
)
_SHARE_TAGS_RE = re.compile(
    r"(?i)\b(?:share\s+(?:this|on|via)|copy\s+link|tags?\s*:|categories\s*:|"
    r"filed\s+under|posted\s+in|topics?\s*:|tweet\s+this)\b"
)
_READING_TIME_ONLY_RE = re.compile(
    r"^\s*(?:est\.?\s*)?(?:an?|\d+)\s*(?:min(?:ute)?s?|hrs?|hours?)(?:\s+(?:to\s+)?read(?:ing)?)?\s*$",
    re.IGNORECASE,
)
_EDITORS_NOTE_RE = re.compile(
    r"(?i)\b(?:editor'?s?\s+note|update\s*:|correction\s*:|errata|"
    r"originally\s+published|first\s+published|republished|note\s*:)\b"
)
_DATE_BYLINE_CUE_RE = re.compile(
    r"(?i)\b(?:by|written\s+by|authored\s+by|posted\s+by|author|par)\b"
)

# Heading embedded-metadata child filter (e.g., blog.sensible.io <span class="time"> inside <h1>).
_HEADING_META_CHILD_RE = re.compile(
    r"(?i)\b(?:time|date|datetime|publish(?:ed)?|timestamp|author|byline|"
    r"reading[-_]?time|meta|sr[-_]?only|visually[-_]?hidden|permalink|anchor)\b"
)
_TITLE_CLASS_RE = re.compile(
    r"(?i)(?:^|[\s_-])(?:title|headline|heading)(?:$|[\s_-])"
)
_HEADLINE_CLASS_RE = re.compile(
    r"(?i)\b(?:headline|post[-_]?title|entry[-_]?title|article[-_]?title|"
    r"blog[-_]?title|story[-_]?title|hero[-_]?title|page[-_]?title)\b"
)
_HOME_HREF_RE = re.compile(
    r"^(?:/|/index(?:\.html?)?|/blog/?|/home/?|https?://[^/]+/?)$",
    re.IGNORECASE,
)

# Author harvesting patterns.
# Use alpha-boundaries (?<![A-Za-z]) so CSS modules like `styles__5SSWiq__author` match!
_AUTHOR_STRONG_ATTR_RE = re.compile(
    r"(?i)(?<![a-z])(?:authors?|byline|by[-_]?line|contributors?|writers?|coauthors?)(?![a-z])"
)
_AUTHOR_WEAK_ATTR_RE = re.compile(
    r"(?i)(?<![a-z])(?:avatar|profile|bio|credit|credits|post[-_]?meta|entry[-_]?meta|"
    r"article[-_]?meta|blog[-_]?meta|meta[-_]?info|hero[-_]?meta|story[-_]?meta|"
    r"speaker|presenter|team[-_]?member|posted[-_]?by|written[-_]?by)(?![a-z])"
)
_SECONDARY_ROLE_CARD_RE = re.compile(
    r"(?i)\b(?:tech(?:nical)?\s+editor|copy\s+editor|managing\s+editor|"
    r"reviewed\s+by|edited\s+by|illustrator|photographer|proofreader)\b"
)
_UI_CTA_NAME_RE = re.compile(
    r"(?i)(?:^(?:try|use|get|sign|start|learn|view|book|read|watch|explore|feature|features|"
    r"previous|next|older|newer|subscribe|contact|privacy|terms|copyright|about|of|for|"
    r"hire|demo|copy|download|request|schedule|join|share|tweet|email|print|comment|"
    r"comments|reply|follow|like|related|best|the\s+co-?author)\s+|"
    r"^(?:post|posted|shared)\s+on\s+|"
    r"\b(?:inc|llc|ltd|corp|corporation|brands)\.?$)"
)
_PURE_ROLE_DEPT_WORDS: frozenset[str] = frozenset(
    {
        "the", "of", "and", "for", "in", "at", "a", "an",
        "author", "authors", "co-author", "coauthor", "contributor", "contributors",
        "customer", "content", "marketing", "general", "development", "developer",
        "geodata", "specialist", "specialists", "related", "tag", "tags", "topic", "topics",
        "category", "categories", "best", "practice", "practices", "code", "coding",
        "software", "engineer", "engineering", "product", "design", "designer",
        "data", "science", "scientist", "security", "cloud", "operations", "platform",
        "systems", "support", "sales", "strategy", "analytics", "management", "manager",
        "director", "lead", "senior", "staff", "principal", "research", "researcher",
        "technical", "writer", "editor", "editorial", "communications", "community",
        "solutions", "architect", "infrastructure", "frontend", "backend", "mobile",
        "machine", "learning", "artificial", "intelligence", "hack", "day", "days",
        "event", "events", "destinations", "overview", "guide", "guides", "tutorial",
        "quality", "assurance", "theme", "themes",
    }
)
_CATEGORY_TAG_HREF_RE = re.compile(
    r"(?i)/(?:category|categories|tag|tags|topic|topics|subject|subjects|archive|channel|channels)/"
)
_NAV_CLASS_RE = re.compile(
    r"(?i)(?:nav(?:bar|igation)|mega[-_]?menu|top[-_]?bar|site[-_]?nav|(?<![a-z])nav(?![a-z]))"
)
_EXPLICIT_AUTHOR_LABEL_RE = re.compile(
    r"(?i)(?:^\s*(?:authors?|contributors?)\s*:|\b(?:written\s+by|authored\s+by|co-authored\s+by|"
    r"posted\s+by|published\s+by|about\s+the\s+authors?)\b)"
)
_AUTHOR_HREF_RE = re.compile(
    r"(?i)(?:/(?:authors?|writers?|contributors?|people|team|staff|by|profiles?|users?|members?|bio)/[^/?#]+|"
    r"/@[A-Za-z0-9_.-]+)"
)
_SOCIAL_PROFILE_HREF_RE = re.compile(
    r"(?i)^https?://(?:www\.)?(?:linkedin\.com/in/[^/?#]+|"
    r"github\.com/[A-Za-z0-9_-]+/?$|"
    r"(?:twitter|x)\.com/[A-Za-z0-9_]+/?$|"
    r"bsky\.app/profile/[^/?#]+|"
    r"[^/]*mastodon[^/]*/@[^/?#]+)"
)
_GENERIC_SOCIAL_HREF_RE = re.compile(
    r"(?i)/(?:share|intent|sharer|home|login|signup|explore|search|hashtag|company|blog|about)(?:/|$|\?)"
)
_DT_AUTHOR_LABEL_RE = re.compile(
    r"(?i)^\s*(?:authors?|written\s+by|by|contributors?|posted\s+by|created\s+by|speakers?)\s*:?\s*$"
)
_BIO_CLASS_RE = re.compile(
    r"(?i)(?<![a-z])(?:bio|avatar|author[-_]?card|author[-_]?info|about[-_]?author)(?![a-z])"
)

_AUTHOR_UI_STOPWORDS: frozenset[str] = frozenset(
    {
        "about",
        "about us",
        "all articles",
        "all authors",
        "all posts",
        "archive",
        "archives",
        "back",
        "back to blog",
        "business model",
        "categories",
        "category",
        "company size",
        "industries",
        "industry",
        "role",
        "roles",
        "solution",
        "solutions",
        "stage",
        "topic",
        "topics",
        "use case",
        "use cases",
        "back to home",
        "back to top",
        "blog",
        "bluesky",
        "careers",
        "categories",
        "category",
        "close",
        "comment",
        "comments",
        "community",
        "company",
        "contact",
        "contact us",
        "continue reading",
        "cookie policy",
        "cookie settings",
        "cookies",
        "copy link",
        "docs",
        "documentation",
        "email",
        "engineering",
        "facebook",
        "featured",
        "feed",
        "feedback",
        "follow",
        "follow us",
        "get started",
        "github",
        "hacker news",
        "help",
        "home",
        "instagram",
        "latest",
        "learn more",
        "leave a comment",
        "leave a reply",
        "linkedin",
        "log in",
        "login",
        "mastodon",
        "menu",
        "more",
        "newsletter",
        "next",
        "next article",
        "next post",
        "older posts",
        "previous",
        "previous article",
        "previous post",
        "pricing",
        "privacy",
        "privacy policy",
        "products",
        "read more",
        "recommended",
        "reddit",
        "related",
        "related articles",
        "related posts",
        "resources",
        "rss",
        "search",
        "see all",
        "share",
        "share this",
        "sign in",
        "sign up",
        "skip to content",
        "skip to main content",
        "solutions",
        "subscribe",
        "support",
        "table of contents",
        "tag",
        "tags",
        "terms",
        "terms of service",
        "terms of use",
        "topics",
        "tweet",
        "twitter",
        "view all",
        "x",
        "youtube",
    }
)

_NAME_PARTICLES: frozenset[str] = frozenset(
    {
        "al",
        "bin",
        "da",
        "de",
        "del",
        "della",
        "den",
        "der",
        "di",
        "dos",
        "du",
        "el",
        "la",
        "le",
        "st",
        "van",
        "von",
    }
)

_CHROME_NAV_SET = frozenset({"menu", "breadcrumb", "drawer"})
_CHROME_RELATED_SET = frozenset({"related", "recommend", "promo", "sidebar"})
# For authors, sidebars frequently hold the real article byline (Stripe, Spotify,
# Vercel, StackOverflow, Webflow, Trivago) — never conflate sidebar with related widgets!
_AUTHOR_RELATED_SET = frozenset({"related", "recommend", "promo"})
_CHROME_SUBSCRIBE_SET = frozenset(
    {"subscribe", "newsletter", "consent", "cookie", "modal", "popup", "overlay", "toast", "backdrop", "lightbox"}
)
_CHROME_PROSE_EXCLUDE = frozenset(
    {"related", "recommend", "promo", "comment", "subscribe", "newsletter", "cookie", "consent", "modal", "popup", "menu", "breadcrumb", "drawer", "pagination"}
)
_EXTRACTION_CONTENT_SET = frozenset({"entry-content", "post-content", "article-body"})
_EXTRACTION_META_SET = frozenset({"author", "byline", "date", "publish", "time", "headline", "title"})
_DIV_SECTION_TAGS = frozenset({"div", "section", "article", "main", "aside", "header", "footer", "address"})
_PROSE_CANDIDATE_TAGS = frozenset({"p", "blockquote", "pre", "li", "div", "section", "dd", "#inline"})
_CARD_TAGS = frozenset({"article", "li", "div", "section"})
_ARTICLE_OG_TYPES = frozenset({"article", "blog", "news", "blogposting", "newsarticle"})
_GENERIC_SLUG_SEGMENTS = frozenset({"index", "amp", "view", "post", "posts", "article", "articles", "blog", "en", "us"})
_BRAND_STOPWORDS = frozenset({"the", "at", "blog", "engineering", "tech", "technology", "technical", "official", "developers", "inc", "corp", "llc"})

_DATA_DATE_ATTRS: tuple[str, ...] = (
    "datetime",
    "data-year",
    "data-published-date",
    "data-publish-date",
    "data-published",
    "data-date",
    "data-timestamp",
    "data-updated-date",
    "data-modified-date",
    "data-created-date",
    "pubdate",
)

# ---------------------------------------------------------------------------
# Public dataclasses
# ---------------------------------------------------------------------------


@dataclass(slots=True)
class PageContext:
    """Coarse page layout statistics and shared lookup indices."""

    total_blocks: int
    total_visible_words: int
    overall_link_word_ratio: float
    time_tag_count: int
    article_tag_count: int
    repeated_card_count: int
    card_heading_link_fraction: float
    card_container_ids: frozenset[int]
    block_in_card: list[bool]
    block_is_prose: list[bool]
    prose_start_idx: int
    prose_end_idx: int
    max_contiguous_prose_words: int
    best_heading_idx: int | None
    best_title_text: str
    meta: PageMetadata
    url: str | None
    node_to_block_idx: dict[int, int]
    block_node_ids: list[int]
    page_features: np.ndarray


@dataclass(slots=True)
class BodyInputs:
    """Inputs for the V2 block-level body extraction & article-detection model."""

    blocks: list[AtomicBlock]
    block_features: np.ndarray
    block_text_tokens: np.ndarray
    page_features: np.ndarray
    page_context: PageContext


@dataclass(frozen=True, slots=True)
class TitleCandidate:
    """A deduplicated article title candidate."""

    text: str
    norm_key: str
    block_idx: int | None
    element: Node | None
    seen_visible: bool
    seen_in_head: bool


@dataclass(slots=True)
class TitleInputs:
    """Inputs for the V2 title candidate ranking model."""

    candidates: list[TitleCandidate]
    features: np.ndarray
    text_tokens: np.ndarray
    page_context: PageContext


@dataclass(frozen=True, slots=True)
class DateCandidate:
    """A deduplicated canonical ``YYYY-MM-DD`` publication date candidate."""

    iso: str
    raw_examples: tuple[str, ...]
    block_indices: tuple[int, ...]
    seen_visible: bool
    seen_in_meta: bool


@dataclass(slots=True)
class DateInputs:
    """Inputs for the V2 date candidate ranking model."""

    candidates: list[DateCandidate]
    features: np.ndarray
    context_tokens: np.ndarray
    page_context: PageContext


@dataclass(frozen=True, slots=True)
class AuthorCandidate:
    """A deduplicated, cleaned individual author candidate."""

    name: str
    norm_key: str
    block_indices: tuple[int, ...]
    seen_visible: bool
    seen_in_meta: bool


@dataclass(slots=True)
class AuthorInputs:
    """Inputs for the V2 author candidate scoring model."""

    candidates: list[AuthorCandidate]
    features: np.ndarray
    name_tokens: np.ndarray
    context_tokens: np.ndarray
    page_context: PageContext


# ---------------------------------------------------------------------------
# Shared text, similarity, and URL helpers
# ---------------------------------------------------------------------------


def _alnum_tokens(text: str | None) -> list[str]:
    if not text:
        return []
    if text.isascii():
        return _ASCII_ALNUM_WORD_RE.findall(text.lower())
    return _ALNUM_WORD_RE.findall(unicodedata.normalize("NFKC", text).lower())


@dataclass(frozen=True, slots=True)
class _TokenBag:
    tokens: tuple[str, ...]
    counts: Counter[str]
    length: int


def _make_token_bag(text: str | None) -> _TokenBag | None:
    if not text:
        return None
    toks = _alnum_tokens(text)
    if not toks:
        return None
    return _TokenBag(tokens=tuple(toks), counts=Counter(toks), length=len(toks))


def _token_f1_bag(text: str | None, bag: _TokenBag | None) -> float:
    if not text or bag is None:
        return 0.0
    ta = _alnum_tokens(text)
    if not ta:
        return 0.0
    la = len(ta)
    if la == bag.length and tuple(ta) == bag.tokens:
        return 1.0
    b_counts = bag.counts
    # Fast overlap without allocating a Counter for short/disjoint strings.
    seen_used: dict[str, int] | None = None
    overlap = 0
    for w in ta:
        avail = b_counts.get(w)
        if avail:
            if avail == 1:
                if seen_used is None:
                    seen_used = {w: 1}
                    overlap += 1
                elif w not in seen_used:
                    seen_used[w] = 1
                    overlap += 1
            else:
                if seen_used is None:
                    seen_used = {w: 1}
                    overlap += 1
                else:
                    used = seen_used.get(w, 0)
                    if used < avail:
                        seen_used[w] = used + 1
                        overlap += 1
    if overlap == 0:
        return 0.0
    return (2.0 * overlap) / (la + bag.length)


def _sim_features_bag(text: str | None, bag: _TokenBag | None) -> tuple[float, float, float]:
    if not text or bag is None:
        return 0.0, 0.0, 0.0
    ta = _alnum_tokens(text)
    if not ta:
        return 0.0, 0.0, 0.0
    la = len(ta)
    if la == bag.length and tuple(ta) == bag.tokens:
        return 1.0, 1.0, 1.0
    b_counts = bag.counts
    seen_used: dict[str, int] = {}
    overlap = 0
    for w in ta:
        avail = b_counts.get(w, 0)
        if avail:
            used = seen_used.get(w, 0)
            if used < avail:
                seen_used[w] = used + 1
                overlap += 1
    if overlap == 0:
        return 0.0, 0.0, 0.0
    return (2.0 * overlap) / (la + bag.length), overlap / la, 0.0


def _alpha_upper_counts(text: str) -> tuple[int, int]:
    """Fast character class counts (C-speed bytes.translate when mostly ASCII)."""
    b = text.encode("ascii", "ignore")
    nb = len(b)
    if nb * 2 >= len(text):
        return nb - len(b.translate(None, _B_ASCII_ALPHA)), nb - len(b.translate(None, _B_ASCII_UPPER))
    alpha = 0
    upper = 0
    for ch in text:
        if ch.isalpha():
            alpha += 1
            if ch.isupper():
                upper += 1
    return alpha, upper


def _char_class_stats(text: str) -> tuple[int, int, int, int]:
    """Return ``(alpha_cnt, upper_cnt, digit_cnt, punct_cnt)`` fast via C bytes.translate."""
    b = text.encode("ascii", "ignore")
    nb = len(b)
    digit_cnt = nb - len(b.translate(None, _B_DIGITS))
    punct_cnt = nb - len(b.translate(None, _B_PUNCT))
    if nb * 2 >= len(text):
        alpha_cnt = nb - len(b.translate(None, _B_ASCII_ALPHA))
        upper_cnt = nb - len(b.translate(None, _B_ASCII_UPPER))
        return alpha_cnt, upper_cnt, digit_cnt, punct_cnt
    alpha_cnt = 0
    upper_cnt = 0
    for ch in text:
        if ch.isalpha():
            alpha_cnt += 1
            if ch.isupper():
                upper_cnt += 1
    return alpha_cnt, upper_cnt, digit_cnt, punct_cnt


def _has_any_alpha(text: str) -> bool:
    b = text.encode("ascii", "ignore")
    if len(b.translate(None, _B_ASCII_ALPHA)) < len(b):
        return True
    if len(b) == len(text):
        return False
    return _HAS_ALPHA_RE.search(text) is not None


def token_f1(a: str | None, b: str | None) -> float:
    """Compute NFKC-normalized lowercase alphanumeric word-multiset F1 in ``[0, 1]``."""
    if not a or not b:
        return 0.0
    ta = _alnum_tokens(a)
    tb = _alnum_tokens(b)
    if not ta or not tb:
        return 0.0
    if ta == tb:
        return 1.0
    ca = Counter(ta)
    cb = Counter(tb)
    overlap = sum((ca & cb).values())
    if overlap == 0:
        return 0.0
    return (2.0 * overlap) / (len(ta) + len(tb))


def text_similarity_features(a: str | None, b: str | None) -> tuple[float, float, float]:
    """Return ``(token_f1, containment_a_in_b, exact_norm_match)`` between two strings."""
    if not a or not b:
        return 0.0, 0.0, 0.0
    ta = _alnum_tokens(a)
    tb = _alnum_tokens(b)
    if not ta or not tb:
        return 0.0, 0.0, 0.0
    if ta == tb:
        return 1.0, 1.0, 1.0
    ca = Counter(ta)
    cb = Counter(tb)
    overlap = sum((ca & cb).values())
    if overlap == 0:
        return 0.0, 0.0, 0.0
    f1 = (2.0 * overlap) / (len(ta) + len(tb))
    containment = overlap / len(ta)
    return f1, containment, 0.0


def url_slug_tokens(url: str | None) -> list[str]:
    """Extract normalized alphanumeric tokens from the article slug segment of ``url``."""
    if not url:
        return []
    try:
        path = unquote(urlparse(url).path or "")
    except ValueError:
        return []
    segments = [seg for seg in path.split("/") if seg]
    if not segments:
        return []
    chosen = ""
    for seg in reversed(segments):
        cleaned = _URL_EXT_RE.sub("", seg).strip()
        if cleaned and cleaned.lower() not in _GENERIC_SLUG_SEGMENTS and not cleaned.isdigit():
            chosen = cleaned
            break
    if not chosen:
        chosen = _URL_EXT_RE.sub("", segments[-1]).strip()
    chosen = _TRAILING_HEX_ID_RE.sub("", chosen)
    return _alnum_tokens(chosen)


def _extract_url_date(url: str | None) -> str | None:
    if not url:
        return None
    try:
        path = unquote(urlparse(url).path or "")
    except ValueError:
        return None
    if not path:
        return None
    for pattern in (_URL_DATE_SLASH_RE, _URL_DATE_DASH_RE):
        m = pattern.search(path)
        if m is not None:
            try:
                return dt.date(int(m.group("y")), int(m.group("m")), int(m.group("d"))).isoformat()
            except ValueError:
                continue
    return None


def _url_looks_like_listing(url: str | None) -> bool:
    if not url:
        return False
    try:
        parsed = urlparse(url)
    except ValueError:
        return False
    path = parsed.path or "/"
    if _URL_LISTING_RE.match(path):
        return True
    if parsed.query and _URL_PAGE_QUERY_RE.search(parsed.query):
        return True
    return False


def _extract_domain_label(url: str | None) -> str:
    if not url:
        return ""
    try:
        host = (urlparse(url).hostname or "").lower()
    except ValueError:
        return ""
    if not host:
        return ""
    parts = [p for p in host.split(".") if p and p not in {"www", "blog", "engineering", "tech", "dev", "developers"}]
    if len(parts) >= 2:
        return parts[-2]
    return parts[0] if parts else ""


def _matches_site_brand(text: str, site_name: str | None, url: str | None) -> bool:
    cand_toks = [t for t in _alnum_tokens(text) if t not in _BRAND_STOPWORDS]
    if not cand_toks:
        return False
    cand_joined = "".join(cand_toks)
    if site_name:
        site_toks = [t for t in _alnum_tokens(site_name) if t not in _BRAND_STOPWORDS]
        if site_toks and (cand_toks == site_toks or cand_joined == "".join(site_toks)):
            return True
    domain_label = _extract_domain_label(url)
    if domain_label and len(domain_label) >= 3:
        if cand_joined == domain_label or (len(cand_toks) == 1 and cand_toks[0] == domain_label):
            return True
    return False


def _norm_title_key(text: str) -> str:
    return " ".join(_alnum_tokens(text))


def _block_is_prose_like(block: AtomicBlock) -> bool:
    if block.is_hidden or block.context.is_sr_only:
        return False
    ctx = block.context
    if ctx.in_nav or ctx.in_footer or ctx.in_form or ctx.in_button:
        return False
    if ctx.chrome_class_flags & _CHROME_PROSE_EXCLUDE:
        return False
    if block.tag not in _PROSE_CANDIDATE_TAGS:
        return False
    wc = block.word_count
    if wc < 8:
        return False
    lfrac = block.link_word_count / wc
    if block.tag == "pre":
        return wc >= 8 and lfrac < 0.3
    if wc >= 15 and lfrac < 0.45:
        return True
    if wc >= 10 and lfrac < 0.25 and _SENTENCE_END_RE.search(block.text) is not None:
        return True
    return False


def _clean_heading_text(node: Node) -> str:
    """Extract clean heading text, stripping embedded date/time/sr-only children and anchor glyphs."""
    chunks: list[str] = []

    def _is_meta_child(el: Node) -> bool:
        if el.tag in NON_VISIBLE_TAGS:
            return True
        if el.tag == "time":
            return True
        if el.context.is_hidden or el.context.is_sr_only:
            return True
        if el.tag not in HEADING_TAGS and el.tag != "a":
            cls = el.attrs.get("class", "")
            raw_id = el.attrs.get("id", "")
            ip = el.attrs.get("itemprop", "")
            if cls or raw_id or ip:
                combined = f"{cls} {raw_id} {ip}"
                if _HEADING_META_CHILD_RE.search(combined):
                    return True
        return False

    def walk(cur: Node) -> None:
        for child in cur.children:
            if isinstance(child, str):
                if child:
                    chunks.append(child)
            else:
                if _is_meta_child(child):
                    continue
                if child.tag == "br":
                    chunks.append(" ")
                else:
                    walk(child)

    walk(node)
    text = re.sub(r"\s+", " ", " ".join(c.strip() for c in chunks if c and c.strip())).strip()
    # Preserve tight punctuation spacing by falling back to clean join if chunks exist.
    if chunks:
        # Join carefully using punctuation rules similar to spaced_text.
        out: list[str] = []
        for raw in chunks:
            collapsed = re.sub(r"\s+", " ", raw)
            if not collapsed:
                continue
            if not out:
                s = collapsed.lstrip()
                if s:
                    out.append(s)
                continue
            prev = out[-1]
            if prev.endswith(" ") or collapsed.startswith(" "):
                if prev.endswith(" ") and collapsed.startswith(" "):
                    collapsed = collapsed[1:]
                if collapsed:
                    out.append(collapsed)
            else:
                if collapsed[0] in ",.;:!?)]}" or prev[-1] in "([{":
                    out.append(collapsed)
                else:
                    out.append(" ")
                    out.append(collapsed)
        text = "".join(out).strip()

    if not text:
        text = node.spaced_text()
    text = _TRAILING_DECORATIVE_GLYPH_RE.sub("", text).strip()
    return text


def _build_node_block_index(blocks: list[AtomicBlock]) -> tuple[dict[int, int], list[int]]:
    """Map every element inside each AtomicBlock to its block_id plus sorted block node_ids."""
    node_to_block: dict[int, int] = {}
    block_node_ids: list[int] = []

    for b in blocks:
        bid = b.block_id
        # Primary node_id for monotonic bisect lookup.
        first_node_id = b.element.node_id
        for item in b.nodes:
            if isinstance(item, Node):
                first_node_id = item.node_id
                break
        block_node_ids.append(first_node_id)

        # Map all elements owned by this block.
        node_to_block.setdefault(b.element.node_id, bid)
        for item in b.nodes:
            if isinstance(item, Node):
                stack: list[Node] = [item]
                while stack:
                    cur = stack.pop()
                    if cur.tag in NON_VISIBLE_TAGS:
                        continue
                    node_to_block.setdefault(cur.node_id, bid)
                    for ch in cur.children:
                        if isinstance(ch, Node):
                            stack.append(ch)

    return node_to_block, block_node_ids


def _lookup_block_idx(
    node: Node | None,
    node_to_block: dict[int, int],
    block_node_ids: list[int],
) -> int | None:
    """Resolve any DOM Node to its exact or nearest AtomicBlock index in O(1)/O(log B)."""
    if node is None or not block_node_ids:
        return None
    nid = node.node_id
    hit = node_to_block.get(nid)
    if hit is not None:
        return hit
    # Check ancestors (for inline wrappers inside an atomic block).
    cur = node.parent
    steps = 0
    while cur is not None and steps < 6:
        hit = node_to_block.get(cur.node_id)
        if hit is not None:
            return hit
        cur = cur.parent
        steps += 1
    # Container node spanning multiple blocks: bisect by pre-order node_id.
    pos = bisect.bisect_left(block_node_ids, nid)
    if pos >= len(block_node_ids):
        return len(block_node_ids) - 1
    return pos


def _detect_repeated_cards(
    blocks: list[AtomicBlock],
) -> tuple[int, float, frozenset[int], list[bool]]:
    """Detect repeated post/article card grids in O(B * depth) without extra DOM text walks."""
    num_blocks = len(blocks)
    if num_blocks == 0:
        return 0, 0.0, frozenset(), []

    # Per-candidate-card-item stats accumulated from blocks.
    # Keyed by item node_id -> [node, words, block_count, link_count, heading_count, linked_heading_count, has_date]
    item_stats: dict[int, list[int]] = {}
    item_nodes: dict[int, Node] = {}
    parent_to_items: dict[int, dict[tuple[str, str], list[int]]] = {}

    for b in blocks:
        if b.is_hidden or b.context.is_sr_only or b.context.in_nav:
            continue
        is_heading = b.tag in HEADING_TAGS
        is_linked_heading = is_heading and (b.link_count > 0 or b.link_word_count > 0)
        has_date = (
            "time" in b.context.extraction_class_flags
            or "date" in b.context.extraction_class_flags
            or (b.char_count <= 200 and _DATE_PREFILTER_RE.search(b.text) is not None)
        )
        # Walk up ancestors to find potential card items (article / li / classed div or section).
        cur: Node | None = b.element
        seen_depth = 0
        while cur is not None and cur.tag not in {"body", "html", "#document"} and seen_depth < 8:
            if cur.tag in _CARD_TAGS and cur.parent is not None and cur.parent.tag not in {"#document", "html"}:
                nid = cur.node_id
                st = item_stats.get(nid)
                if st is None:
                    st = [0, 0, 0, 0, 0, 0]
                    item_stats[nid] = st
                    item_nodes[nid] = cur
                    cls = cur.attrs.get("class", "").strip()
                    sig = (cur.tag, cls)
                    parent_to_items.setdefault(cur.parent.node_id, {}).setdefault(sig, []).append(nid)
                st[0] += b.word_count
                st[1] += 1
                st[2] += b.link_count
                if is_heading:
                    st[3] += 1
                if is_linked_heading:
                    st[4] += 1
                if has_date:
                    st[5] = 1
                seen_depth += 1
            cur = cur.parent

    card_container_ids: set[int] = set()
    card_item_ids: set[int] = set()
    total_cards = 0
    total_card_headings = 0
    total_card_linked_headings = 0

    for parent_id, groups in parent_to_items.items():
        for (tag, cls), child_ids in groups.items():
            if len(child_ids) < 3:
                continue
            # Require non-empty class for generic div/section card detection unless every item has heading+link.
            card_like_children: list[int] = []
            for cid in child_ids:
                words, bcnt, lcnt, hcnt, lhcnt, hdate = item_stats[cid]
                if lcnt <= 0 or words > 260 or words < 2:
                    continue
                if tag in {"article"}:
                    if hcnt > 0 or hdate or bcnt >= 2:
                        card_like_children.append(cid)
                elif tag in {"li"}:
                    if hcnt > 0 or (hdate and bcnt >= 2) or (cls and bcnt >= 2 and words >= 6):
                        card_like_children.append(cid)
                else:
                    # div / section
                    if (hcnt > 0 and (cls or lhcnt > 0)) or (cls and hdate and bcnt >= 2):
                        card_like_children.append(cid)

            if len(card_like_children) >= 3:
                card_container_ids.add(parent_id)
                for cid in card_like_children:
                    card_item_ids.add(cid)
                    st = item_stats[cid]
                    total_card_headings += st[3]
                    total_card_linked_headings += st[4]
                total_cards += len(card_like_children)

    # Mark blocks belonging to any detected card item.
    block_in_card = [False] * num_blocks
    if card_item_ids:
        for idx, b in enumerate(blocks):
            cur = b.element
            while cur is not None and cur.tag not in {"body", "html", "#document"}:
                if cur.node_id in card_item_ids:
                    block_in_card[idx] = True
                    break
                cur = cur.parent

    card_heading_link_frac = (
        total_card_linked_headings / total_card_headings if total_card_headings > 0 else 0.0
    )
    return total_cards, card_heading_link_frac, frozenset(card_container_ids), block_in_card


def _find_main_prose_span(
    blocks: list[AtomicBlock],
    block_is_prose: list[bool],
    block_in_card: list[bool],
) -> tuple[int, int, int]:
    """Return ``(prose_start_idx, prose_end_idx, max_contiguous_prose_words)``."""
    n = len(blocks)
    best_words = 0
    best_start = -1
    best_end = -1

    cur_start = -1
    cur_end = -1
    cur_words = 0
    gap = 0

    for i, b in enumerate(blocks):
        if block_is_prose[i] and not block_in_card[i]:
            if cur_start < 0:
                cur_start = i
                cur_words = b.word_count
            else:
                cur_words += b.word_count
            cur_end = i
            gap = 0
            if cur_words > best_words:
                best_words = cur_words
                best_start = cur_start
                best_end = cur_end
        elif cur_start >= 0:
            ctx = b.context
            hard_break = (
                ctx.in_nav
                or ctx.in_footer
                or bool(ctx.chrome_class_flags & {"comment", "related", "recommend"})
                or block_in_card[i]
            )
            gap += 1
            if hard_break or gap > 5:
                cur_start = -1
                cur_end = -1
                cur_words = 0
                gap = 0

    return best_start, best_end, best_words


def _estimate_best_heading(
    blocks: list[AtomicBlock],
    meta: PageMetadata,
    block_in_card: list[bool],
    prose_start_idx: int,
) -> tuple[int | None, str]:
    """Quickly estimate the primary title block index and reference title string."""
    ref_bags = [
        bag
        for t in (
            strip_site_name(meta.og_title, meta.og_site_name) if meta.og_title else None,
            meta.og_title,
            meta.page_title_stripped,
            meta.twitter_title,
            next((a.headline for a in meta.jsonld_articles if a.headline), None),
        )
        if t and (bag := _make_token_bag(t)) is not None
    ]
    ref_titles = [
        t
        for t in (
            strip_site_name(meta.og_title, meta.og_site_name) if meta.og_title else None,
            meta.og_title,
            meta.page_title_stripped,
            meta.twitter_title,
            next((a.headline for a in meta.jsonld_articles if a.headline), None),
        )
        if t
    ]
    best_idx: int | None = None
    best_score = -1e9
    best_text = ""

    n = max(len(blocks), 1)
    for i, b in enumerate(blocks):
        if b.tag not in {"h1", "h2", "h3"} or b.is_hidden:
            continue
        cleaned = _clean_heading_text(b.element)
        if not cleaned:
            continue
        wc = len(cleaned.split())
        if wc == 0 or wc > 45:
            continue

        score = 0.0
        if b.context.is_sr_only:
            score -= 0.5
        if b.tag == "h1":
            score += 3.0
        elif b.tag == "h2":
            score += 1.2
        else:
            score += 0.5

        ctx = b.context
        if ctx.in_nav:
            score -= 4.0
        if ctx.in_footer or ctx.in_aside:
            score -= 3.0
        if ctx.in_article or ctx.in_main:
            score += 0.8
        if block_in_card[i]:
            score -= 2.5
        if ctx.chrome_class_flags & _CHROME_RELATED_SET:
            score -= 3.0
        if prose_start_idx >= 0 and i <= prose_start_idx:
            score += 0.7
        if wc >= 3:
            score += 0.6
        if wc <= 2 and b.link_count > 0:
            score -= 1.5
        # Small top-of-page bias.
        score -= 0.8 * (i / n)

        if ref_bags:
            best_f1 = max(_token_f1_bag(cleaned, rb) for rb in ref_bags)
            score += 5.0 * best_f1

        if score > best_score:
            best_score = score
            best_idx = i
            best_text = cleaned

    if not best_text and ref_titles:
        best_text = ref_titles[0]
    return best_idx, best_text


def build_page_context(
    root: Node,
    blocks: list[AtomicBlock],
    meta: PageMetadata,
    url: str | None = None,
) -> PageContext:
    """Compute shared coarse page layout statistics, card grids, prose bounds, and page features."""
    total_blocks = len(blocks)
    total_visible_words = 0
    total_link_words = 0
    total_link_count = 0
    visible_blocks = 0
    num_p_blocks = 0
    p_word_counts: list[int] = []
    num_prose_blocks = 0
    num_prose_ge_20w = 0
    num_h1 = 0
    num_h2_h3 = 0
    best_h1_words = 0

    block_is_prose: list[bool] = [False] * total_blocks

    for i, b in enumerate(blocks):
        if b.is_hidden or b.context.is_sr_only:
            continue
        visible_blocks += 1
        wc = b.word_count
        total_visible_words += wc
        total_link_words += b.link_word_count
        total_link_count += b.link_count

        if b.tag == "p":
            num_p_blocks += 1
            p_word_counts.append(wc)
        elif b.tag == "h1":
            num_h1 += 1
            if wc > best_h1_words and not b.context.in_nav and not b.context.in_footer:
                best_h1_words = wc
        elif b.tag in {"h2", "h3"}:
            num_h2_h3 += 1

        if _block_is_prose_like(b):
            block_is_prose[i] = True
            num_prose_blocks += 1
            if wc >= 20:
                num_prose_ge_20w += 1

    # Single lightweight tag-count scan over body elements.
    time_tag_count = 0
    article_tag_count = 0
    body = root.find("body") or root
    for el in body.iter_elements(skip_tags=NON_VISIBLE_TAGS):
        if el.tag == "time":
            time_tag_count += 1
        elif el.tag == "article":
            article_tag_count += 1

    repeated_card_count, card_heading_link_frac, card_container_ids, block_in_card = (
        _detect_repeated_cards(blocks)
    )
    prose_start_idx, prose_end_idx, max_contiguous_prose_words = _find_main_prose_span(
        blocks, block_is_prose, block_in_card
    )
    best_heading_idx, best_title_text = _estimate_best_heading(
        blocks, meta, block_in_card, prose_start_idx
    )
    node_to_block_idx, block_node_ids = _build_node_block_index(blocks)

    overall_link_word_ratio = (
        total_link_words / total_visible_words if total_visible_words > 0 else 0.0
    )
    prose_block_fraction = num_prose_blocks / visible_blocks if visible_blocks > 0 else 0.0
    longest_p = max(p_word_counts) if p_word_counts else 0
    if p_word_counts:
        p_sorted = sorted(p_word_counts)
        mid = len(p_sorted) // 2
        median_p = (
            float(p_sorted[mid])
            if len(p_sorted) % 2 == 1
            else 0.5 * (p_sorted[mid - 1] + p_sorted[mid])
        )
    else:
        median_p = 0.0

    og_type_is_article = float((meta.og_type or "").strip().lower() in _ARTICLE_OG_TYPES)
    has_jsonld_article = float(any(a.is_article_type for a in meta.jsonld_articles))
    has_jsonld_author = float(any(bool(a.authors) for a in meta.jsonld_articles))
    has_jsonld_date = float(
        any(bool(a.date_published or a.date_created or a.date_modified) for a in meta.jsonld_articles)
    )
    has_meta_pub_date = float(any(not d.is_modified_only for d in meta.meta_dates))
    eff_url = url or meta.canonical_url or meta.og_url
    url_listing = float(_url_looks_like_listing(url)) if url else 0.0

    first_prose_pos = (
        prose_start_idx / max(total_blocks - 1, 1) if prose_start_idx >= 0 else 1.0
    )
    text_to_link_ratio = (
        min((total_visible_words - total_link_words) / max(total_link_count, 1), 50.0) / 50.0
    )
    p_to_a_ratio = min(num_p_blocks / max(total_link_count, 1), 10.0) / 10.0

    page_features = np.array(
        [
            math.log1p(total_visible_words),
            math.log1p(total_blocks),
            overall_link_word_ratio,
            prose_block_fraction,
            math.log1p(max_contiguous_prose_words),
            math.log1p(longest_p),
            math.log1p(median_p),
            math.log1p(num_prose_ge_20w),
            math.log1p(num_h1),
            math.log1p(num_h2_h3),
            math.log1p(article_tag_count),
            math.log1p(time_tag_count),
            math.log1p(repeated_card_count),
            card_heading_link_frac,
            og_type_is_article,
            has_jsonld_article,
            has_jsonld_author,
            has_jsonld_date,
            has_meta_pub_date,
            url_listing,
            math.log1p(best_h1_words),
            first_prose_pos,
            text_to_link_ratio,
            p_to_a_ratio,
        ],
        dtype=np.float32,
    )

    return PageContext(
        total_blocks=total_blocks,
        total_visible_words=total_visible_words,
        overall_link_word_ratio=overall_link_word_ratio,
        time_tag_count=time_tag_count,
        article_tag_count=article_tag_count,
        repeated_card_count=repeated_card_count,
        card_heading_link_fraction=card_heading_link_frac,
        card_container_ids=card_container_ids,
        block_in_card=block_in_card,
        block_is_prose=block_is_prose,
        prose_start_idx=prose_start_idx,
        prose_end_idx=prose_end_idx,
        max_contiguous_prose_words=max_contiguous_prose_words,
        best_heading_idx=best_heading_idx,
        best_title_text=best_title_text,
        meta=meta,
        url=eff_url,
        node_to_block_idx=node_to_block_idx,
        block_node_ids=block_node_ids,
        page_features=page_features,
    )


# ---------------------------------------------------------------------------
# Task 1: Body block feature extraction
# ---------------------------------------------------------------------------


def _block_has_code_descendant(block: AtomicBlock) -> bool:
    if block.context.in_code or block.tag == "pre":
        return True
    nodes = block.nodes
    if len(nodes) == 1:
        item = nodes[0]
        if isinstance(item, Node):
            if item.tag in CODE_TAGS:
                return True
            if not any(isinstance(ch, Node) for ch in item.children):
                return False
            for desc in item.descendants(skip_tags=NON_VISIBLE_TAGS):
                if desc.tag in CODE_TAGS:
                    return True
        return False
    for item in nodes:
        if isinstance(item, Node):
            if item.tag in CODE_TAGS:
                return True
            for desc in item.descendants(skip_tags=NON_VISIBLE_TAGS):
                if desc.tag in CODE_TAGS:
                    return True
    return False


def extract_body_features(
    root: Node,
    blocks: list[AtomicBlock],
    meta: PageMetadata,
    url: str | None = None,
    *,
    page_ctx: PageContext | None = None,
) -> BodyInputs:
    """Extract block-level numeric + hashed-text features and page-level features."""
    ctx_page = page_ctx if page_ctx is not None else build_page_context(root, blocks, meta, url=url)
    n = len(blocks)
    if n == 0:
        return BodyInputs(
            blocks=blocks,
            block_features=np.zeros((0, BODY_FEATURE_DIM), dtype=np.float32),
            block_text_tokens=np.zeros((0, BODY_TOKEN_LEN), dtype=np.int32),
            page_features=ctx_page.page_features,
            page_context=ctx_page,
        )

    # Precompute O(B) prefix sums for neighbor window features and sibling counts.
    log_words_arr = [0.0] * n
    link_dens_arr = [0.0] * n
    prose_arr = [0.0] * n
    parent_counts: Counter[int] = Counter()

    for i, b in enumerate(blocks):
        wc = b.word_count
        log_words_arr[i] = math.log1p(wc)
        link_dens_arr[i] = (b.link_word_count / wc) if wc > 0 else 0.0
        prose_arr[i] = 1.0 if ctx_page.block_is_prose[i] else 0.0
        pid = b.element.parent.node_id if b.element.parent is not None else -1
        parent_counts[pid] += 1

    pref_lw = [0.0] * (n + 1)
    pref_ld = [0.0] * (n + 1)
    pref_pr = [0.0] * (n + 1)
    for i in range(n):
        pref_lw[i + 1] = pref_lw[i] + log_words_arr[i]
        pref_ld[i + 1] = pref_ld[i] + link_dens_arr[i]
        pref_pr[i + 1] = pref_pr[i] + prose_arr[i]

    og_ref = meta.og_title or meta.page_title_stripped or ""
    best_title = ctx_page.best_title_text
    best_title_bag = _make_token_bag(best_title)
    og_ref_bag = _make_token_bag(og_ref)
    best_h_idx = ctx_page.best_heading_idx
    total_vis_words = max(ctx_page.total_visible_words, 1)
    denom_blocks = max(n - 1, 1)
    cum_words = 0
    bio_cls_cache: dict[tuple[str, ...], bool] = {}
    # Identify secondary standalone post <article> tags on multi-post feed pages
    # (e.g. Tumblr/WordPress feeds where <article>[0] is the main post and <article>[1..N]
    # each carry their own <header>/<footer> as separate feed/related posts).
    secondary_article_ids: set[int] = set()
    top_articles = [
        a for a in root.find_all("article") if not any(anc.tag == "article" for anc in a.ancestors())
    ]
    if len(top_articles) >= 2:
        primary_art_id: int | None = None
        if best_h_idx is not None and 0 <= best_h_idx < n:
            cur_a: Node | None = blocks[best_h_idx].element
            while cur_a is not None:
                if cur_a.tag == "article":
                    primary_art_id = cur_a.node_id
                    break
                cur_a = cur_a.parent
        if primary_art_id is None:
            primary_art_id = top_articles[0].node_id
        for art in top_articles:
            if art.node_id == primary_art_id:
                continue
            if art.find("footer") is not None or art.find("header") is not None:
                secondary_article_ids.add(art.node_id)

    def _in_secondary_article(el: Node) -> bool:
        if not secondary_article_ids:
            return False
        cur: Node | None = el
        while cur is not None:
            if cur.tag == "article":
                return cur.node_id in secondary_article_ids
            cur = cur.parent
        return False

    rows: list[list[float]] = []
    block_texts: list[str] = []
    _log1p = math.log1p

    for i, b in enumerate(blocks):
        tag = b.tag
        text = b.text
        block_texts.append(text)
        wc = b.word_count
        cc = b.char_count
        ctx = b.context
        c_flags = ctx.chrome_class_flags
        e_flags = ctx.extraction_class_flags

        # 1. Tag indicators (0..12)
        t0 = 1.0 if tag == "p" else 0.0
        t1 = 1.0 if tag == "h1" else 0.0
        t2 = 1.0 if tag == "h2" else 0.0
        t3 = 1.0 if tag == "h3" else 0.0
        t4 = 1.0 if tag in {"h4", "h5", "h6"} else 0.0
        t5 = 1.0 if tag == "pre" else 0.0
        t6 = 1.0 if tag == "blockquote" else 0.0
        t7 = 1.0 if tag == "li" else 0.0
        t8 = 1.0 if tag == "table" else 0.0
        t9 = 1.0 if tag == "figcaption" else 0.0
        t10 = 1.0 if tag in _DIV_SECTION_TAGS else 0.0
        t11 = 1.0 if tag == "#inline" else 0.0
        t12 = 1.0 if tag in {"dt", "dd"} else 0.0

        # 2. Length & prose density (13..23)
        sample_text = text[:512] if cc > 512 else text
        slen = len(sample_text)
        sample_len = slen if slen > 0 else 1
        sent_cnt = len(_SENTENCE_END_RE.findall(sample_text))
        alpha_cnt, upper_cnt, digit_cnt, punct_cnt = _char_class_stats(sample_text)
        lfrac = link_dens_arr[i]

        # 3. Soft structural context flags (24..44)
        if "author" in e_flags or "byline" in e_flags:
            has_bio_cls = True
        else:
            ac = b.ancestor_classes
            cached_bio = bio_cls_cache.get(ac)
            if cached_bio is None:
                cached_bio = any(_BIO_CLASS_RE.search(c) for c in ac) if ac else False
                bio_cls_cache[ac] = cached_bio
            has_bio_cls = cached_bio

        # 4. Position & DOM geometry (45..50)
        rel_word_pos = min(cum_words / total_vis_words, 1.0)
        if best_h_idx is not None:
            dist = (i - best_h_idx) / max(n, 1)
            dist_h = -1.0 if dist < -1.0 else (1.0 if dist > 1.0 else dist)
            before_h = 1.0 if i < best_h_idx else 0.0
            is_best_h = 1.0 if i == best_h_idx else 0.0
        else:
            dist_h = 0.0
            before_h = 0.0
            is_best_h = 0.0
        if not b.is_hidden and not ctx.is_sr_only:
            cum_words += wc

        # 5. Neighbor / local window features (51..58)
        p_lo = i - 3 if i >= 3 else 0
        p_cnt = i - p_lo
        if p_cnt > 0:
            p_lw = (pref_lw[i] - pref_lw[p_lo]) / p_cnt
            p_ld = (pref_ld[i] - pref_ld[p_lo]) / p_cnt
            p_pr = (pref_pr[i] - pref_pr[p_lo]) / p_cnt
        else:
            p_lw = p_ld = p_pr = 0.0
        n_hi = i + 4 if i + 4 <= n else n
        n_cnt = n_hi - (i + 1)
        if n_cnt > 0:
            n_lw = (pref_lw[n_hi] - pref_lw[i + 1]) / n_cnt
            n_ld = (pref_ld[n_hi] - pref_ld[i + 1]) / n_cnt
            n_pr = (pref_pr[n_hi] - pref_pr[i + 1]) / n_cnt
        else:
            n_lw = n_ld = n_pr = 0.0
        pid = b.element.parent.node_id if b.element.parent is not None else -1

        # 6. Metadata & boilerplate cues (59..67)
        if wc <= 45:
            f1_bt = _token_f1_bag(text, best_title_bag) if best_title_bag is not None else 0.0
            f1_og = _token_f1_bag(text, og_ref_bag) if og_ref_bag is not None else 0.0
        else:
            f1_bt = 0.0
            f1_og = 0.0

        has_date = False
        if cc <= 300:
            if "time" in e_flags:
                has_date = True
            elif _DATE_PREFILTER_RE.search(text) is not None:
                has_date = bool(extract_date_mentions_from_text(text))

        rows.append(
            [
                t0, t1, t2, t3, t4, t5, t6, t7, t8, t9, t10, t11, t12,
                _log1p(cc),
                log_words_arr[i],
                min(cc / (wc if wc > 0 else 1), 30.0) / 10.0,
                _log1p(sent_cnt),
                punct_cnt / sample_len,
                digit_cnt / sample_len,
                (upper_cnt / alpha_cnt) if alpha_cnt > 0 else 0.0,
                lfrac,
                _log1p(b.link_count),
                1.0 if (b.link_count == 1 and b.link_word_count >= wc and wc > 0) else 0.0,
                1.0 if _block_has_code_descendant(b) else 0.0,
                1.0 if ctx.in_article else 0.0,
                1.0 if ctx.in_main else 0.0,
                1.0 if ctx.in_header else 0.0,
                1.0 if ctx.in_footer else 0.0,
                1.0 if ctx.in_aside else 0.0,
                1.0 if ctx.in_nav else 0.0,
                1.0 if ctx.in_form else 0.0,
                1.0 if ctx.in_code else 0.0,
                1.0 if ctx.in_button else 0.0,
                1.0 if b.is_hidden else 0.0,
                1.0 if ctx.is_sr_only else 0.0,
                1.0 if (c_flags & _CHROME_NAV_SET) else 0.0,
                1.0 if (c_flags & _CHROME_RELATED_SET) else 0.0,
                1.0 if "footer" in c_flags else 0.0,
                1.0 if "comment" in c_flags else 0.0,
                1.0 if ("share" in c_flags or "social" in c_flags) else 0.0,
                1.0 if (c_flags & _CHROME_SUBSCRIBE_SET) else 0.0,
                1.0 if has_bio_cls else 0.0,
                1.0 if "pagination" in c_flags else 0.0,
                1.0 if (e_flags & _EXTRACTION_CONTENT_SET) else 0.0,
                1.0 if (e_flags & _EXTRACTION_META_SET) else 0.0,
                (b.dom_depth if b.dom_depth < 30 else 30) / 30.0,
                i / denom_blocks,
                rel_word_pos,
                dist_h,
                before_h,
                is_best_h,
                p_lw,
                n_lw,
                p_ld,
                n_ld,
                p_pr,
                n_pr,
                _log1p(parent_counts[pid] - 1 if parent_counts[pid] > 1 else 0),
                1.0 if ctx_page.block_in_card[i] else 0.0,
                f1_bt,
                f1_og,
                1.0 if has_date else 0.0,
                1.0 if (wc <= 40 and _BYLINE_TEXT_RE.search(text) is not None) else 0.0,
                1.0 if (cc <= 300 and _COPYRIGHT_LEGAL_RE.search(text) is not None) else 0.0,
                1.0 if (wc <= 45 and _CTA_SUBSCRIBE_RE.search(text) is not None) else 0.0,
                1.0 if (wc <= 30 and _PREV_NEXT_NAV_RE.search(text) is not None) else 0.0,
                1.0 if (wc <= 30 and _SHARE_TAGS_RE.search(text) is not None) else 0.0,
                1.0 if (cc <= 40 and _READING_TIME_ONLY_RE.match(text) is not None) else 0.0,
                1.0 if _in_secondary_article(b.element) else 0.0,
            ]
        )

    feats = np.array(rows, dtype=np.float32)
    tokens = hash_text_batch(
        block_texts,
        num_buckets=BODY_TEXT_BUCKETS,
        max_tokens=BODY_TOKEN_LEN,
        char_ngrams=(3,),
        include_words=True,
    )

    return BodyInputs(
        blocks=blocks,
        block_features=feats,
        block_text_tokens=tokens,
        page_features=ctx_page.page_features,
        page_context=ctx_page,
    )


# ---------------------------------------------------------------------------
# Task 2: Title candidate harvesting & feature extraction
# ---------------------------------------------------------------------------


@dataclass(slots=True)
class _TitleAccum:
    text: str
    norm_key: str
    display_rank: int  # higher = better display form
    block_idx: int | None = None
    element: Node | None = None
    seen_visible: bool = False
    seen_in_head: bool = False
    best_tag_rank: int = 0  # 4=h1, 3=h2, 2=h3, 1=other visible, 0=head-only
    has_headline_attr: bool = False
    has_title_class: bool = False
    is_first_h1: bool = False
    is_first_heading: bool = False
    is_inside_link: bool = False
    is_link_to_home: bool = False
    in_header: bool = False
    in_main: bool = False
    in_article: bool = False
    in_nav: bool = False
    in_footer: bool = False
    in_aside: bool = False
    in_related: bool = False
    in_repeated_card: bool = False
    is_hidden: bool = True
    min_rel_pos: float = 1.0
    min_dom_depth: int = 30
    sightings: int = 0


def _element_link_info(node: Node) -> tuple[bool, bool]:
    """Return ``(is_inside_or_wrapping_link, is_link_to_home)`` for a title element."""
    # Check ancestor <a>.
    cur: Node | None = node
    while cur is not None and cur.tag != "#document":
        if cur.tag == "a":
            href = (cur.attrs.get("href") or "").strip()
            return True, bool(href and _HOME_HREF_RE.match(href))
        cur = cur.parent
    # Check if the heading's entire visible text is wrapped in a single direct child <a>.
    links = [ch for ch in node.children if isinstance(ch, Node) and ch.tag == "a"]
    if len(links) == 1:
        full_text = node.spaced_text()
        link_text = links[0].spaced_text()
        if full_text and link_text and len(link_text) >= 0.7 * len(full_text):
            href = (links[0].attrs.get("href") or "").strip()
            return True, bool(href and _HOME_HREF_RE.match(href))
    return False, False


def extract_title_candidates(
    root: Node,
    blocks: list[AtomicBlock],
    meta: PageMetadata,
    url: str | None = None,
    *,
    page_ctx: PageContext | None = None,
) -> TitleInputs:
    """Harvest every plausible title candidate (DOM headings + title-classed + <head>) and featurize."""
    ctx_page = page_ctx if page_ctx is not None else build_page_context(root, blocks, meta, url=url)
    eff_url = ctx_page.url
    num_blocks = len(blocks)
    denom_blocks = max(num_blocks - 1, 1)

    # Precompute cumulative prose words per block for fast prose_words_before/after.
    pref_prose_words = [0] * (num_blocks + 1)
    for i, b in enumerate(blocks):
        pw = b.word_count if (ctx_page.block_is_prose[i] and not ctx_page.block_in_card[i]) else 0
        pref_prose_words[i + 1] = pref_prose_words[i] + pw
    total_prose_words = pref_prose_words[num_blocks]

    # Quick precomputation of which blocks carry byline or date signals (for nearby feature).
    meta_cue_block = [False] * num_blocks
    for i, b in enumerate(blocks):
        if b.is_hidden or b.char_count > 300:
            continue
        ef = b.context.extraction_class_flags
        if (
            "author" in ef
            or "byline" in ef
            or "date" in ef
            or "publish" in ef
            or "time" in ef
            or _BYLINE_TEXT_RE.search(b.text) is not None
            or _DATE_PREFILTER_RE.search(b.text) is not None
        ):
            meta_cue_block[i] = True

    accums: dict[str, _TitleAccum] = {}

    def _add_sighting(
        raw_text: str,
        *,
        display_rank: int,
        seen_visible: bool,
        seen_in_head: bool,
        tag_rank: int = 0,
        block_idx: int | None = None,
        element: Node | None = None,
        has_headline_attr: bool = False,
        has_title_class: bool = False,
        is_first_h1: bool = False,
        is_first_heading: bool = False,
        is_inside_link: bool = False,
        is_link_to_home: bool = False,
        in_header: bool = False,
        in_main: bool = False,
        in_article: bool = False,
        in_nav: bool = False,
        in_footer: bool = False,
        in_aside: bool = False,
        in_related: bool = False,
        in_repeated_card: bool = False,
        is_hidden: bool = False,
        rel_pos: float = 1.0,
        dom_depth: int = 30,
    ) -> None:
        cleaned = re.sub(r"\s+", " ", raw_text).strip()
        cleaned = _TRAILING_DECORATIVE_GLYPH_RE.sub("", cleaned).strip()
        if not cleaned or len(cleaned) > 350:
            return
        words = cleaned.split()
        if not words or len(words) > 55:
            return
        norm_key = _norm_title_key(cleaned)
        if not norm_key:
            return

        acc = accums.get(norm_key)
        if acc is None:
            acc = _TitleAccum(
                text=cleaned,
                norm_key=norm_key,
                display_rank=display_rank,
                block_idx=block_idx,
                element=element,
                seen_visible=seen_visible,
                seen_in_head=seen_in_head,
                best_tag_rank=tag_rank,
                has_headline_attr=has_headline_attr,
                has_title_class=has_title_class,
                is_first_h1=is_first_h1,
                is_first_heading=is_first_heading,
                is_inside_link=is_inside_link,
                is_link_to_home=is_link_to_home,
                in_header=in_header,
                in_main=in_main,
                in_article=in_article,
                in_nav=in_nav,
                in_footer=in_footer,
                in_aside=in_aside,
                in_related=in_related,
                in_repeated_card=in_repeated_card,
                is_hidden=is_hidden if seen_visible else True,
                min_rel_pos=rel_pos if seen_visible else 1.0,
                min_dom_depth=dom_depth if seen_visible else 30,
                sightings=1,
            )
            accums[norm_key] = acc
            return

        acc.sightings += 1
        if display_rank > acc.display_rank:
            acc.text = cleaned
            acc.display_rank = display_rank
        if seen_visible:
            if not acc.seen_visible or (tag_rank > acc.best_tag_rank):
                acc.element = element
                if block_idx is not None:
                    acc.block_idx = block_idx
            elif acc.block_idx is None and block_idx is not None:
                acc.block_idx = block_idx
            acc.seen_visible = True
            if tag_rank > acc.best_tag_rank:
                acc.best_tag_rank = tag_rank
            if not is_hidden:
                acc.is_hidden = False
            if rel_pos < acc.min_rel_pos:
                acc.min_rel_pos = rel_pos
            if dom_depth < acc.min_dom_depth:
                acc.min_dom_depth = dom_depth
            # Merge positive context flags; only keep nav/footer/related if all visible sightings are there.
            acc.in_header = acc.in_header or in_header
            acc.in_main = acc.in_main or in_main
            acc.in_article = acc.in_article or in_article
            acc.in_nav = acc.in_nav and in_nav
            acc.in_footer = acc.in_footer and in_footer
            acc.in_aside = acc.in_aside and in_aside
            acc.in_related = acc.in_related and in_related
            acc.in_repeated_card = acc.in_repeated_card and in_repeated_card
            acc.is_inside_link = acc.is_inside_link and is_inside_link
            acc.is_link_to_home = acc.is_link_to_home and is_link_to_home
        if seen_in_head:
            acc.seen_in_head = True
        acc.has_headline_attr = acc.has_headline_attr or has_headline_attr
        acc.has_title_class = acc.has_title_class or has_title_class
        acc.is_first_h1 = acc.is_first_h1 or is_first_h1
        acc.is_first_heading = acc.is_first_heading or is_first_heading

    # 1. Harvest DOM headings & title-attributed visible elements.
    body = root.find("body") or root
    seen_first_h1 = False
    seen_first_heading = False
    visited_node_ids: set[int] = set()
    title_cls_cache: dict[str, tuple[bool, bool]] = {}

    for el in body.iter_elements(skip_tags=NON_VISIBLE_TAGS):
        tag = el.tag
        attrs = el.attrs
        is_heading_tag = tag in {"h1", "h2", "h3"}
        if not attrs and not is_heading_tag:
            continue
        role = attrs.get("role", "").strip().lower() if (attrs and "role" in attrs) else ""
        itemprop = attrs.get("itemprop", "").strip().lower() if (attrs and "itemprop" in attrs) else ""
        cls = attrs.get("class", "") if attrs else ""
        raw_id = attrs.get("id", "") if attrs else ""
        testid = attrs.get("data-testid", "") if attrs else ""
        if cls and not raw_id and not testid:
            cached_t = title_cls_cache.get(cls)
            if cached_t is None:
                ht = _TITLE_CLASS_RE.search(cls) is not None
                hh = ht and (_HEADLINE_CLASS_RE.search(cls) is not None)
                cached_t = (ht, hh)
                title_cls_cache[cls] = cached_t
            has_title_cls, has_headline_cls = cached_t
        elif cls or raw_id or testid:
            attr_blob = f"{cls} {raw_id} {testid}"
            has_title_cls = _TITLE_CLASS_RE.search(attr_blob) is not None
            has_headline_cls = has_title_cls and (_HEADLINE_CLASS_RE.search(attr_blob) is not None)
        else:
            has_title_cls = False
            has_headline_cls = False

        is_role_heading = role == "heading"
        is_itemprop_headline = "headline" in itemprop

        if not (is_heading_tag or is_role_heading or is_itemprop_headline or has_title_cls):
            continue

        # Skip huge container divs/headers with "title" in class (only leaf-like non-heading elements).
        if not (is_heading_tag or is_role_heading or is_itemprop_headline):
            if tag in {"body", "html", "main", "article", "section", "nav", "ul", "ol", "table", "form"}:
                continue
            # Avoid container divs that already wrap an h1/h2/h3 descendant.
            if any(
                isinstance(ch, Node) and ch.tag in {"h1", "h2", "h3", "p", "div", "section", "article"}
                for ch in el.children
            ):
                continue

        b_idx = _lookup_block_idx(el, ctx_page.node_to_block_idx, ctx_page.block_node_ids)
        rel_pos = (b_idx / denom_blocks) if b_idx is not None else 0.5

        if not (is_heading_tag or is_role_heading or is_itemprop_headline):
            # Non-heading title-classed elements only near top half of page.
            if rel_pos > 0.55 and not has_headline_cls:
                continue

        text = _clean_heading_text(el) if (is_heading_tag or is_role_heading) else el.spaced_text()
        if not text:
            continue
        wc = len(text.split())
        if not (is_heading_tag or is_role_heading or is_itemprop_headline):
            if wc < 1 or wc > 35:
                continue

        ctx = el.context
        is_vis = not ctx.is_hidden and not ctx.is_sr_only
        is_h1 = tag == "h1" or (is_role_heading and attrs.get("aria-level") == "1")
        first_h1 = False
        first_head = False
        if is_vis and (is_heading_tag or is_role_heading):
            if not seen_first_heading and not ctx.in_nav:
                seen_first_heading = True
                first_head = True
            if is_h1 and not seen_first_h1 and not ctx.in_nav:
                seen_first_h1 = True
                first_h1 = True

        if is_h1:
            t_rank = 4
            d_rank = 60 if is_vis else 35
        elif tag == "h2":
            t_rank = 3
            d_rank = 50 if is_vis else 30
        elif tag == "h3":
            t_rank = 2
            d_rank = 45 if is_vis else 28
        else:
            t_rank = 1
            d_rank = 42 if (is_itemprop_headline or has_headline_cls) else 38

        in_link, link_home = _element_link_info(el)
        in_related = bool(ctx.chrome_class_flags & _CHROME_RELATED_SET)
        in_card = bool(b_idx is not None and ctx_page.block_in_card[b_idx])

        visited_node_ids.add(el.node_id)
        _add_sighting(
            text,
            display_rank=d_rank,
            seen_visible=True,
            seen_in_head=False,
            tag_rank=t_rank,
            block_idx=b_idx,
            element=el,
            has_headline_attr=is_itemprop_headline or has_headline_cls,
            has_title_class=has_title_cls,
            is_first_h1=first_h1,
            is_first_heading=first_head,
            is_inside_link=in_link,
            is_link_to_home=link_home,
            in_header=ctx.in_header,
            in_main=ctx.in_main,
            in_article=ctx.in_article,
            in_nav=ctx.in_nav,
            in_footer=ctx.in_footer,
            in_aside=ctx.in_aside,
            in_related=in_related,
            in_repeated_card=in_card,
            is_hidden=not is_vis,
            rel_pos=rel_pos,
            dom_depth=el.depth,
        )

    # 2. High-recall safety net: any top-of-page AtomicBlock matching og_title / page_title_stripped.
    og_stripped = strip_site_name(meta.og_title, meta.og_site_name) if meta.og_title else None
    tw_stripped = strip_site_name(meta.twitter_title, meta.og_site_name) if meta.twitter_title else None
    head_ref_bags = [
        bag
        for t in (og_stripped, meta.og_title, meta.page_title_stripped, tw_stripped)
        if t and (bag := _make_token_bag(t)) is not None
    ]
    if head_ref_bags:
        for b in blocks[: min(num_blocks, 35)]:
            if b.is_hidden or b.word_count < 2 or b.word_count > 35:
                continue
            if b.element.node_id in visited_node_ids:
                continue
            if any(_token_f1_bag(b.text, rb) >= 0.65 for rb in head_ref_bags):
                in_link, link_home = _element_link_info(b.element)
                ctx = b.context
                _add_sighting(
                    b.text,
                    display_rank=40,
                    seen_visible=True,
                    seen_in_head=False,
                    tag_rank=1,
                    block_idx=b.block_id,
                    element=b.element,
                    is_inside_link=in_link,
                    is_link_to_home=link_home,
                    in_header=ctx.in_header,
                    in_main=ctx.in_main,
                    in_article=ctx.in_article,
                    in_nav=ctx.in_nav,
                    in_footer=ctx.in_footer,
                    in_aside=ctx.in_aside,
                    in_related=bool(ctx.chrome_class_flags & _CHROME_RELATED_SET),
                    in_repeated_card=ctx_page.block_in_card[b.block_id],
                    is_hidden=b.is_hidden or ctx.is_sr_only,
                    rel_pos=b.block_id / denom_blocks,
                    dom_depth=b.dom_depth,
                )

    # 3. Harvest <head> / structured metadata title candidates.
    jsonld_headlines: list[str] = []
    for art in meta.jsonld_articles:
        if art.headline:
            jsonld_headlines.append(art.headline)
            _add_sighting(art.headline, display_rank=26, seen_visible=False, seen_in_head=True)
        elif art.is_article_type and art.name:
            jsonld_headlines.append(art.name)
            _add_sighting(art.name, display_rank=22, seen_visible=False, seen_in_head=True)

    if og_stripped:
        _add_sighting(og_stripped, display_rank=28, seen_visible=False, seen_in_head=True)
    if meta.og_title and meta.og_title != og_stripped:
        _add_sighting(meta.og_title, display_rank=24, seen_visible=False, seen_in_head=True)
    if tw_stripped:
        _add_sighting(tw_stripped, display_rank=23, seen_visible=False, seen_in_head=True)
    if meta.twitter_title and meta.twitter_title != tw_stripped:
        _add_sighting(meta.twitter_title, display_rank=20, seen_visible=False, seen_in_head=True)
    if meta.page_title_stripped:
        _add_sighting(meta.page_title_stripped, display_rank=25, seen_visible=False, seen_in_head=True)
    if meta.page_title and meta.page_title != meta.page_title_stripped:
        _add_sighting(meta.page_title, display_rank=18, seen_visible=False, seen_in_head=True)

    # 4. Cap candidate list on giant pages while preserving all high-priority candidates.
    items = list(accums.values())
    if len(items) > MAX_TITLE_CANDIDATES:
        def _title_recall_priority(a: _TitleAccum) -> tuple[int, float]:
            tier = 0
            if a.best_tag_rank >= 4 or a.seen_in_head or a.has_headline_attr:
                tier = 2
            elif a.best_tag_rank >= 3 or a.has_title_class:
                tier = 1
            score = (
                (2.0 if not a.in_nav and not a.in_footer else -2.0)
                + (1.5 if a.in_article or a.in_main else 0.0)
                + (2.0 * max((_token_f1_bag(a.text, rb) for rb in head_ref_bags), default=0.0))
                - a.min_rel_pos
            )
            return (tier, score)

        items.sort(key=_title_recall_priority, reverse=True)
        items = items[:MAX_TITLE_CANDIDATES]

    # Sort deterministically in document order (visible first by rel_pos, then head-only).
    items.sort(key=lambda a: (0 if a.seen_visible else 1, a.min_rel_pos, -a.best_tag_rank, a.norm_key))

    num_cands = len(items)
    if num_cands == 0:
        return TitleInputs(
            candidates=[],
            features=np.zeros((0, TITLE_FEATURE_DIM), dtype=np.float32),
            text_tokens=np.zeros((0, TITLE_TOKEN_LEN), dtype=np.int32),
            page_context=ctx_page,
        )

    slug_toks = url_slug_tokens(eff_url)
    slug_bag = (
        _TokenBag(tokens=tuple(slug_toks), counts=Counter(slug_toks), length=len(slug_toks))
        if slug_toks
        else None
    )
    best_jsonld_headline = jsonld_headlines[0] if jsonld_headlines else None
    primary_head_title = og_stripped or meta.og_title or meta.page_title_stripped or best_jsonld_headline
    og_bag = _make_token_bag(meta.og_title)
    og_str_bag = _make_token_bag(og_stripped)
    pt_str_bag = _make_token_bag(meta.page_title_stripped)
    tw_bag = _make_token_bag(tw_stripped or meta.twitter_title)
    jld_bags = [bag for h in jsonld_headlines if (bag := _make_token_bag(h)) is not None]
    primary_head_bag = _make_token_bag(primary_head_title)

    feats = np.zeros((num_cands, TITLE_FEATURE_DIM), dtype=np.float32)
    candidates: list[TitleCandidate] = []
    title_texts: list[str] = []
    log_num_cands = math.log1p(num_cands)
    log_max_prose = math.log1p(ctx_page.max_contiguous_prose_words)

    for i, a in enumerate(items):
        candidates.append(
            TitleCandidate(
                text=a.text,
                norm_key=a.norm_key,
                block_idx=a.block_idx,
                element=a.element,
                seen_visible=a.seen_visible,
                seen_in_head=a.seen_in_head,
            )
        )
        words = a.text.split()
        wc = len(words)
        cc = len(a.text)
        alpha_cnt, upper_cnt = _alpha_upper_counts(a.text)

        f1_og = _token_f1_bag(a.text, og_bag)
        f1_og_str = _token_f1_bag(a.text, og_str_bag)
        f1_pt_str = _token_f1_bag(a.text, pt_str_bag)
        f1_tw = _token_f1_bag(a.text, tw_bag)
        f1_jld = max((_token_f1_bag(a.text, hb) for hb in jld_bags), default=0.0) if jld_bags else 0.0
        f1_slug = _token_f1_bag(a.text, slug_bag) if slug_bag is not None else 0.0
        _, contain_head, _ = _sim_features_bag(a.text, primary_head_bag)

        matches_site = _matches_site_brand(a.text, meta.og_site_name, eff_url)
        short_brand = (wc <= 2 and cc <= 24) and (
            matches_site or a.is_link_to_home or a.in_nav or a.in_header
        )

        if a.block_idx is not None and 0 <= a.block_idx < num_blocks:
            prose_before = pref_prose_words[a.block_idx]
            prose_after = total_prose_words - pref_prose_words[a.block_idx + 1]
            before_prose = (
                1.0
                if (ctx_page.prose_start_idx >= 0 and a.block_idx <= ctx_page.prose_start_idx)
                else 0.0
            )
            lo = max(0, a.block_idx - 5)
            hi = min(num_blocks, a.block_idx + 7)
            has_nearby_meta = any(meta_cue_block[j] for j in range(lo, hi) if j != a.block_idx)
        else:
            prose_before = 0
            prose_after = total_prose_words if a.seen_in_head else 0
            before_prose = 1.0 if a.seen_in_head else 0.0
            has_nearby_meta = False

        # Provenance & tag (0..11)
        feats[i, 0] = 1.0 if a.seen_visible else 0.0
        feats[i, 1] = 1.0 if a.seen_in_head else 0.0
        feats[i, 2] = 1.0 if a.best_tag_rank == 4 else 0.0
        feats[i, 3] = 1.0 if a.best_tag_rank == 3 else 0.0
        feats[i, 4] = 1.0 if a.best_tag_rank == 2 else 0.0
        feats[i, 5] = 1.0 if a.best_tag_rank == 1 else 0.0
        feats[i, 6] = 1.0 if a.has_headline_attr else 0.0
        feats[i, 7] = 1.0 if a.has_title_class else 0.0
        feats[i, 8] = 1.0 if a.is_first_h1 else 0.0
        feats[i, 9] = 1.0 if a.is_first_heading else 0.0
        feats[i, 10] = 1.0 if a.is_inside_link else 0.0
        feats[i, 11] = 1.0 if a.is_link_to_home else 0.0

        # Structural context (12..20)
        feats[i, 12] = 1.0 if a.in_header else 0.0
        feats[i, 13] = 1.0 if a.in_main else 0.0
        feats[i, 14] = 1.0 if a.in_article else 0.0
        feats[i, 15] = 1.0 if a.in_nav else 0.0
        feats[i, 16] = 1.0 if a.in_footer else 0.0
        feats[i, 17] = 1.0 if a.in_aside else 0.0
        feats[i, 18] = 1.0 if a.in_related else 0.0
        feats[i, 19] = 1.0 if a.in_repeated_card else 0.0
        feats[i, 20] = 1.0 if (a.seen_visible and a.is_hidden) else 0.0

        # Position & size (21..26)
        feats[i, 21] = a.min_rel_pos if a.seen_visible else 0.0
        feats[i, 22] = min(a.min_dom_depth, 30) / 30.0 if a.seen_visible else 0.0
        feats[i, 23] = math.log1p(wc)
        feats[i, 24] = math.log1p(cc)
        feats[i, 25] = (upper_cnt / alpha_cnt) if alpha_cnt > 0 else 0.0
        feats[i, 26] = 1.0 if a.text.endswith((".", "!", "?")) else 0.0

        # Metadata & URL agreement (27..35)
        feats[i, 27] = f1_og
        feats[i, 28] = f1_og_str
        feats[i, 29] = f1_pt_str
        feats[i, 30] = f1_tw
        feats[i, 31] = f1_jld
        feats[i, 32] = f1_slug
        feats[i, 33] = contain_head
        feats[i, 34] = 1.0 if matches_site else 0.0
        feats[i, 35] = 1.0 if short_brand else 0.0

        # Local prose & metadata context (36..40)
        feats[i, 36] = math.log1p(prose_after)
        feats[i, 37] = math.log1p(prose_before)
        feats[i, 38] = before_prose
        feats[i, 39] = 1.0 if has_nearby_meta else 0.0
        feats[i, 40] = math.log1p(a.sightings)

        # Page context (41..43)
        feats[i, 41] = log_num_cands
        feats[i, 42] = ctx_page.overall_link_word_ratio
        feats[i, 43] = log_max_prose

        title_texts.append(a.text)

    text_tokens = hash_text_batch(
        title_texts,
        num_buckets=TITLE_TEXT_BUCKETS,
        max_tokens=TITLE_TOKEN_LEN,
        char_ngrams=(3, 4),
        include_words=True,
    )

    return TitleInputs(
        candidates=candidates,
        features=feats,
        text_tokens=text_tokens,
        page_context=ctx_page,
    )


# ---------------------------------------------------------------------------
# Task 3: Date candidate harvesting & feature extraction
# ---------------------------------------------------------------------------


@dataclass(slots=True)
class _DateAccum:
    iso: str
    raw_examples: list[str]
    block_indices: list[int]
    visible_mentions: int = 0
    seen_visible: bool = False
    seen_in_meta: bool = False
    in_time_tag: bool = False
    has_datetime_attr: bool = False
    has_data_date_attr: bool = False
    has_itemprop_published: bool = False
    has_itemprop_modified: bool = False
    in_head_meta_pub: bool = False
    in_head_jsonld_pub: bool = False
    in_body_jsonld_pub: bool = False
    in_meta_or_jsonld_mod: bool = False
    jsonld_pub_eq_mod: bool = False
    jsonld_article_matches_page: bool = False
    matches_url_date: bool = False
    visible_in_article: bool = False
    visible_in_main: bool = False
    visible_in_header: bool = False
    visible_in_footer: bool = False
    visible_in_aside: bool = False
    visible_in_sidebar: bool = False
    visible_in_nav: bool = False
    visible_in_related: bool = False
    visible_in_repeated_card: bool = False
    visible_in_code: bool = False
    visible_in_headline: bool = False
    visible_in_author_elem: bool = False
    visible_is_hidden: bool = True
    min_abs_dist_title: int | None = None
    before_title: bool = False
    after_title: bool = False
    before_main_prose: bool = False
    after_main_prose: bool = False
    min_rel_pos: float = 1.0
    has_published_cue: bool = False
    has_updated_cue: bool = False
    has_copyright_cue: bool = False
    has_reading_time_cue: bool = False
    has_byline_cue: bool = False
    is_press_dateline: bool = False
    is_ambiguous_numeric: bool = False
    is_epoch_ms: bool = False
    is_textless_time: bool = False
    in_editors_note: bool = False
    context_snippets: list[str] | None = None


def _extract_extra_date_attrs(node: Node) -> list[tuple[ParsedDate, str]]:
    """Extract structured date attributes including ``data-published-date`` and friends."""
    attrs = node.attrs
    if not attrs:
        return []
    out: list[tuple[ParsedDate, str]] = []
    primary = extract_date_from_element(node)
    if primary is not None:
        src = (
            "datetime"
            if "datetime" in attrs
            else ("data_ymd" if ("data-year" in attrs and "data-month" in attrs) else "data_attr")
        )
        out.append((primary, src))

    # Also check attributes not covered by dates.extract_date_from_element
    # (e.g., LinkedIn's data-published-date="2026-1-21").
    for key in ("data-published-date", "data-updated-date", "data-modified-date", "data-created-date", "pubdate"):
        val = attrs.get(key)
        if val:
            parsed = parse_date_string(val, allow_epoch=True)
            if parsed is not None:
                out.append((parsed, key))
    return out


def _in_heading_ancestor(node: Node) -> bool:
    cur: Node | None = node
    while cur is not None and cur.tag not in {"body", "html", "#document"}:
        if cur.tag in HEADING_TAGS:
            return True
        cur = cur.parent
    return False


def _jsonld_matches_page(
    art_headline: str | None,
    art_name: str | None,
    art_url: str | None,
    page_title: str,
    page_url: str | None,
    total_articles: int,
) -> bool:
    if total_articles <= 1:
        return True
    if page_url and art_url:
        try:
            p1 = urlparse(page_url).path.rstrip("/").lower()
            p2 = urlparse(art_url).path.rstrip("/").lower()
            if p1 and p2 and (p1 == p2 or p1.endswith(p2) or p2.endswith(p1)):
                return True
        except ValueError:
            pass
    ref = art_headline or art_name
    if ref and page_title and token_f1(ref, page_title) >= 0.5:
        return True
    return False


def extract_date_candidates(
    root: Node,
    blocks: list[AtomicBlock],
    meta: PageMetadata,
    title_block_idx: int | None = None,
    url: str | None = None,
    *,
    page_ctx: PageContext | None = None,
) -> DateInputs:
    """Harvest every parseable date mention across DOM + metadata + URL, grouped by ``YYYY-MM-DD``."""
    ctx_page = page_ctx if page_ctx is not None else build_page_context(root, blocks, meta, url=url)
    eff_url = ctx_page.url
    eff_title_idx = title_block_idx if title_block_idx is not None else ctx_page.best_heading_idx
    num_blocks = len(blocks)
    denom_blocks = max(num_blocks - 1, 1)

    accums: dict[str, _DateAccum] = {}

    def _get(iso: str) -> _DateAccum:
        acc = accums.get(iso)
        if acc is None:
            acc = _DateAccum(iso=iso, raw_examples=[], block_indices=[], context_snippets=[])
            accums[iso] = acc
        return acc

    def _record_visible(
        parsed: ParsedDate,
        *,
        node: Node | None,
        b_idx: int | None,
        snippet: str,
        in_time: bool = False,
        has_dt_attr: bool = False,
        has_data_attr: bool = False,
        ip_pub: bool = False,
        ip_mod: bool = False,
        textless_time: bool = False,
        extra_pub_cue: bool = False,
        extra_upd_cue: bool = False,
        attr_context: str = "",
    ) -> None:
        # Quoted email headers date the message, not the enclosing essay.
        if b_idx is not None and 0 <= b_idx < num_blocks:
            blk = blocks[b_idx]
            if (
                blk.tag == "pre"
                and re.search(r"(?im)^from:", blk.text)
                and re.search(r"(?im)^date:", blk.text)
            ):
                return
        acc = _get(parsed.iso)
        acc.seen_visible = True
        acc.visible_mentions += 1
        if parsed.raw_match and len(acc.raw_examples) < 5 and parsed.raw_match not in acc.raw_examples:
            acc.raw_examples.append(parsed.raw_match)
        if b_idx is not None and b_idx not in acc.block_indices:
            acc.block_indices.append(b_idx)

        acc.in_time_tag = acc.in_time_tag or in_time
        acc.has_datetime_attr = acc.has_datetime_attr or has_dt_attr
        acc.has_data_date_attr = acc.has_data_date_attr or has_data_attr
        acc.has_itemprop_published = acc.has_itemprop_published or ip_pub
        acc.has_itemprop_modified = acc.has_itemprop_modified or ip_mod
        acc.is_textless_time = acc.is_textless_time or textless_time

        ctx = (
            node.context
            if node is not None
            else (blocks[b_idx].context if b_idx is not None and b_idx < num_blocks else None)
        )
        if ctx is not None:
            if not ctx.is_hidden and not ctx.is_sr_only:
                acc.visible_is_hidden = False
            acc.visible_in_article = acc.visible_in_article or ctx.in_article
            acc.visible_in_main = acc.visible_in_main or ctx.in_main
            acc.visible_in_header = acc.visible_in_header or ctx.in_header
            acc.visible_in_footer = acc.visible_in_footer or ctx.in_footer
            acc.visible_in_aside = acc.visible_in_aside or ctx.in_aside
            acc.visible_in_sidebar = acc.visible_in_sidebar or ctx.in_aside or ("sidebar" in ctx.chrome_class_flags)
            acc.visible_in_nav = acc.visible_in_nav or ctx.in_nav
            acc.visible_in_related = acc.visible_in_related or bool(ctx.chrome_class_flags & _CHROME_RELATED_SET)
            acc.visible_in_code = acc.visible_in_code or ctx.in_code
            acc.visible_in_author_elem = acc.visible_in_author_elem or (
                "author" in ctx.extraction_class_flags or "byline" in ctx.extraction_class_flags
            )
        if b_idx is not None and 0 <= b_idx < num_blocks:
            if ctx_page.block_in_card[b_idx]:
                acc.visible_in_repeated_card = True
            rel_pos = b_idx / denom_blocks
            if rel_pos < acc.min_rel_pos:
                acc.min_rel_pos = rel_pos
            if eff_title_idx is not None:
                dist = b_idx - eff_title_idx
                adist = abs(dist)
                if acc.min_abs_dist_title is None or adist < acc.min_abs_dist_title:
                    acc.min_abs_dist_title = adist
                if dist < 0:
                    acc.before_title = True
                elif dist > 0:
                    acc.after_title = True
                if b_idx == eff_title_idx:
                    acc.visible_in_headline = True
            if ctx_page.prose_start_idx >= 0 and b_idx <= ctx_page.prose_start_idx:
                acc.before_main_prose = True
            if ctx_page.prose_end_idx >= 0 and b_idx >= ctx_page.prose_end_idx:
                acc.after_main_prose = True

        if node is not None and _in_heading_ancestor(node):
            acc.visible_in_headline = True

        acc.has_published_cue = acc.has_published_cue or parsed.has_published_cue or extra_pub_cue
        acc.has_updated_cue = acc.has_updated_cue or parsed.has_updated_cue or extra_upd_cue
        acc.has_reading_time_cue = acc.has_reading_time_cue or parsed.has_reading_time
        acc.is_press_dateline = acc.is_press_dateline or parsed.is_press_dateline
        acc.is_ambiguous_numeric = acc.is_ambiguous_numeric or parsed.is_ambiguous
        acc.is_epoch_ms = acc.is_epoch_ms or (parsed.format_kind in {"epoch_ms", "epoch_s"})

        if snippet:
            if _COPYRIGHT_LEGAL_RE.search(snippet):
                acc.has_copyright_cue = True
            if _DATE_BYLINE_CUE_RE.search(snippet):
                acc.has_byline_cue = True
            if _EDITORS_NOTE_RE.search(snippet):
                acc.in_editors_note = True
            if acc.context_snippets is not None and len(acc.context_snippets) < 3:
                full_snip = f"{snippet} {attr_context}".strip() if attr_context else snippet
                acc.context_snippets.append(full_snip)
        elif attr_context and acc.context_snippets is not None and len(acc.context_snippets) < 3:
            acc.context_snippets.append(attr_context)

    # 1. Scan ALL elements in <body> for <time>, datetime, data-*, itemprop date attributes.
    body = root.find("body") or root
    seen_el_block_iso: set[tuple[int | None, str]] = set()

    for el in body.iter_elements(skip_tags=NON_VISIBLE_TAGS):
        tag = el.tag
        attrs = el.attrs
        is_time = tag == "time"
        itemprop = (attrs.get("itemprop") or "").lower() if attrs else ""
        has_date_ip = "date" in itemprop
        has_date_attr = bool(attrs and any(k in attrs for k in _DATA_DATE_ATTRS))
        if not (is_time or has_date_attr or has_date_ip):
            continue

        b_idx = _lookup_block_idx(el, ctx_page.node_to_block_idx, ctx_page.block_node_ids)
        ip_pub = ("datepublished" in itemprop) or ("datecreated" in itemprop)
        ip_mod = "datemodified" in itemprop
        cls_attr = attrs.get("class", "") if attrs else ""
        attr_ctx = f"{tag} {cls_attr} {itemprop}".strip()
        el_text = el.spaced_text()
        parent_text = ""
        if el.parent is not None and len(el_text) < 120:
            pt = el.parent.spaced_text()
            if len(pt) <= 240:
                parent_text = pt
        snippet = parent_text or el_text

        extra_pub = ip_pub or ("publish" in cls_attr.lower()) or bool(
            attrs and ("data-published-date" in attrs or "data-published" in attrs or "data-publish-date" in attrs)
        )
        extra_upd = ip_mod or ("updated" in cls_attr.lower() or "modified" in cls_attr.lower()) or bool(
            attrs and ("data-updated-date" in attrs or "data-modified-date" in attrs)
        )

        extracted_attrs = _extract_extra_date_attrs(el)
        for parsed, src_kind in extracted_attrs:
            seen_el_block_iso.add((b_idx, parsed.iso))
            _record_visible(
                parsed,
                node=el,
                b_idx=b_idx,
                snippet=snippet[:200],
                in_time=is_time,
                has_dt_attr=(src_kind == "datetime"),
                has_data_attr=(src_kind != "datetime"),
                ip_pub=ip_pub,
                ip_mod=ip_mod,
                textless_time=(is_time and not el_text),
                extra_pub_cue=extra_pub,
                extra_upd_cue=extra_upd,
                attr_context=attr_ctx,
            )

        # Also parse text inside <time> or itemprop=date* element (catches text vs datetime TZ diff or missing attr).
        if el_text and len(el_text) <= 250 and _DATE_PREFILTER_RE.search(el_text):
            for parsed in extract_date_mentions_from_text(el_text):
                if (b_idx, parsed.iso) in seen_el_block_iso and extracted_attrs:
                    # Already recorded for this exact block+iso via attribute; still capture linguistic cues from text.
                    acc = _get(parsed.iso)
                    acc.has_published_cue = acc.has_published_cue or parsed.has_published_cue
                    acc.has_updated_cue = acc.has_updated_cue or parsed.has_updated_cue
                    acc.has_reading_time_cue = acc.has_reading_time_cue or parsed.has_reading_time
                    continue
                seen_el_block_iso.add((b_idx, parsed.iso))
                _record_visible(
                    parsed,
                    node=el,
                    b_idx=b_idx,
                    snippet=snippet[:200],
                    in_time=is_time,
                    ip_pub=ip_pub,
                    ip_mod=ip_mod,
                    extra_pub_cue=extra_pub,
                    extra_upd_cue=extra_upd,
                    attr_context=attr_ctx,
                )

    # 2. Scan ALL AtomicBlocks (including footer, aside, sidebar, header, headings!).
    for i, b in enumerate(blocks):
        text = b.text
        cc = b.char_count
        if cc == 0:
            continue
        # Scan full block if <= 600 chars, or <= 800 chars if near title/prose start (press datelines!),
        # or prefix 240 chars of long early prose blocks (press dateline opening a long paragraph).
        is_near_lead = (
            (eff_title_idx is not None and abs(i - eff_title_idx) <= 8)
            or (ctx_page.prose_start_idx >= 0 and abs(i - ctx_page.prose_start_idx) <= 3)
            or i < 15
        )
        if cc <= 600:
            scan_text = text
        elif is_near_lead:
            scan_text = text[:800] if cc <= 800 else text[:260]
        else:
            continue

        if _DATE_PREFILTER_RE.search(scan_text) is None:
            continue
        mentions = extract_date_mentions_from_text(scan_text)
        if not mentions:
            continue

        b_cls = " ".join(b.ancestor_classes[:4])
        attr_ctx = f"{b.tag} {b_cls}".strip()
        for parsed in mentions:
            if (i, parsed.iso) in seen_el_block_iso:
                # Merge any block-level linguistic cues without double-counting the same element sighting.
                acc = _get(parsed.iso)
                acc.has_published_cue = acc.has_published_cue or parsed.has_published_cue
                acc.has_updated_cue = acc.has_updated_cue or parsed.has_updated_cue
                acc.has_reading_time_cue = acc.has_reading_time_cue or parsed.has_reading_time
                acc.is_press_dateline = acc.is_press_dateline or parsed.is_press_dateline
                lo = max(0, parsed.start - 60)
                hi = min(len(scan_text), parsed.end + 60)
                local_snip = scan_text[lo:hi]
                if _COPYRIGHT_LEGAL_RE.search(local_snip):
                    acc.has_copyright_cue = True
                if _DATE_BYLINE_CUE_RE.search(local_snip):
                    acc.has_byline_cue = True
                if _EDITORS_NOTE_RE.search(local_snip):
                    acc.in_editors_note = True
                continue

            lo = max(0, parsed.start - 60)
            hi = min(len(scan_text), parsed.end + 60)
            local_snip = scan_text[lo:hi]
            _record_visible(
                parsed,
                node=b.element,
                b_idx=i,
                snippet=local_snip,
                in_time=(b.element.tag == "time"),
                attr_context=attr_ctx,
            )

    # 3. Scan <meta> dates and JSON-LD dates across <head> and <body>.
    head_pub_isos: set[str] = set()

    for md in meta.meta_dates:
        parsed = parse_date_string(md.raw_value, allow_epoch=True)
        if parsed is None:
            continue
        acc = _get(parsed.iso)
        acc.seen_in_meta = True
        if parsed.raw_match and len(acc.raw_examples) < 5 and parsed.raw_match not in acc.raw_examples:
            acc.raw_examples.append(parsed.raw_match)
        if md.is_modified_only:
            acc.in_meta_or_jsonld_mod = True
        else:
            if md.in_head:
                acc.in_head_meta_pub = True
                head_pub_isos.add(parsed.iso)
            else:
                acc.in_body_jsonld_pub = True
        if acc.context_snippets is not None and len(acc.context_snippets) < 3:
            acc.context_snippets.append(f"meta {md.source_key}")

    total_jld = len(meta.jsonld_articles)
    for art in meta.jsonld_articles:
        matches_page = _jsonld_matches_page(
            art.headline, art.name, art.url, ctx_page.best_title_text, eff_url, total_jld
        )
        p_pub = parse_date_string(art.date_published, allow_epoch=True) if art.date_published else None
        p_cre = parse_date_string(art.date_created, allow_epoch=True) if art.date_created else None
        p_mod = parse_date_string(art.date_modified, allow_epoch=True) if art.date_modified else None
        pub_eq_mod = bool(p_pub and p_mod and p_pub.iso == p_mod.iso)

        for p_item, kind in ((p_pub, "pub"), (p_cre, "cre"), (p_mod, "mod")):
            if p_item is None:
                continue
            acc = _get(p_item.iso)
            acc.seen_in_meta = True
            if p_item.raw_match and len(acc.raw_examples) < 5 and p_item.raw_match not in acc.raw_examples:
                acc.raw_examples.append(p_item.raw_match)
            if matches_page:
                acc.jsonld_article_matches_page = True
            if kind in ("pub", "cre"):
                if art.in_head:
                    acc.in_head_jsonld_pub = True
                    if matches_page:
                        head_pub_isos.add(p_item.iso)
                else:
                    acc.in_body_jsonld_pub = True
                if pub_eq_mod:
                    acc.jsonld_pub_eq_mod = True
            else:
                acc.in_meta_or_jsonld_mod = True
                if pub_eq_mod:
                    acc.jsonld_pub_eq_mod = True
            if acc.context_snippets is not None and len(acc.context_snippets) < 3:
                acc.context_snippets.append(f"jsonld {'head' if art.in_head else 'body'} {kind}")

    # 4. Scan URL date.
    u_date = _extract_url_date(eff_url)
    if u_date is not None:
        acc = _get(u_date)
        acc.matches_url_date = True
        if u_date not in acc.raw_examples:
            acc.raw_examples.append(u_date)
        if acc.context_snippets is not None and len(acc.context_snippets) < 3:
            acc.context_snippets.append("url_date")

    # 5. Cap if an unusually huge page has > 64 unique dates.
    items = list(accums.values())
    if len(items) > MAX_DATE_CANDIDATES:
        def _date_recall_priority(a: _DateAccum) -> tuple[int, float]:
            tier = 0
            if (
                a.in_head_meta_pub
                or a.in_head_jsonld_pub
                or a.in_time_tag
                or a.has_datetime_attr
                or a.has_data_date_attr
                or a.has_itemprop_published
                or a.matches_url_date
            ):
                tier = 2
            elif a.seen_visible and not a.visible_in_footer and not a.visible_in_related:
                tier = 1
            dist_bonus = 1.0 / (1.0 + (a.min_abs_dist_title if a.min_abs_dist_title is not None else 50))
            return (tier, dist_bonus - a.min_rel_pos)

        items.sort(key=_date_recall_priority, reverse=True)
        items = items[:MAX_DATE_CANDIDATES]

    items.sort(key=lambda a: (0 if a.seen_visible else 1, a.min_rel_pos, a.iso))

    num_cands = len(items)
    if num_cands == 0:
        return DateInputs(
            candidates=[],
            features=np.zeros((0, DATE_FEATURE_DIM), dtype=np.float32),
            context_tokens=np.zeros((0, DATE_TOKEN_LEN), dtype=np.int32),
            page_context=ctx_page,
        )

    has_any_visible_date = any(a.seen_visible and not a.visible_is_hidden for a in items)
    min_iso = min(a.iso for a in items)
    max_iso = max(a.iso for a in items)
    head_pub_dates = [dt.date.fromisoformat(iso) for iso in head_pub_isos]

    feats = np.zeros((num_cands, DATE_FEATURE_DIM), dtype=np.float32)
    candidates: list[DateCandidate] = []
    date_ctx_texts: list[str] = []
    log_unique_dates = math.log1p(num_cands)
    log_time_tags = math.log1p(ctx_page.time_tag_count)
    log_max_prose = math.log1p(ctx_page.max_contiguous_prose_words)

    for i, a in enumerate(items):
        candidates.append(
            DateCandidate(
                iso=a.iso,
                raw_examples=tuple(a.raw_examples),
                block_indices=tuple(sorted(a.block_indices)),
                seen_visible=a.seen_visible,
                seen_in_meta=a.seen_in_meta,
            )
        )
        agrees_exact = a.iso in head_pub_isos
        agrees_1d = agrees_exact
        if not agrees_1d and head_pub_dates:
            cand_dt = dt.date.fromisoformat(a.iso)
            agrees_1d = any(abs((cand_dt - hd).days) <= 1 for hd in head_pub_dates)

        dist_title_norm = (
            min(a.min_abs_dist_title, 50) / 50.0
            if a.min_abs_dist_title is not None
            else 1.0
        )

        # Sighting & attribute provenance (0..11)
        feats[i, 0] = math.log1p(a.visible_mentions)
        feats[i, 1] = 1.0 if a.in_time_tag else 0.0
        feats[i, 2] = 1.0 if a.has_datetime_attr else 0.0
        feats[i, 3] = 1.0 if a.has_data_date_attr else 0.0
        feats[i, 4] = 1.0 if a.has_itemprop_published else 0.0
        feats[i, 5] = 1.0 if a.has_itemprop_modified else 0.0
        feats[i, 6] = 1.0 if a.in_head_meta_pub else 0.0
        feats[i, 7] = 1.0 if a.in_head_jsonld_pub else 0.0
        feats[i, 8] = 1.0 if a.in_body_jsonld_pub else 0.0
        feats[i, 9] = 1.0 if a.in_meta_or_jsonld_mod else 0.0
        feats[i, 10] = 1.0 if a.jsonld_pub_eq_mod else 0.0
        feats[i, 11] = 1.0 if a.matches_url_date else 0.0

        # Visible DOM context (12..23)
        feats[i, 12] = 1.0 if a.visible_in_article else 0.0
        feats[i, 13] = 1.0 if a.visible_in_main else 0.0
        feats[i, 14] = 1.0 if a.visible_in_header else 0.0
        feats[i, 15] = 1.0 if a.visible_in_footer else 0.0
        feats[i, 16] = 1.0 if a.visible_in_aside else 0.0
        feats[i, 17] = 1.0 if a.visible_in_sidebar else 0.0
        feats[i, 18] = 1.0 if a.visible_in_nav else 0.0
        feats[i, 19] = 1.0 if a.visible_in_related else 0.0
        feats[i, 20] = 1.0 if a.visible_in_repeated_card else 0.0
        feats[i, 21] = 1.0 if a.visible_in_code else 0.0
        feats[i, 22] = 1.0 if a.visible_in_headline else 0.0
        feats[i, 23] = 1.0 if a.visible_in_author_elem else 0.0

        # Position & layout (24..29)
        feats[i, 24] = dist_title_norm
        feats[i, 25] = 1.0 if a.before_title else 0.0
        feats[i, 26] = 1.0 if a.after_title else 0.0
        feats[i, 27] = 1.0 if a.before_main_prose else 0.0
        feats[i, 28] = 1.0 if a.after_main_prose else 0.0
        feats[i, 29] = a.min_rel_pos if a.seen_visible else 1.0

        # Linguistic & format cues (30..39)
        feats[i, 30] = 1.0 if a.has_published_cue else 0.0
        feats[i, 31] = 1.0 if a.has_updated_cue else 0.0
        feats[i, 32] = 1.0 if a.has_copyright_cue else 0.0
        feats[i, 33] = 1.0 if a.has_reading_time_cue else 0.0
        feats[i, 34] = 1.0 if a.has_byline_cue else 0.0
        feats[i, 35] = 1.0 if a.is_press_dateline else 0.0
        feats[i, 36] = 1.0 if a.is_ambiguous_numeric else 0.0
        feats[i, 37] = 1.0 if a.is_epoch_ms else 0.0
        feats[i, 38] = 1.0 if a.is_textless_time else 0.0
        feats[i, 39] = 1.0 if a.in_editors_note else 0.0

        # Cross-candidate & metadata agreement (40..45)
        feats[i, 40] = 1.0 if agrees_exact else 0.0
        feats[i, 41] = 1.0 if agrees_1d else 0.0
        feats[i, 42] = 1.0 if has_any_visible_date else 0.0
        feats[i, 43] = log_unique_dates
        feats[i, 44] = 1.0 if a.iso == min_iso else 0.0
        feats[i, 45] = 1.0 if a.iso == max_iso else 0.0

        # Additional context & page stats (46..51)
        feats[i, 46] = 1.0 if a.seen_visible else 0.0
        feats[i, 47] = 1.0 if a.jsonld_article_matches_page else 0.0
        feats[i, 48] = 1.0 if (a.seen_visible and a.visible_is_hidden) else 0.0
        feats[i, 49] = log_time_tags
        feats[i, 50] = ctx_page.overall_link_word_ratio
        feats[i, 51] = log_max_prose

        date_ctx_texts.append(" ".join(a.context_snippets) if a.context_snippets else "")

    ctx_tokens = hash_text_batch(
        date_ctx_texts,
        num_buckets=DATE_CONTEXT_BUCKETS,
        max_tokens=DATE_TOKEN_LEN,
        char_ngrams=(3,),
        include_words=True,
    )

    return DateInputs(
        candidates=candidates,
        features=feats,
        context_tokens=ctx_tokens,
        page_context=ctx_page,
    )


# ---------------------------------------------------------------------------
# Task 4: Author candidate harvesting & feature extraction
# ---------------------------------------------------------------------------


@dataclass(slots=True)
class _AuthorAccum:
    name: str
    norm_key: str
    name_quality: int
    block_indices: list[int]
    seen_visible: bool = False
    seen_in_meta: bool = False
    visible_sightings: int = 0
    has_rel_author: bool = False
    has_itemprop_author: bool = False
    has_author_class_or_id: bool = False
    has_byline_class_or_id: bool = False
    has_meta_class_or_id: bool = False
    has_author_href: bool = False
    has_social_profile_href: bool = False
    is_category_or_tag_href: bool = False
    in_link: bool = False
    in_address_or_dl: bool = False
    in_button: bool = False
    in_heading_tag: bool = False
    in_avatar_or_bio_block: bool = False
    in_jsonld_head: bool = False
    in_jsonld_body: bool = False
    jsonld_is_person: bool = False
    jsonld_is_org: bool = False
    jsonld_has_url: bool = False
    jsonld_article_matches_page: bool = False
    in_meta_author: bool = False
    in_article_author: bool = False
    in_twitter_data: bool = False
    meta_in_head: bool = False
    in_article: bool = False
    in_main: bool = False
    in_header: bool = False
    in_footer: bool = False
    in_aside: bool = False
    in_nav: bool = False
    in_related: bool = False
    in_comment: bool = False
    in_repeated_card: bool = False
    is_hidden: bool = True
    min_rel_pos: float = 1.0
    min_dist_title: int | None = None
    before_title: bool = False
    min_dist_date: int | None = None
    before_main_prose: bool = False
    after_main_prose: bool = False
    near_prose_end: bool = False
    had_by_prefix: bool = False
    has_explicit_author_label: bool = False
    had_role_suffix: bool = False
    had_embedded_date: bool = False
    had_reading_time: bool = False
    had_handle: bool = False
    had_secondary_credit: bool = False
    has_primary_visible_sighting: bool = False
    has_secondary_role_sighting: bool = False
    is_pure_secondary_role_card: bool = False
    is_org_like: bool = False
    max_group_size: int = 1
    min_prose_delta: float = 1.0
    context_bag: list[str] | None = None


def _extract_dom_segments(node: Node, *, max_segments: int = 200) -> list[str]:
    """Extract ordered leaf text segments and block boundaries for ``clean_author_span``.

    Separates sibling inline elements (e.g. ``<a>Alice</a><a>Bob</a>``) cleanly so
    adjacent author names never glue together.
    """
    segments: list[str] = []

    def walk(cur: Node) -> None:
        if len(segments) >= max_segments:
            return
        for child in cur.children:
            if len(segments) >= max_segments:
                return
            if isinstance(child, str):
                s = re.sub(r"\s+", " ", child).strip()
                if s:
                    segments.append(s)
                continue
            ctag = child.tag
            if ctag in NON_VISIBLE_TAGS:
                continue
            if child.context.is_hidden and not child.context.is_sr_only:
                continue
            if ctag == "br":
                segments.append("\n")
                continue
            is_blk = ctag in BLOCK_TAGS
            if is_blk and segments and segments[-1] != "\n":
                segments.append("\n")
            walk(child)
            if is_blk and segments and segments[-1] != "\n":
                segments.append("\n")

    walk(node)
    return segments


def _display_name_quality(name: str, *, seen_visible: bool) -> int:
    """Rank display forms for the same normalized author key (higher = nicer casing/accents)."""
    score = 20 if seen_visible else 10
    if any(ord(c) > 127 for c in name):
        score += 4
    if any(c.isupper() for c in name) and any(c.islower() for c in name):
        score += 6
    elif name.isupper():
        score -= 2
    if "." in name or "-" in name or "'" in name:
        score += 1
    return score


def _is_plausible_author_name(
    name: str,
    *,
    strict_provenance: bool,
    best_title_bag: _TokenBag | None,
) -> bool:
    """Lightweight noise filter preserving >= 99.5% recall while pruning obvious non-names."""
    if not name or len(name) < 2 or len(name) > 85:
        return False
    if not any(ch.isalpha() for ch in name):
        return False
    words = name.split()
    if not words or len(words) > 9:
        return False
    # Reject 2-char alphanumeric code tokens like "T1", "v2", "A1" unless real handle.
    if len(words) == 1 and len(name) <= 3 and any(ch.isdigit() for ch in name) and not name.startswith("@"):
        return False
    # Reject numeric metric phrases like "1.5M ratings", "10K views", "500+ stars"
    if len(words) >= 2 and words[0][0].isdigit():
        return False
    low = name.lower().strip(" .,:;|-–—")
    if low in _AUTHOR_UI_STOPWORDS:
        return False
    if strict_provenance:
        return True
    if len(words) >= 3 and best_title_bag is not None and _token_f1_bag(name, best_title_bag) >= 0.85:
        return False
    # Reject standalone dates (e.g. "Aug 26, 2026" or "2026-09-14").
    if _DATE_PREFILTER_RE.search(name):
        parsed = parse_date_string(name, allow_epoch=False)
        if parsed is not None and len(parsed.raw_match) >= len(name.strip()) - 4:
            return False
    if _READING_TIME_ONLY_RE.match(name):
        return False
    if _COPYRIGHT_LEGAL_RE.search(name):
        return False
    if _CTA_SUBSCRIBE_RE.search(name) or _PREV_NEXT_NAV_RE.search(name):
        return False
    return True


def _is_titlecase_name(name: str) -> bool:
    words = name.split()
    if not words:
        return False
    cap_count = 0
    for w in words:
        clean = w.strip("().,'\"-")
        if not clean:
            continue
        if clean.lower() in _NAME_PARTICLES:
            cap_count += 1
            continue
        if clean[0].isupper() and (len(clean) <= 2 or not clean.isupper()):
            cap_count += 1
    return cap_count == len(words)


def _node_href_signals(node: Node) -> tuple[bool, bool, bool, str]:
    """Return ``(in_link, has_author_href, has_social_href, href_context_tokens)``."""
    href = ""
    in_link = False
    cur: Node | None = node
    steps = 0
    while cur is not None and cur.tag != "#document" and steps < 5:
        if cur.tag == "a":
            in_link = True
            href = (cur.attrs.get("href") or "").strip()
            break
        cur = cur.parent
        steps += 1
    if not in_link:
        # Check direct child <a> if node wraps a single link.
        links = [c for c in node.children if isinstance(c, Node) and c.tag == "a"]
        if len(links) == 1:
            in_link = True
            href = (links[0].attrs.get("href") or "").strip()

    if not href:
        return in_link, False, False, ""

    is_generic_social = bool(_GENERIC_SOCIAL_HREF_RE.search(href))
    has_social = (not is_generic_social) and bool(_SOCIAL_PROFILE_HREF_RE.search(href))
    has_author = (not is_generic_social) and bool(_AUTHOR_HREF_RE.search(href))

    try:
        path_toks = " ".join(_alnum_tokens(unquote(urlparse(href).path or ""))[:6])
    except ValueError:
        path_toks = ""
    return in_link, has_author, has_social, path_toks


def _node_attr_signals(node: Node) -> tuple[bool, bool, bool, bool, bool, bool, bool, str]:
    """Return ``(rel_author, itemprop_author, author_cls, byline_cls, meta_cls, bio_cls, nav_cls, ctx_str)``."""
    rel_author = False
    ip_author = False
    author_cls = False
    byline_cls = False
    meta_cls = False
    bio_cls = False
    nav_cls = False
    ctx_parts: list[str] = []

    cur: Node | None = node
    depth = 0
    while cur is not None and cur.tag not in {"body", "html", "#document"} and depth < 6:
        attrs = cur.attrs
        if attrs:
            cls = attrs.get("class", "")
            raw_id = attrs.get("id", "")
            testid = attrs.get("data-testid", "")
            aria = attrs.get("aria-label", "")
            data_author = any(
                (k.startswith("data-") and ("author" in v.lower() or "byline" in v.lower()))
                for k, v in attrs.items()
                if k != "data-testid" and len(v) <= 40
            )
            blob = f"{cls} {raw_id} {testid} {aria}".strip()
            if blob and _NAV_CLASS_RE.search(blob):
                nav_cls = True
            if depth < 4:
                if data_author:
                    author_cls = True
                rel = attrs.get("rel", "").lower().split()
                if "author" in rel:
                    rel_author = True
                ip = attrs.get("itemprop", "").lower()
                if "author" in ip or "creator" in ip:
                    ip_author = True
                if blob:
                    if depth < 2:
                        ctx_parts.append(blob[:80])
                    if _AUTHOR_STRONG_ATTR_RE.search(blob):
                        author_cls = True
                    if "byline" in blob.lower() or "by-line" in blob.lower() or "by_line" in blob.lower():
                        byline_cls = True
                    if _AUTHOR_WEAK_ATTR_RE.search(blob):
                        meta_cls = True
                    if _BIO_CLASS_RE.search(blob):
                        bio_cls = True
        cur = cur.parent
        depth += 1

    return rel_author, ip_author, author_cls, byline_cls, meta_cls, bio_cls, nav_cls, " ".join(ctx_parts)


def _auto_detect_date_blocks(blocks: list[AtomicBlock]) -> list[int]:
    """Fast lightweight date-block locator when caller doesn't pass ``date_block_indices``."""
    indices: list[int] = []
    for i, b in enumerate(blocks):
        if b.char_count > 300:
            continue
        ef = b.context.extraction_class_flags
        if "time" in ef or "date" in ef or "publish" in ef:
            indices.append(i)
        elif _DATE_PREFILTER_RE.search(b.text) is not None and extract_date_mentions_from_text(b.text):
            indices.append(i)
    return indices


def extract_author_candidates(
    root: Node,
    blocks: list[AtomicBlock],
    meta: PageMetadata,
    title_block_idx: int | None = None,
    date_block_indices: Sequence[int] | None = None,
    *,
    url: str | None = None,
    page_ctx: PageContext | None = None,
) -> AuthorInputs:
    """Harvest every plausible candidate author across unstripped DOM + metadata and featurize."""
    ctx_page = page_ctx if page_ctx is not None else build_page_context(root, blocks, meta, url=url)
    eff_url = ctx_page.url
    eff_title_idx = title_block_idx if title_block_idx is not None else ctx_page.best_heading_idx
    eff_date_indices: list[int] = (
        list(date_block_indices)
        if date_block_indices is not None
        else _auto_detect_date_blocks(blocks)
    )
    num_blocks = len(blocks)
    denom_blocks = max(num_blocks - 1, 1)
    best_title_bag = _make_token_bag(ctx_page.best_title_text)

    # Prefer non-card / non-related date blocks for proximity expansion so related-post
    # card grids don't expand author proximity over dozens of unrelated blocks.
    prox_date_indices = [
        d
        for d in eff_date_indices
        if 0 <= d < num_blocks
        and not ctx_page.block_in_card[d]
        and not (blocks[d].context.chrome_class_flags & _CHROME_RELATED_SET)
        and not blocks[d].context.in_footer
    ]
    if not prox_date_indices:
        prox_date_indices = eff_date_indices

    accums: dict[str, _AuthorAccum] = {}
    span_cache: dict[tuple[str, tuple[str, ...]], CleanedAuthorSpan] = {}

    def _clean_cached(raw_text: str, segs: list[str] | None) -> CleanedAuthorSpan:
        # Collapse single-segment lists so parent wrapper & leaf element share cache keys.
        if segs and len(segs) == 1:
            raw_text = segs[0]
            segs = None
        seg_key = tuple(segs) if segs else ()
        cache_key = (raw_text if not seg_key else "", seg_key)
        hit = span_cache.get(cache_key)
        if hit is not None:
            return hit
        # Sound fast path for plain 2-3 word Title Case ASCII names with zero contamination.
        if not seg_key:
            s = raw_text.strip()
            if (
                3 <= len(s) <= 45
                and _FAST_CLEAN_NAME_RE.match(s) is not None
                and all(w.lower() not in _FAST_NAME_SKIP_WORDS for w in s.split())
            ):
                res = CleanedAuthorSpan(names=[s], is_org_like=False)
                span_cache[cache_key] = res
                return res
        res = clean_author_span(raw_text, segments=segs if segs else None)
        span_cache[cache_key] = res
        return res

    def _min_date_dist(b_idx: int | None) -> int | None:
        if b_idx is None or not eff_date_indices:
            return None
        return min(abs(b_idx - d) for d in eff_date_indices)

    def _record_dom_span(
        node: Node,
        raw_text: str,
        segs: list[str] | None,
        b_idx: int | None,
        *,
        in_address_or_dl: bool = False,
        extra_attr_ctx: str = "",
    ) -> None:
        rel_a, ip_a, a_cls, by_cls, m_cls, bio_cls, nav_cls, attr_ctx = _node_attr_signals(node)
        in_link, a_href, s_href, href_ctx = _node_href_signals(node)
        strict_prov = rel_a or ip_a or a_cls or by_cls or a_href or in_address_or_dl
        explicit_label = _EXPLICIT_AUTHOR_LABEL_RE.search(raw_text) is not None

        cleaned = _clean_cached(raw_text, segs)
        if not cleaned.names:
            return

        ctx = node.context
        is_vis = not ctx.is_hidden and not ctx.is_sr_only
        in_heading = node.tag in HEADING_TAGS or _in_heading_ancestor(node)
        in_card = bool(b_idx is not None and 0 <= b_idx < num_blocks and ctx_page.block_in_card[b_idx])
        rel_pos = (b_idx / denom_blocks) if b_idx is not None else 0.5
        d_title = abs(b_idx - eff_title_idx) if (b_idx is not None and eff_title_idx is not None) else None
        before_title = bool(b_idx is not None and eff_title_idx is not None and b_idx < eff_title_idx)
        d_date = _min_date_dist(b_idx)
        before_prose = bool(
            b_idx is not None and ctx_page.prose_start_idx >= 0 and b_idx <= ctx_page.prose_start_idx
        )
        after_prose = bool(
            b_idx is not None and ctx_page.prose_end_idx >= 0 and b_idx >= ctx_page.prose_end_idx
        )
        near_end = bool(
            b_idx is not None
            and ctx_page.prose_end_idx >= 0
            and (ctx_page.prose_end_idx - 2) <= b_idx <= (ctx_page.prose_end_idx + 18)
        )
        group_size = len(cleaned.names)
        snippet_ctx = f"{raw_text[:120]} {node.tag} {attr_ctx} {href_ctx} {extra_attr_ctx}".strip()

        for nm in cleaned.names:
            if not _is_plausible_author_name(
                nm,
                strict_provenance=strict_prov or cleaned.had_by_prefix,
                best_title_bag=best_title_bag,
            ):
                continue
            key = normalize_author_key(nm)
            if not key:
                continue
            qual = _display_name_quality(nm, seen_visible=True)
            acc = accums.get(key)
            if acc is None:
                acc = _AuthorAccum(
                    name=nm,
                    norm_key=key,
                    name_quality=qual,
                    block_indices=[],
                    context_bag=[],
                    is_org_like=is_org_like_name(nm),
                )
                accums[key] = acc
            elif qual > acc.name_quality:
                acc.name = nm
                acc.name_quality = qual

            acc.seen_visible = True
            acc.visible_sightings += 1
            if b_idx is not None and b_idx not in acc.block_indices:
                acc.block_indices.append(b_idx)
            if is_vis:
                acc.is_hidden = False

            acc.has_rel_author = acc.has_rel_author or rel_a
            acc.has_itemprop_author = acc.has_itemprop_author or ip_a
            acc.has_author_class_or_id = acc.has_author_class_or_id or a_cls
            acc.has_byline_class_or_id = acc.has_byline_class_or_id or by_cls
            acc.has_meta_class_or_id = acc.has_meta_class_or_id or m_cls
            acc.has_author_href = acc.has_author_href or (
                a_href
                and not (
                    b_idx is not None
                    and 0 <= b_idx < num_blocks
                    and ctx_page.block_is_prose[b_idx]
                    and blocks[b_idx].word_count >= 12
                    and not (rel_a or ip_a or a_cls or by_cls)
                )
            )
            acc.has_social_profile_href = acc.has_social_profile_href or s_href
            if in_link and not a_href and not s_href:
                # Check if link points to a category/tag/topic archive page
                a_el = node if node.tag == "a" else (node.parent if node.parent and node.parent.tag == "a" else node.find("a"))
                if a_el is not None:
                    a_h = a_el.attrs.get("href") or ""
                    if _CATEGORY_TAG_HREF_RE.search(a_h):
                        acc.is_category_or_tag_href = True
            acc.in_link = acc.in_link or in_link
            acc.in_address_or_dl = acc.in_address_or_dl or in_address_or_dl
            acc.in_button = acc.in_button or ctx.in_button or (node.tag == "button")
            acc.in_heading_tag = acc.in_heading_tag or in_heading
            acc.in_avatar_or_bio_block = acc.in_avatar_or_bio_block or bio_cls

            acc.in_article = acc.in_article or ctx.in_article
            acc.in_main = acc.in_main or ctx.in_main
            acc.in_header = acc.in_header or ctx.in_header
            acc.in_footer = acc.in_footer or ctx.in_footer
            acc.in_aside = acc.in_aside or ctx.in_aside
            acc.in_nav = acc.in_nav or ctx.in_nav or nav_cls
            acc.in_related = acc.in_related or bool(ctx.chrome_class_flags & _AUTHOR_RELATED_SET)
            acc.in_comment = acc.in_comment or ("comment" in ctx.chrome_class_flags)
            acc.in_repeated_card = acc.in_repeated_card or in_card

            if rel_pos < acc.min_rel_pos:
                acc.min_rel_pos = rel_pos
            if d_title is not None and (acc.min_dist_title is None or d_title < acc.min_dist_title):
                acc.min_dist_title = d_title
            acc.before_title = acc.before_title or before_title
            if d_date is not None and (acc.min_dist_date is None or d_date < acc.min_dist_date):
                acc.min_dist_date = d_date
            acc.before_main_prose = acc.before_main_prose or before_prose
            acc.after_main_prose = acc.after_main_prose or after_prose
            acc.near_prose_end = acc.near_prose_end or near_end

            acc.had_by_prefix = acc.had_by_prefix or cleaned.had_by_prefix
            acc.has_explicit_author_label = acc.has_explicit_author_label or explicit_label
            acc.had_role_suffix = acc.had_role_suffix or cleaned.had_role_suffix
            acc.had_embedded_date = acc.had_embedded_date or cleaned.had_embedded_date
            acc.had_reading_time = acc.had_reading_time or cleaned.had_reading_time
            acc.had_handle = acc.had_handle or cleaned.had_handle
            acc.had_secondary_credit = acc.had_secondary_credit or cleaned.had_secondary_credit
            # Detect card/block whose sole credit role is Tech Editor / Reviewer / etc.
            card_txt = raw_text
            if b_idx is not None and 0 <= b_idx < num_blocks:
                card_txt = f"{card_txt} {blocks[b_idx].text[:120]}"
                if b_idx + 1 < num_blocks and blocks[b_idx + 1].word_count <= 5:
                    # Immediate sibling role block (e.g. next div says "Tech Editor")
                    if blocks[b_idx + 1].element.parent is blocks[b_idx].element.parent:
                        card_txt = f"{card_txt} {blocks[b_idx + 1].text}"
            if (
                len(cleaned.names) == 1
                and _SECONDARY_ROLE_CARD_RE.search(card_txt) is not None
                and not cleaned.had_by_prefix
            ):
                acc.has_secondary_role_sighting = True
            else:
                acc.has_primary_visible_sighting = True
            acc.is_pure_secondary_role_card = (
                acc.has_secondary_role_sighting and not acc.has_primary_visible_sighting
            )
            if b_idx is not None and ctx_page.prose_start_idx >= 0:
                delta = max(-1.0, min(1.0, (b_idx - ctx_page.prose_start_idx) / 30.0))
                if abs(delta) < abs(acc.min_prose_delta):
                    acc.min_prose_delta = delta
            if group_size > acc.max_group_size:
                acc.max_group_size = group_size
            if acc.context_bag is not None and len(acc.context_bag) < 3:
                acc.context_bag.append(snippet_ctx)

    # 1. Walk ENTIRE unstripped <body> (NEVER skipping aside, footer, sidebar, button, header!).
    body = root.find("body") or root
    harvested_node_ids: set[int] = set()
    author_cls_cache: dict[str, tuple[bool, bool]] = {}

    for el in body.iter_elements(skip_tags=NON_VISIBLE_TAGS):
        tag = el.tag
        if tag in {"body", "html", "table", "pre", "code", "nav", "form", "select", "option"}:
            continue
        attrs = el.attrs
        is_address = tag == "address"
        is_dl = tag == "dl"
        is_button = tag == "button"
        if not attrs and not (is_address or is_dl or is_button):
            continue
        ctx = el.context
        if ctx.in_code:
            continue

        rel = attrs.get("rel", "").lower().split() if (attrs and "rel" in attrs) else ()
        ip = attrs.get("itemprop", "").lower() if (attrs and "itemprop" in attrs) else ""
        cls = attrs.get("class", "") if attrs else ""
        raw_id = attrs.get("id", "") if attrs else ""
        testid = attrs.get("data-testid", "") if attrs else ""
        aria = attrs.get("aria-label", "") if attrs else ""
        href = (attrs.get("href") or "").strip() if (tag == "a" and attrs) else ""

        if cls and not raw_id and not testid and not aria:
            cached_a = author_cls_cache.get(cls)
            if cached_a is None:
                sb = _AUTHOR_STRONG_ATTR_RE.search(cls) is not None
                wb = (not sb) and (_AUTHOR_WEAK_ATTR_RE.search(cls) is not None)
                cached_a = (sb, wb)
                author_cls_cache[cls] = cached_a
            strong_blob, is_weak_attr = cached_a
        elif cls or raw_id or testid or aria:
            blob = f"{cls} {raw_id} {testid} {aria}"
            strong_blob = _AUTHOR_STRONG_ATTR_RE.search(blob) is not None
            is_weak_attr = (not strong_blob) and (_AUTHOR_WEAK_ATTR_RE.search(blob) is not None)
        else:
            strong_blob = False
            is_weak_attr = False

        data_author = bool(
            attrs
            and any(
                k.startswith("data-") and len(v) <= 40 and ("author" in v.lower() or "byline" in v.lower())
                for k, v in attrs.items()
                if k != "data-testid"
            )
        )
        is_explicit_attr = (
            ("author" in rel)
            or ("author" in ip)
            or ("creator" in ip)
            or strong_blob
            or data_author
        )
        is_author_link = bool(
            href
            and not _GENERIC_SOCIAL_HREF_RE.search(href)
            and (_AUTHOR_HREF_RE.search(href) or _SOCIAL_PROFILE_HREF_RE.search(href))
        )

        if not (is_explicit_attr or is_weak_attr or is_author_link or is_address or is_dl or is_button):
            continue

        # Skip cookie consent / modal / popup chrome unless explicitly marked rel/itemprop=author.
        if (ctx.chrome_class_flags & _CHROME_MODAL_COOKIE_SET) and not ("author" in rel or "author" in ip):
            continue

        # For <dl>, only harvest <dd> paired with an author-like <dt> (or short <dl> near title).
        if is_dl:
            dt_is_author = False
            for ch in el.children:
                if not isinstance(ch, Node):
                    continue
                if ch.tag == "dt":
                    dt_is_author = bool(_DT_AUTHOR_LABEL_RE.match(ch.spaced_text()))
                elif ch.tag == "dd" and dt_is_author:
                    dd_text = ch.spaced_text()
                    if dd_text and len(dd_text) <= 800 and _has_any_alpha(dd_text):
                        b_idx = _lookup_block_idx(ch, ctx_page.node_to_block_idx, ctx_page.block_node_ids)
                        segs = _extract_dom_segments(ch)
                        harvested_node_ids.add(ch.node_id)
                        _record_dom_span(ch, dd_text, segs, b_idx, in_address_or_dl=True, extra_attr_ctx="dl author")
            continue

        # Skip <nav> links unless explicitly marked rel="author"/itemprop="author".
        if ctx.in_nav and not ("author" in rel or "author" in ip):
            continue

        b_idx = _lookup_block_idx(el, ctx_page.node_to_block_idx, ctx_page.block_node_ids)

        # For <button> without explicit author attrs, restrict to near title/date/prose bounds or avatar buttons.
        if is_button and not (is_explicit_attr or is_weak_attr):
            near_t = b_idx is not None and eff_title_idx is not None and (eff_title_idx - 10) <= b_idx <= (eff_title_idx + 18)
            near_d = b_idx is not None and any(abs(b_idx - d) <= 8 for d in prox_date_indices)
            near_top = b_idx is not None and b_idx < 25
            has_img = el.find("img") is not None
            if not (near_t or near_d or near_top or has_img):
                continue

        # Measure length safely without wasting work on huge page wrappers.
        raw_text = el.spaced_text()
        if not raw_text or not _has_any_alpha(raw_text):
            continue
        max_len = 2500 if (is_explicit_attr or is_address) else (600 if is_weak_attr else 200)
        if len(raw_text) > max_len:
            continue

        # Skip obvious non-author UI buttons & nav anchors BEFORE calling clean_author_span.
        if (is_author_link or is_button or is_weak_attr) and not is_explicit_attr:
            low_raw = raw_text.lower().strip(" .,:;|-–—«»")
            if low_raw in _AUTHOR_UI_STOPWORDS or _UI_BUTTON_NOISE_RE.match(low_raw):
                continue
            if is_button and (
                raw_text.endswith(("?", "!", "«", "»"))
                or len(raw_text.split()) > 12
                or _CTA_SUBSCRIBE_RE.search(raw_text) is not None
                or _PREV_NEXT_NAV_RE.search(raw_text) is not None
            ):
                continue

        is_pure_text_leaf = all(isinstance(ch, str) for ch in el.children)
        segs = None if is_pure_text_leaf else _extract_dom_segments(el)
        harvested_node_ids.add(el.node_id)
        _record_dom_span(
            el,
            raw_text,
            segs,
            b_idx,
            in_address_or_dl=is_address,
        )

    # 2. Scan proximity & pattern AtomicBlocks (catches plain <p>/<div/span/h3/dd/em/strong/center> bylines!).
    date_block_set = set(prox_date_indices)
    for i, b in enumerate(blocks):
        if b.char_count == 0 or b.char_count > 800:
            continue
        ctx = b.context
        if ctx.in_code or b.tag == "pre" or ctx.in_form or ctx.in_nav:
            continue
        text = b.text
        ef = ctx.extraction_class_flags
        has_author_ef = ("author" in ef or "byline" in ef)
        has_byline_pattern = _STRONG_BYLINE_ANYWHERE_RE.search(text) is not None

        if eff_title_idx is not None and i == eff_title_idx:
            if not has_byline_pattern:
                continue

        # Skip obvious section headings (h1/h2), card-grid items, chrome modals/menus,
        # and regular body prose sentences unless explicitly author-marked or carrying a byline pattern.
        if not (has_author_ef or has_byline_pattern):
            if b.tag in {"h1", "h2"}:
                continue
            if ctx_page.block_in_card[i]:
                continue
            if ctx.chrome_class_flags & _CHROME_PROSE_EXCLUDE:
                continue
            # Never harvest arbitrary long body prose paragraphs as authors unless explicitly author-marked!
            if ctx_page.block_is_prose[i] and b.word_count >= 12 and text.endswith(".") and not (
                ctx_page.prose_end_idx >= 0 and i >= ctx_page.prose_end_idx - 2
            ):
                continue
            # Skip single-link in-page TOC anchors (href="#section-slug").
            if b.link_count == 1 and b.link_word_count >= b.word_count:
                a_node = b.element if b.element.tag == "a" else b.element.find("a")
                if a_node is not None and (a_node.attrs.get("href") or "").startswith("#"):
                    continue

        near_title = (
            (eff_title_idx - 12) <= i <= (eff_title_idx + 18)
            if eff_title_idx is not None
            else i < 30
        )
        near_date = any(abs(i - d) <= 8 for d in date_block_set)
        near_prose_start = (
            ctx_page.prose_start_idx >= 0
            and (ctx_page.prose_start_idx - 5) <= i <= (ctx_page.prose_start_idx + 4)
        )
        near_prose_end = (
            ctx_page.prose_end_idx >= 0
            and (ctx_page.prose_end_idx - 2) <= i <= (ctx_page.prose_end_idx + 18)
        )

        if not (near_title or near_date or near_prose_start or near_prose_end or has_byline_pattern):
            continue

        # Don't parse long body prose paragraphs unless they explicitly have a byline/about-author cue.
        if b.word_count > 45 and not has_byline_pattern and not has_author_ef:
            continue
        if b.char_count > 450 and not has_byline_pattern and not near_prose_end:
            continue

        if b.element.node_id in harvested_node_ids and b.tag != "#inline":
            continue

        # Fast pre-checks to skip pure UI/date/question/CTA noise BEFORE expensive clean_author_span.
        if not _has_any_alpha(text):
            continue
        if not (has_author_ef or has_byline_pattern):
            if text.endswith(("?", "!", "«", "»")):
                continue
            low_t = text.lower().strip(" .,:;|-–—«»")
            if low_t in _AUTHOR_UI_STOPWORDS or _UI_BUTTON_NOISE_RE.match(low_t):
                continue
            if b.char_count <= 40 and _READING_TIME_ONLY_RE.match(text) is not None:
                continue
            if b.char_count <= 50 and _DATE_PREFILTER_RE.search(text) is not None:
                p_only = parse_date_string(text, allow_epoch=False)
                if p_only is not None and len(p_only.raw_match) >= len(text.strip()) - 6:
                    continue
            if b.word_count <= 25 and (
                _CTA_SUBSCRIBE_RE.search(text) is not None
                or _PREV_NEXT_NAV_RE.search(text) is not None
                or _COPYRIGHT_LEGAL_RE.search(text) is not None
            ):
                continue

        # Extract segments only when block contains child element nodes.
        segs: list[str] | None = None
        if len(b.nodes) > 1 or (
            len(b.nodes) == 1
            and isinstance(b.nodes[0], Node)
            and any(isinstance(ch, Node) for ch in b.nodes[0].children)
        ):
            segs = []
            for item in b.nodes:
                if isinstance(item, str):
                    s = re.sub(r"\s+", " ", item).strip()
                    if s:
                        segs.append(s)
                elif isinstance(item, Node):
                    segs.extend(_extract_dom_segments(item))
        _record_dom_span(
            b.element,
            text,
            segs if segs else None,
            i,
            in_address_or_dl=(b.tag in {"address", "dd", "dl"}),
        )

    # 3. Harvest structured metadata authors (<head> + <body> JSON-LD and <meta>).
    total_jld = len(meta.jsonld_articles)
    for art in meta.jsonld_articles:
        matches_page = _jsonld_matches_page(
            art.headline, art.name, art.url, ctx_page.best_title_text, eff_url, total_jld
        )
        for ja in art.authors:
            cleaned = _clean_cached(ja.name, None)
            names = cleaned.names if cleaned.names else [ja.name.strip()]
            group_size = max(len(art.authors), len(names))
            for nm in names:
                if not _is_plausible_author_name(nm, strict_provenance=True, best_title_bag=best_title_bag):
                    continue
                key = normalize_author_key(nm)
                if not key:
                    continue
                qual = _display_name_quality(nm, seen_visible=False)
                acc = accums.get(key)
                if acc is None:
                    acc = _AuthorAccum(
                        name=nm,
                        norm_key=key,
                        name_quality=qual,
                        block_indices=[],
                        context_bag=[],
                        is_org_like=is_org_like_name(nm) or (ja.entity_type == "Organization"),
                    )
                    accums[key] = acc
                elif qual > acc.name_quality:
                    acc.name = nm
                    acc.name_quality = qual

                acc.seen_in_meta = True
                if art.in_head:
                    acc.in_jsonld_head = True
                    acc.meta_in_head = True
                else:
                    acc.in_jsonld_body = True
                if ja.entity_type == "Person":
                    acc.jsonld_is_person = True
                elif ja.entity_type == "Organization":
                    acc.jsonld_is_org = True
                    acc.is_org_like = True
                if ja.url:
                    acc.jsonld_has_url = True
                if matches_page:
                    acc.jsonld_article_matches_page = True
                if group_size > acc.max_group_size:
                    acc.max_group_size = group_size
                if acc.context_bag is not None and len(acc.context_bag) < 3:
                    acc.context_bag.append(f"jsonld {'head' if art.in_head else 'body'} {ja.entity_type}")

    for ma in meta.meta_authors:
        if ma.is_url:
            continue
        cleaned = _clean_cached(ma.value, None)
        names = cleaned.names if cleaned.names else [ma.value.strip()]
        group_size = len(names)
        src_key = ma.source_key.lower()
        for nm in names:
            if not _is_plausible_author_name(nm, strict_provenance=True, best_title_bag=best_title_bag):
                continue
            key = normalize_author_key(nm)
            if not key:
                continue
            qual = _display_name_quality(nm, seen_visible=False)
            acc = accums.get(key)
            if acc is None:
                acc = _AuthorAccum(
                    name=nm,
                    norm_key=key,
                    name_quality=qual,
                    block_indices=[],
                    context_bag=[],
                    is_org_like=is_org_like_name(nm),
                )
                accums[key] = acc
            elif qual > acc.name_quality:
                acc.name = nm
                acc.name_quality = qual

            acc.seen_in_meta = True
            if ma.in_head:
                acc.meta_in_head = True
            if src_key == "article:author":
                acc.in_article_author = True
            elif src_key.startswith("twitter:data"):
                acc.in_twitter_data = True
            else:
                acc.in_meta_author = True
            if group_size > acc.max_group_size:
                acc.max_group_size = group_size
            if acc.context_bag is not None and len(acc.context_bag) < 3:
                acc.context_bag.append(f"meta {src_key}")

    # 4. Cap candidates cleanly at MAX_AUTHOR_CANDIDATES (64) without ever dropping real authors.
    items = list(accums.values())
    if len(items) > MAX_AUTHOR_CANDIDATES:
        def _author_recall_priority(a: _AuthorAccum) -> tuple[int, float]:
            tier = 0
            if (
                a.seen_in_meta
                or a.has_rel_author
                or a.has_itemprop_author
                or a.has_author_class_or_id
                or a.has_byline_class_or_id
                or a.has_author_href
                or a.had_by_prefix
                or a.in_address_or_dl
            ):
                tier = 2
            elif (
                a.has_meta_class_or_id
                or a.has_social_profile_href
                or a.had_role_suffix
                or a.in_avatar_or_bio_block
                or a.in_button
            ):
                tier = 1
            wc = len(a.name.split())
            name_bonus = 1.5 if (2 <= wc <= 3 and _is_titlecase_name(a.name)) else 0.0
            dist_bonus = 1.0 / (1.0 + (a.min_dist_title if a.min_dist_title is not None else 40))
            date_bonus = 0.8 / (1.0 + (a.min_dist_date if a.min_dist_date is not None else 20))
            neg_pen = -2.0 if (a.in_nav or a.in_repeated_card or a.in_related) else 0.0
            return (tier, name_bonus + dist_bonus + date_bonus + neg_pen - 0.5 * a.min_rel_pos)

        items.sort(key=_author_recall_priority, reverse=True)
        items = items[:MAX_AUTHOR_CANDIDATES]

    items.sort(key=lambda a: (0 if a.seen_visible else 1, a.min_rel_pos, a.norm_key))

    num_cands = len(items)
    if num_cands == 0:
        return AuthorInputs(
            candidates=[],
            features=np.zeros((0, AUTHOR_FEATURE_DIM), dtype=np.float32),
            name_tokens=np.zeros((0, AUTHOR_TOKEN_LEN), dtype=np.int32),
            context_tokens=np.zeros((0, AUTHOR_TOKEN_LEN), dtype=np.int32),
            page_context=ctx_page,
        )

    # Page-level strong visible author signal (key for suppressing JSON-LD-only CMS editors!).
    has_strong_visible_author = any(
        a.seen_visible
        and not a.is_hidden
        and not a.in_nav
        and not a.in_related
        and not a.in_repeated_card
        and (
            a.has_rel_author
            or a.has_itemprop_author
            or a.has_author_class_or_id
            or a.has_byline_class_or_id
            or a.has_author_href
            or a.had_by_prefix
            or a.in_address_or_dl
        )
        for a in items
    )

    # Collect block indices hosting strong visible authors for peer-group sharing.
    strong_author_blocks: set[int] = set()
    for a in items:
        if (
            a.seen_visible
            and not a.is_hidden
            and not a.in_nav
            and not a.in_related
            and (
                a.has_rel_author
                or a.has_itemprop_author
                or a.has_author_class_or_id
                or a.has_byline_class_or_id
                or a.had_by_prefix
                or a.in_address_or_dl
                or (a.seen_in_meta and a.max_group_size >= 2)
            )
        ):
            strong_author_blocks.update(a.block_indices)

    feats = np.zeros((num_cands, AUTHOR_FEATURE_DIM), dtype=np.float32)
    candidates: list[AuthorCandidate] = []
    author_names: list[str] = []
    author_ctx_texts: list[str] = []
    log_num_cands = math.log1p(num_cands)

    for i, a in enumerate(items):
        candidates.append(
            AuthorCandidate(
                name=a.name,
                norm_key=a.norm_key,
                block_indices=tuple(sorted(a.block_indices)),
                seen_visible=a.seen_visible,
                seen_in_meta=a.seen_in_meta,
            )
        )
        words = a.name.split()
        wc = len(words)
        cc = len(a.name)

        # Visible DOM provenance (0..13)
        feats[i, 0] = 1.0 if a.seen_visible else 0.0
        feats[i, 1] = math.log1p(a.visible_sightings)
        feats[i, 2] = 1.0 if a.has_rel_author else 0.0
        feats[i, 3] = 1.0 if a.has_itemprop_author else 0.0
        feats[i, 4] = 1.0 if a.has_author_class_or_id else 0.0
        feats[i, 5] = 1.0 if a.has_byline_class_or_id else 0.0
        feats[i, 6] = 1.0 if a.has_meta_class_or_id else 0.0
        feats[i, 7] = 1.0 if a.has_author_href else 0.0
        feats[i, 8] = 1.0 if a.has_social_profile_href else 0.0
        feats[i, 9] = 1.0 if a.in_link else 0.0
        feats[i, 10] = 1.0 if a.in_address_or_dl else 0.0
        feats[i, 11] = 1.0 if a.in_button else 0.0
        feats[i, 12] = 1.0 if a.in_heading_tag else 0.0
        feats[i, 13] = 1.0 if a.in_avatar_or_bio_block else 0.0

        # Structured metadata provenance (14..23)
        feats[i, 14] = 1.0 if a.in_jsonld_head else 0.0
        feats[i, 15] = 1.0 if a.in_jsonld_body else 0.0
        feats[i, 16] = 1.0 if a.jsonld_is_person else 0.0
        feats[i, 17] = 1.0 if a.jsonld_is_org else 0.0
        feats[i, 18] = 1.0 if a.jsonld_has_url else 0.0
        feats[i, 19] = 1.0 if a.jsonld_article_matches_page else 0.0
        feats[i, 20] = 1.0 if a.in_meta_author else 0.0
        feats[i, 21] = 1.0 if a.in_article_author else 0.0
        feats[i, 22] = 1.0 if a.in_twitter_data else 0.0
        feats[i, 23] = 1.0 if a.meta_in_head else 0.0

        # Cross-source & page-level signals (24..28)
        feats[i, 24] = 1.0 if (a.seen_visible and a.seen_in_meta) else 0.0
        feats[i, 25] = 1.0 if has_strong_visible_author else 0.0
        feats[i, 26] = 1.0 if ((not a.seen_visible) and has_strong_visible_author) else 0.0
        feats[i, 27] = 1.0 if _matches_site_brand(a.name, meta.og_site_name, eff_url) else 0.0
        feats[i, 28] = _token_f1_bag(a.name, best_title_bag) if best_title_bag is not None else 0.0

        # Structural context (29..38)
        feats[i, 29] = 1.0 if a.in_article else 0.0
        feats[i, 30] = 1.0 if a.in_main else 0.0
        feats[i, 31] = 1.0 if a.in_header else 0.0
        feats[i, 32] = 1.0 if a.in_footer else 0.0
        feats[i, 33] = 1.0 if a.in_aside else 0.0
        feats[i, 34] = 1.0 if a.in_nav else 0.0
        feats[i, 35] = 1.0 if a.in_related else 0.0
        feats[i, 36] = 1.0 if a.in_comment else 0.0
        feats[i, 37] = 1.0 if a.in_repeated_card else 0.0
        feats[i, 38] = 1.0 if (a.seen_visible and a.is_hidden) else 0.0

        # Position & proximity (39..45)
        feats[i, 39] = a.min_rel_pos if a.seen_visible else 1.0
        feats[i, 40] = min(a.min_dist_title, 50) / 50.0 if a.min_dist_title is not None else 1.0
        feats[i, 41] = 1.0 if a.before_title else 0.0
        feats[i, 42] = min(a.min_dist_date, 30) / 30.0 if a.min_dist_date is not None else 1.0
        feats[i, 43] = 1.0 if a.before_main_prose else 0.0
        feats[i, 44] = 1.0 if a.after_main_prose else 0.0
        feats[i, 45] = 1.0 if a.near_prose_end else 0.0

        # Span cleaning cues (46..52)
        feats[i, 46] = 1.0 if a.had_by_prefix else 0.0
        feats[i, 47] = 1.0 if a.had_role_suffix else 0.0
        feats[i, 48] = 1.0 if a.had_embedded_date else 0.0
        feats[i, 49] = 1.0 if a.had_reading_time else 0.0
        feats[i, 50] = 1.0 if a.had_handle else 0.0
        feats[i, 51] = 1.0 if a.had_secondary_credit else 0.0
        feats[i, 52] = 1.0 if a.is_org_like else 0.0

        # Name morphology & peer group (53..61)
        feats[i, 53] = min(wc, 8) / 8.0
        feats[i, 54] = min(cc, 60) / 60.0
        feats[i, 55] = 1.0 if (2 <= wc <= 3) else 0.0
        feats[i, 56] = 1.0 if wc == 1 else 0.0
        feats[i, 57] = 1.0 if _is_titlecase_name(a.name) else 0.0
        feats[i, 58] = 1.0 if any(ch.isdigit() for ch in a.name) else 0.0
        feats[i, 59] = 1.0 if any(ord(ch) > 127 and ch.isalpha() for ch in a.name) else 0.0
        feats[i, 60] = math.log1p(a.max_group_size)
        feats[i, 61] = log_num_cands
        feats[i, 62] = a.min_prose_delta if a.seen_visible else 1.0
        feats[i, 63] = 1.0 if a.is_pure_secondary_role_card else 0.0
        feats[i, 64] = 1.0 if _UI_CTA_NAME_RE.search(a.name) is not None else 0.0
        feats[i, 65] = (
            1.0
            if (a.seen_visible and any(bi in strong_author_blocks for bi in a.block_indices))
            else 0.0
        )
        feats[i, 66] = 1.0 if a.is_category_or_tag_href else 0.0
        feats[i, 67] = 1.0 if a.has_explicit_author_label else 0.0
        clean_words = [w.strip(".,:;()[]\"'").lower() for w in words if w.strip(".,:;()[]\"'")]
        feats[i, 68] = (
            1.0
            if (clean_words and not a.is_org_like and all(w in _PURE_ROLE_DEPT_WORDS for w in clean_words))
            else 0.0
        )
        # Detect abbreviated duplicate of another fuller candidate on the same page
        # (e.g. "Veda" vs "Veda Balan", "Larassatti D." vs "Larassatti Dharma", "Ben" vs "Benjamin Devlin").
        has_longer_same = False
        if 1 <= len(clean_words) <= 2 and len(clean_words[0]) >= 3:
            w0 = clean_words[0]
            w1 = clean_words[1] if len(clean_words) == 2 else ""
            for j, other in enumerate(items):
                if j == i:
                    continue
                ow = [w.strip(".,:;()[]\"'").lower() for w in other.name.split() if w.strip(".,:;()[]\"'")]
                if len(ow) >= 2 and len(ow) >= len(clean_words):
                    if len(clean_words) == 1 and (ow[0] == w0 or ow[0].startswith(w0)):
                        has_longer_same = True
                        break
                    if (
                        len(clean_words) == 2
                        and len(w1) == 1
                        and ow[0] == w0
                        and len(ow[1]) > 1
                        and ow[1].startswith(w1)
                    ):
                        has_longer_same = True
                        break
        feats[i, 69] = 1.0 if has_longer_same else 0.0

        author_names.append(a.name)
        author_ctx_texts.append(" ".join(a.context_bag) if a.context_bag else "")

    name_tokens = hash_text_batch(
        author_names,
        num_buckets=1024,
        max_tokens=AUTHOR_TOKEN_LEN,
        char_ngrams=(3, 4),
        include_words=True,
    )
    ctx_tokens = hash_text_batch(
        author_ctx_texts,
        num_buckets=AUTHOR_CONTEXT_BUCKETS,
        max_tokens=AUTHOR_TOKEN_LEN,
        char_ngrams=(),
        include_words=True,
    )

    return AuthorInputs(
        candidates=candidates,
        features=feats,
        name_tokens=name_tokens,
        context_tokens=ctx_tokens,
        page_context=ctx_page,
    )


def attach_stage1_author_features(
    base_features: np.ndarray,
    candidates: Sequence[AuthorCandidate],
    body_probs: np.ndarray,
    pred_title_text: str | None,
    pred_title_block_idx: int | None,
    pred_date_block_indices: Sequence[int] = (),
    *,
    body_thresh: float = 0.5,
) -> np.ndarray:
    """Append 10 Stage-1 cross-task features derived from Body + Title + Date predictions.

    Features appended (exact parity between OOF training and inference):
    0. ``max_body_prob``: max P(body) over candidate's DOM blocks
    1. ``min_body_prob``: min P(body) over candidate's DOM blocks
    2. ``is_in_pred_body``: 1.0 if visible and min P(body) >= body_thresh (inside predicted body!)
    3. ``dist_to_pred_title``: min(|b_idx - pred_title_block_idx|, 40) / 40.0
    4. ``dist_to_body_start``: clip((b_idx - first_body_idx) / 20.0, -1, 1)
    5. ``dist_to_body_end``: clip((b_idx - last_body_idx) / 20.0, -1, 1)
    6. ``is_between_title_and_body``: 1.0 if pred_title_block_idx < b_idx < first_body_idx
    7. ``name_in_pred_title``: 1.0 if candidate's normalized name appears verbatim in pred_title_text
    8. ``dist_to_pred_date``: min(|b_idx - d|, 30) / 30.0 for Stage-1 predicted date blocks
    9. ``shares_pred_date_block``: 1.0 if candidate shares a DOM block with Stage-1 predicted date
    """
    num_cands = base_features.shape[0]
    if num_cands == 0:
        return np.zeros((0, base_features.shape[1] + AUTHOR_STAGE1_EXTRA_DIM), dtype=np.float32)

    kept = [i for i, p in enumerate(body_probs) if float(p) >= body_thresh]
    if not kept and len(body_probs) > 0:
        kept = [int(np.argmax(body_probs))]
    first_body = kept[0] if kept else -1
    last_body = kept[-1] if kept else -1
    num_b = len(body_probs)
    date_blk_set = {int(d) for d in pred_date_block_indices if 0 <= int(d) < num_b}

    norm_title = (
        " " + " ".join(_ALNUM_WORD_RE.findall((pred_title_text or "").casefold())) + " "
        if pred_title_text
        else ""
    )

    extra = np.zeros((num_cands, AUTHOR_STAGE1_EXTRA_DIM), dtype=np.float32)
    for i, cand in enumerate(candidates):
        valid_blks = [bi for bi in cand.block_indices if 0 <= bi < num_b]
        if valid_blks:
            probs = [float(body_probs[bi]) for bi in valid_blks]
            extra[i, 0] = max(probs)
            extra[i, 1] = min(probs)
            extra[i, 2] = 1.0 if min(probs) >= body_thresh else 0.0
            if pred_title_block_idx is not None:
                min_dt = min(abs(bi - pred_title_block_idx) for bi in valid_blks)
                extra[i, 3] = min(min_dt, 40) / 40.0
            else:
                extra[i, 3] = 1.0
            if first_body >= 0:
                best_ds = min(valid_blks, key=lambda bi: abs(bi - first_body))
                extra[i, 4] = max(-1.0, min(1.0, (best_ds - first_body) / 20.0))
                best_de = min(valid_blks, key=lambda bi: abs(bi - last_body))
                extra[i, 5] = max(-1.0, min(1.0, (best_de - last_body) / 20.0))
                if pred_title_block_idx is not None:
                    extra[i, 6] = (
                        1.0
                        if any(pred_title_block_idx < bi < first_body for bi in valid_blks)
                        else 0.0
                    )
            else:
                extra[i, 4] = 1.0
                extra[i, 5] = 1.0
            if date_blk_set:
                min_dd = min(abs(bi - d) for bi in valid_blks for d in date_blk_set)
                extra[i, 8] = min(min_dd, 30) / 30.0
                extra[i, 9] = 1.0 if any(bi in date_blk_set for bi in valid_blks) else 0.0
            else:
                extra[i, 8] = 1.0
                extra[i, 9] = 0.0
        else:
            extra[i, 0] = 0.0
            extra[i, 1] = 0.0
            extra[i, 2] = 0.0
            extra[i, 3] = 1.0
            extra[i, 4] = 1.0
            extra[i, 5] = 1.0
            extra[i, 6] = 0.0
            extra[i, 8] = 1.0
            extra[i, 9] = 0.0

        if norm_title and cand.norm_key and len(cand.norm_key) >= 4:
            extra[i, 7] = 1.0 if f" {cand.norm_key} " in norm_title else 0.0

    return np.concatenate((base_features.astype(np.float32), extra), axis=-1)
