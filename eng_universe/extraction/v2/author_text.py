"""Pure-stdlib author-text parsing, cleaning, and normalization for v2 extraction.

Given raw visible author byline text (optionally accompanied by ordered child DOM
text segments), this module strips prefixes, job titles/affiliations, embedded
dates, reading times, social handles, avatar initials, bios, and secondary
credits (reviewers, editors, acknowledgments) to recover clean individual author
names alongside candidate-level metadata flags.
"""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass
import re
import unicodedata

__all__ = [
    "CleanedAuthorSpan",
    "clean_author_span",
    "is_org_like_name",
    "normalize_author_key",
    "parse_author_names",
]


@dataclass(frozen=True, slots=True)
class CleanedAuthorSpan:
    """Cleaned author names and contamination metadata for a byline candidate."""

    names: list[str]
    had_by_prefix: bool = False
    had_role_suffix: bool = False
    had_embedded_date: bool = False
    had_reading_time: bool = False
    had_handle: bool = False
    had_secondary_credit: bool = False
    is_org_like: bool = False


# ---------------------------------------------------------------------------
# Normalization & key helpers
# ---------------------------------------------------------------------------

_LATIN_TRANSLITERATIONS: dict[str, str] = {
    "æ": "ae",
    "Æ": "ae",
    "œ": "oe",
    "Œ": "oe",
    "ß": "ss",
    "ø": "o",
    "Ø": "o",
    "ł": "l",
    "Ł": "l",
    "đ": "d",
    "Đ": "d",
    "ð": "d",
    "Ð": "d",
    "þ": "th",
    "Þ": "th",
    "ı": "i",
    "İ": "i",
}

_ZERO_WIDTH_RE = re.compile(r"[\u200b\u200c\u200d\ufeff\u00ad]")
_APOSTROPHE_VARIANTS_RE = re.compile(r"[’‘`´]")
_DOUBLE_APOSTROPHE_RE = re.compile(r"'{2,}")
_KEY_SEP_RE = re.compile(r"[^\w]+", re.UNICODE)


def _fold_latin_accents(text: str) -> str:
    """Fold diacritics on Latin letters while leaving non-Latin scripts intact."""

    out: list[str] = []
    for ch in text:
        mapped = _LATIN_TRANSLITERATIONS.get(ch)
        if mapped is not None:
            out.append(mapped)
            continue
        if ord(ch) < 128:
            out.append(ch)
            continue
        # Only decompose Latin characters so Hangul/CJK/etc. are untouched.
        if "LATIN" in unicodedata.name(ch, ""):
            decomposed = unicodedata.normalize("NFD", ch)
            out.extend(
                c for c in decomposed if unicodedata.category(c) != "Mn"
            )
        else:
            out.append(ch)
    return "".join(out)


def normalize_author_key(name: str, *, fold_accents: bool = True) -> str:
    """Return a canonical comparison key for author deduplication & evaluation.

    Applies Unicode NFKC normalization, collapses apostrophe/quote variants,
    optionally folds Latin diacritics (preserving non-Latin scripts like CJK or
    Hangul), casefolds, and collapses whitespace/punctuation into single spaces.
    """

    if not name:
        return ""
    value = unicodedata.normalize("NFKC", name)
    value = _ZERO_WIDTH_RE.sub("", value)
    value = _APOSTROPHE_VARIANTS_RE.sub("'", value)
    value = _DOUBLE_APOSTROPHE_RE.sub("'", value)
    if fold_accents:
        value = _fold_latin_accents(value)
    value = value.casefold()
    value = _KEY_SEP_RE.sub(" ", value)
    return " ".join(value.split())


# ---------------------------------------------------------------------------
# Organization / team detection
# ---------------------------------------------------------------------------

# Note: require whitespace/start before "blog" so personal handles like
# "amberwilsonla-blog" are NOT flagged as orgs, while "Kogan Dev Blog" IS.
_ORG_KEYWORD_RE = re.compile(
    r"(?:(?:^|\s)blog\b|\b(?:"
    r"team|teams|engineering|writers?|editors?|editorial|staff|community|"
    r"developers?|working\s+group|group|committee|council|foundation|institute|"
    r"lab|labs|research|inc\.?|ltd\.?|llc|corp\.?|corporation|company|org|"
    r"organization|newsroom|press|podcast|show|studio|studios|collective|"
    r"coalition|network|partners|ventures|systems|technologies|solutions|"
    r"services|software|cloud|security|platform|platforms|support|devrel|"
    r"relations|machines|robotics|dynamics|media|news|works|center|centre|"
    r"university|department|division|office|ecosystem|workspace|frameworks?|"
    r"standards|performance|assurance|operations|analytics|infrastructure|"
    r"business|marketing|development|payments|reality|games|partnerships|"
    r"hospitality|travel|commerce|credits|billing|academy|"
    r"product\s+and\s+engineering|ai\s+engineer|pragmatic\s+engineer"
    r")\b)",
    re.IGNORECASE,
)

# Single-token internal-CamelCase brand names like GitLab, ClickHouse, OpenAI.
_CAMEL_BRAND_RE = re.compile(r"^[A-Z][a-z]+[A-Z][A-Za-z0-9]*$")

# Explicit org/publication phrase patterns
_ORG_PHRASE_RE = re.compile(
    r"(?:^the\s+.+\s+(?:team|group|blog|engineer|engineers|lab|labs|staff)$"
    r"|.+\s+for\s+developers$"
    r"|.+\s*×\s*.+"
    r"|^(?:engineering|editorial|staff|admin|anonymous|guest|colleagues)$)",
    re.IGNORECASE,
)

# Known CamelCase surnames that must NOT be mistaken for single-token brands or glued names
_CAMEL_SURNAME_PREFIXES = (
    "Mc",
    "Mac",
    "De",
    "Di",
    "Da",
    "La",
    "Le",
    "Lo",
    "Du",
    "Van",
    "Von",
    "Del",
    "Des",
    "Fitz",
    "Ben",
    "El",
    "Al",
    "St",
)

# Tech / brand compound suffixes inside CamelCase words that must NOT be split as glued names
_TECH_CAMEL_SUFFIXES = frozenset(
    {
        "AI",
        "ML",
        "IO",
        "OS",
        "UI",
        "UX",
        "DB",
        "JS",
        "TS",
        "Rel",
        "Ops",
        "Hub",
        "Lab",
        "Labs",
        "Stack",
        "House",
        "Scale",
        "Force",
        "Safe",
        "Core",
        "Space",
        "Cloud",
        "Base",
        "Soft",
        "Tech",
        "Works",
        "Ware",
        "Net",
        "Web",
        "App",
        "Apps",
        "Kit",
        "Dev",
        "Sec",
        "QL",
        "Flow",
        "Torch",
        "Query",
        "Press",
        "Tube",
        "Pal",
        "Book",
        "Box",
    }
)


def is_org_like_name(name: str) -> bool:
    """Return True if a cleaned author name looks like an org, team, or publication."""

    cleaned = " ".join(name.split()).strip()
    if not cleaned:
        return False
    if _ORG_PHRASE_RE.search(cleaned):
        return True
    if _ORG_KEYWORD_RE.search(cleaned):
        return True
    if " " not in cleaned and _CAMEL_BRAND_RE.match(cleaned):
        if not any(
            cleaned.startswith(prefix) and len(cleaned) > len(prefix) + 1
            for prefix in _CAMEL_SURNAME_PREFIXES
        ):
            return True
    return False


# ---------------------------------------------------------------------------
# Regex patterns for contamination, prefixes, roles, dates, handles, bios
# ---------------------------------------------------------------------------

_MONTH_NAMES = (
    r"Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|"
    r"Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?"
)
_WEEKDAY_NAMES = (
    r"(?:Mon(?:day)?|Tue(?:s(?:day)?)?|Wed(?:nesday)?|Thu(?:r(?:s(?:day)?)?)?|"
    r"Fri(?:day)?|Sat(?:urday)?|Sun(?:day)?)\.?,?\s+"
)

_MONTH_DAY_YEAR = (
    rf"(?:{_WEEKDAY_NAMES})?"
    rf"(?:{_MONTH_NAMES})\.?\s+\d{{1,2}}(?:st|nd|rd|th)?(?:,?\s+\d{{4}})"
)
_DAY_MONTH_YEAR = (
    rf"(?:{_WEEKDAY_NAMES})?"
    rf"\d{{1,2}}(?:st|nd|rd|th)?\s+(?:{_MONTH_NAMES})\.?,?\s+\d{{4}}"
)
_LABELED_MONTH_YEAR = (
    rf"(?:Published|Updated|Posted|Last\s+edited|Edited)(?:\s+on)?\s*:?\s*"
    rf"(?:{_MONTH_NAMES})\.?\s+\d{{4}}"
)
_NUMERIC_DATE = (
    r"(?:\d{4}[-/.]\d{1,2}[-/.]\d{1,2}"
    r"|\d{1,2}/\d{1,2}/\d{2,4}(?:\s+\d{1,2}:\d{2}(?:\s*[AP]M)?)?)"
)

# French mixed date + author: "le 22/09/2026 par Marina Wiesel"
_FRENCH_DATE_BY_RE = re.compile(
    r"(?i)(?:^|\n)\s*le\s+\d{1,2}/\d{1,2}/\d{2,4}\s+par\s+",
)

# Geographic dateline location lines left after date removal (e.g. "San Francisco, CA",
# "San Francisco, California", "London, UK", "New York, NY")
_GEO_REGION_PAT = (
    r"AL|AK|AZ|AR|CA|CO|CT|DE|FL|GA|HI|ID|IL|IN|IA|KS|KY|LA|ME|MD|MA|MI|MN|MS|MO|MT|NE|NV|NH|NJ|NM|NY|NC|ND|OH|OK|OR|PA|RI|SC|SD|TN|TX|UT|VT|VA|WA|WV|WI|WY|DC|"
    r"UK|USA|US|EU|UAE|"
    r"Alabama|Alaska|Arizona|Arkansas|California|Colorado|Connecticut|Delaware|Florida|Georgia|"
    r"Hawaii|Idaho|Illinois|Indiana|Iowa|Kansas|Kentucky|Louisiana|Maine|Maryland|Massachusetts|"
    r"Michigan|Minnesota|Mississippi|Missouri|Montana|Nebraska|Nevada|New\s+Hampshire|New\s+Jersey|"
    r"New\s+Mexico|New\s+York|North\s+Carolina|North\s+Dakota|Ohio|Oklahoma|Oregon|Pennsylvania|"
    r"Rhode\s+Island|South\s+Carolina|South\s+Dakota|Tennessee|Texas|Utah|Vermont|Virginia|"
    r"Washington|West\s+Virginia|Wisconsin|Wyoming|"
    r"United\s+States|United\s+Kingdom|England|Scotland|Canada|Germany|France|Spain|Italy|"
    r"Netherlands|Sweden|Switzerland|Australia|Japan|Singapore|India|Brazil|Israel|Ireland|Poland|China|South\s+Korea"
)
_DATELINE_CITY_REGION_RE = re.compile(
    rf"(?m)^\s*[A-Z][A-Za-z.'-]+(?:\s+[A-Z][A-Za-z.'-]+){{0,2}}\s*,\s*(?:{_GEO_REGION_PAT})\s*$"
)

# Press-release dateline: "LONDON, 22 September 2026 —" or "New York, NY, September 2, 2026 –"
_PRESS_DATELINE_RE = re.compile(
    rf"(?:^|\n)\s*[A-Z][A-Za-z/,\s]{{1,35}}(?:,\s*|\s+[–—-]\s*)"
    rf"(?:{_DAY_MONTH_YEAR}|{_MONTH_DAY_YEAR})\s*[—–-]\s*",
)

# AWS footer tail: "on 24 SEP 2026 in Amazon EventBridge, ..." (DOTALL handles segmented newlines)
_ON_DATE_IN_TAIL_RE = re.compile(
    rf"(?is)\s+on\s+(?:{_DAY_MONTH_YEAR}|{_MONTH_DAY_YEAR}|{_NUMERIC_DATE})[\s\n]+in\s+.*$",
)

# General embedded date (with optional leading date label & surrounding separators)
_EMBEDDED_DATE_RE = re.compile(
    rf"(?i)"
    rf"(?:[|•·—–-]\s*)?"
    rf"(?:(?:Published|Updated|Posted|Last\s+edited|Edited|Date)(?:\s+on)?\s*:?\s*|\bon\s+)?"
    rf"(?:{_MONTH_DAY_YEAR}|{_DAY_MONTH_YEAR}|{_NUMERIC_DATE})"
    rf"(?:\s*[|•·—–-])?",
)
_LABELED_MONTH_YEAR_RE = re.compile(
    rf"(?i)(?:[|•·—–-]\s*)?{_LABELED_MONTH_YEAR}(?:\s*[|•·—–-])?"
)

# Reading time: "17 min read", "| 15 minutes", "• 9 min read", "15 minutes read"
_READING_TIME_RE = re.compile(
    r"(?i)(?:[|•·—–-]\s*)?\b(?:an?|\d+)\s*(?:min(?:ute)?s?|hrs?|hours?)(?:\s+read(?:ing)?)?"
    r"(?=\s*$|\s*[|•·,;\n]|\s+(?:Published|Updated|Posted|by\b))",
)
_READING_TIME_EXPLICIT_RE = re.compile(
    r"(?i)(?:[|•·—–-]\s*)?\b(?:an?|\d+)\s*(?:min(?:ute)?s?|hrs?|hours?)\s+read(?:ing)?\b",
)

# Handles:
# 1. Bracketed handle: "[@ NickVanWig]", "[ @ NickVanWig ]"
_BRACKET_HANDLE_RE = re.compile(r"\[\s*@\s*[A-Za-z0-9_.-]+\s*\]")
# 2. Bluesky handle: "bsky:intertwingly.net"
_BSKY_HANDLE_RE = re.compile(r"(?i)\bbsky:[A-Za-z0-9_.-]+\b")
# 3. @username handle (NO space after @, not part of an email address)
_AT_HANDLE_RE = re.compile(r"(?:[·•|]\s*)?(?<![\w.])@[A-Za-z0-9_][A-Za-z0-9_.-]*")

# Social links in parentheses: "(LinkedIn, X)", "(LinkedIn)", "(Twitter, GitHub)"
_SOCIAL_PAREN_RE = re.compile(
    r"(?i)\(\s*(?:(?:LinkedIn|Twitter|GitHub|Mastodon|Bluesky|Website|Blog|YouTube|Instagram|Threads|X)"
    r"(?:\s*(?:,|/|&|\band\b)\s*)?)+\s*\)"
)

# Markdown link: "[Raunak choudhary](https://...)" or "[Raunak choudhary] (https://...)"
_MARKDOWN_LINK_RE = re.compile(r"\[([^\[\]]+)\]\s*\(\s*https?://[^)\s]+\s*\)")
_BARE_URL_RE = re.compile(r"https?://\S+|www\.\S+", re.IGNORECASE)

# Svelte / Vue HTML-comment leakage artifacts if caller passes raw dom.readable_text
_SVELTE_COMMENT_RE = re.compile(r"\[(?:-?\d+|0\s+([^\]]+))\]")
_HTML_COMMENT_RE = re.compile(r"<!--.*?-->", re.DOTALL)

# Screen-reader / heading labels (also handles inline without newline for flat spaced_text!)
_ABOUT_HEADING_INLINE_RE = re.compile(
    r"(?i)(?:^|\n)\s*(?:/\s*)?About\s+the\s+author(?:\s*s)?\s*:?(?:\s*/\s*About\s+the\s+author(?:\s*s)?\s*:?)*\s*(?=\n|$|[A-Z])"
)
_AUTHOR_NAME_SR_RE = re.compile(r"(?:^|\n|\s+)Author\s+Name\s+(?=[A-Z])")
_LEADING_NAME_SR_RE = re.compile(r"(?:^|\n)\s*Name\s+(?=[A-Z][a-z]+(?:\s+[A-Z]))")

# Missing-space fixes
_MISSING_SPACE_PREFIX_RE = re.compile(
    r"(?i)^((?:This\s+)?(?:blog\s+post|blog|article|post)\s+(?:was\s+)?(?:written|authored|co-authored)\s+by|"
    r"(?:Authored|Written|Co-authored|Posted|Published|Presented|Created|Updated)\s+by|"
    r"Authors?:|By:)(?=[^\W\d_])"
)
_MISSING_SPACE_BY_RE = re.compile(r"^(By|BY|by)(?=[A-Z][a-z])")
_MISSING_SPACE_READTIME_RE = re.compile(
    r"(?<=[^\W\d_])(\d+\s*(?:min(?:ute)?s?|hrs?|hours?)\b)",
    re.IGNORECASE,
)
_MISSING_SPACE_COMMA_RE = re.compile(r"(?<=[^\s,]),(?=[^\W\d_])")
_MISSING_SPACE_SEP_RE = re.compile(r"(?<=\S)([•·|])(?=\S)")

# Missing-space Name+Role split (e.g. "Luke Phillips-SheardEngineering Manager",
# "Swati ManochaOffice of the CISO", "Jonathan HefnerMember of Technical Staff")
_ROLE_CONCAT_STARTERS = (
    r"Engineering|Engineer|Software|Senior|Staff|Principal|Distinguished|"
    r"Member\s+of|Office\s+of|Director|Manager|Lead|Head\s+of|Product|"
    r"Founder|Co-founder|CTO|CEO|CPO|CFO|COO|CIO|CISO|SVP|EVP|VP\b|"
    r"Research|Technical|Developer|DevRel|Frontend|Backend|Full[- ]?Stack|"
    r"Systems|Hardware|Solutions|Architect|Designer|Marketing|Community|"
    r"Data|Machine|UX\b|UI\b|GTM\b|Quant|Graphics|Security|"
    r"Cloud|Platform|Infrastructure|Operations|BizOps|Tech\s+Editor|"
    r"Chief|Associate|Assistant|Fellow|Intern|Writer|Author|Scientist|"
    r"Analyst|Specialist|Consultant|Advisor|Partner|President|Vice|"
    r"Group\s+Product|Global\s+Payments|Regional|Program\s+Manager|"
    r"Creative\s+Technologist|Twilion|Contributor"
)
_MISSING_SPACE_ROLE_RE = re.compile(rf"(?=(?:{_ROLE_CONCAT_STARTERS})\b)")

# 3+ spaces separating two multi-word person names (e.g. HubSpot: "Karina Devadoss   Brian LaMattina")
_WIDE_SPACE_AUTHOR_SEP_RE = re.compile(
    r"(?<=[^\W\d_]) {3,}(?=[^\W\d_][^\s]+\s+[^\W\d_])"
)

# Leading byline prefixes (order: longest / most specific first)
_LEADING_BY_PREFIX_RES: tuple[re.Pattern[str], ...] = (
    re.compile(r"(?i)^//\s*By\s*:?\s*"),
    re.compile(r"^[—–]\s+"),
    re.compile(
        r"(?i)^(?:This\s+)?(?:blog\s+post|blog|article|post)\s+"
        r"(?:was\s+)?(?:written|authored|co-authored)\s+by\s*:?\s*"
    ),
    re.compile(
        r"(?i)^(?:This\s+)?(?:blog\s+post|blog|article|post)\s+"
        r"contains\s+contributions\s+from\s*:?\s*"
    ),
    re.compile(
        r"(?i)^(?:Written|Authored|Co-authored|Posted|Published|Presented|Created|Updated|Contributed|"
        r"Article|Blog\s+post|Blog|Post|Story|Essay|Guest\s+post|Reported|Interview)\s+by\s*:?\s*"
    ),
    re.compile(r"(?i)^Authors?\s*:\s*"),
    re.compile(r"(?i)^By\s*:\s*"),
    re.compile(r"(?i)^By\s+"),
    re.compile(r"(?i)^par\s+"),
    re.compile(r"(?i)^Contributors?\s*:?\s*(?=\n|[A-Z])"),
)

# Team-colon intro right after a by-prefix:
# "Anthropic's Applied AI team: Prithvi Rajasekaran, Ethan Dixon, ..."
_TEAM_COLON_INTRO_RE = re.compile(
    r"^(?:[A-Z][\w'’.-]*(?:\s+[A-Za-z][\w'’.-]*){0,5}\s+(?:team|group|lab|labs|org))\s*:\s*",
    re.IGNORECASE,
)

# Secondary credit clauses (stripped ONLY AFTER leading prefixes have been removed!)
# Order matters: "with/and (special) thanks to" MUST precede bare "(special) thanks to"
# so "Sam McAllister, with thanks to ..." does not leave a stray "with".
_SECONDARY_CREDIT_CLAUSE_RES: tuple[re.Pattern[str], ...] = (
    re.compile(r"(?i)(?:[.,;—–-]\s*|\s+)(?:with|and)\s+(?:special\s+)?thanks\s+to\b.*$", re.DOTALL),
    re.compile(r"(?i)(?:[.,;—–-]\s*|\s+)(?:Special\s+)?thanks(?:\s+go)?\s+to\b.*$", re.DOTALL),
    re.compile(r"(?i)(?:[.,;—–-]\s*|\s+)We(?:'re|\s+are)\s+(?:also\s+)?grateful\s+to\b.*$", re.DOTALL),
    re.compile(
        r"(?i)(?:[.,;—–-]\s*|\s+)with\s+(?:valuable\s+|additional\s+|significant\s+)?"
        r"contributions?\s+from\b.*$",
        re.DOTALL,
    ),
    re.compile(r"(?i)(?:[.,;—–-]\s*|\s+)(?:with\s+)?help\s+from\b.*$", re.DOTALL),
    re.compile(r"(?i)(?:[.,;—–-]\s*|\s+)in\s+collaboration\s+with\b.*$", re.DOTALL),
    re.compile(r"(?i)(?:[.,;—–-]\s*|\s+|\n)Reviewed\s+by\b.*$", re.DOTALL),
    re.compile(
        r"(?i)(?:[.,;—–-]\s*|\s+|\n)(?:Tech(?:nical)?\s+)?(?:Edited|Fact[- ]checked|Proofread)\s+by\b.*$",
        re.DOTALL,
    ),
    re.compile(r"(?i)(?:[.,;—–-]\s*|\s+|\n)Co-authored\s+by\b.*$", re.DOTALL),
    re.compile(r"(?i)(?:[.,;—–-]\s*|\s+|\n)Leadership\s*:\s*.*$", re.DOTALL),
    re.compile(r"(?i)(?:[.,;—–-]\s*|\s+|\n)Contributors?\s*:\s*.*$", re.DOTALL),
)

# Trailing prose / relative / appositive clauses after primary authors
# Note: intentionally NO re.DOTALL on prose sentence so multi-paragraph bio lists
# (e.g. Shopify Contributors) only truncate the current paragraph, never later authors!
# Keep trailing initial "." intact (e.g. "Erik S. This work..." keeps "Erik S.").
_TRAILING_PROSE_SENTENCE_RE = re.compile(
    r"(?<=\.)\s+"
    r"(?:This\s+(?:work|post|article|blog)|We\s+(?:also|'re|are)|"
    r"Interested\s+candidates|Opinions\s+expressed|He\s+|She\s+|They\s+|"
    r"Originally\s+from|I\s+build)[^\n]*",
)
_TRAILING_RELATIVE_CLAUSE_RE = re.compile(
    r",\s+who\s+(?:all\s+|also\s+|is\s+|are\s+|was\s+|were\s+|[a-z]+).*$",
    re.DOTALL,
)
_TRAILING_APPOSITIVE_ROLE_RE = re.compile(
    r"(?i),\s+(?:an?|the)\s+"
    r"(?:member|researcher|lead|engineer|developer|scientist|manager|director|"
    r"founder|co-founder|architect|writer|author|designer|product|head|staff|"
    r"senior|principal|intern|fellow|advocate|specialist|vp|cto|ceo|cpo)\b.*$",
    re.DOTALL,
)

# Secondary-credit role labels (person attached to this role is dropped if primary authors exist)
_SECONDARY_ROLE_LINE_RE = re.compile(
    r"(?i)^(?:Tech(?:nical)?\s+Editor|Copy\s+Editor|Managing\s+Editor|"
    r"Technical\s+Reviewer|Reviewer|Contributor)$"
)

# Credential suffixes like ", PhD", ", M.D.", ", MBA"
_CREDENTIAL_SUFFIX_RE = re.compile(
    r"(?i),\s*(?:Ph\.?D\.?|M\.?D\.?|M\.?Sc\.?|M\.?S\.?|B\.?Sc\.?|MBA|CFA|CISSP|PE|Esq\.?)\s*$"
)

# Trailing overflow / guest badges
_OVERFLOW_BADGE_RE = re.compile(
    r"(?i)(?:,?\s*(?:and\s+)?\d+\s+(?:other|others|more)\b|\s*\+\s*\d+\s*(?:more|others?)?\s*$|\s*\d+\+\s*$)"
)
_TRAILING_GUEST_RE = re.compile(r"\s+guest\s*$")

# Strong role keywords used to identify role/affiliation chunks & suffixes
_ROLE_KEYWORD_RE = re.compile(
    r"\b(?:"
    r"engineer(?:ing)?|developer|devrel|advocate|architect|designer|researcher|"
    r"scientist|manager|director|founder|co-founder|co-creator|creator|"
    r"writer|author|editor|specialist|analyst|consultant|advisor|investor|"
    r"technologist|blackbelt|intern|fellow|partner|partnerships|president|"
    r"vp|svp|evp|cto|ceo|cpo|cfo|coo|cio|ciso|tlm|gtm|ux|ui|bizops|devops|sre|"
    r"marketing|community|assurance|standards|performance|business|"
    r"operations|infrastructure|platform|platforms|solutions|relations|"
    r"communications|ecosystem|workspace|frameworks?|payments|hospitality|"
    r"intelligence|management|analytics|security|cloud|trust|research|"
    r"twilion|contributor|product|program|regional|global|quant|graphics|"
    r"frontend|backend|fullstack|full-stack|systems|hardware|distinguished|"
    r"principal|staff|senior|sr\.?|chief|head|lead|member|office|host|"
    r"accelerator|startups?|astroparticle|physics|centre|center|institute|"
    r"university|labs?|ltd\.?|inc\.?|llc|corp\.?|media|oath|verizon|confluent|"
    r"google|stripe|shopify|anthropic|openai|brain\s+co|citadel|bain|metronome|"
    r"notion|figma|skyscanner|perplexity|dagster|alpic|igalia|raspberry\s+pi|"
    r"general\s+development|augmented\s+reality|arcore|latam|apac|emea|"
    r"mcp\s+apps|core\s+ml|ai\s+apps|evil\s+martians|dev\s+propulsion|"
    r"scalable\s+systems|developer\s+studio|cloud\s+conversational|"
    r"smart\s+disputes|marketplaces|payouts|consumer\s+product"
    r")\b",
    re.IGNORECASE,
)

# Composable inline role start patterns (only matched AFTER >= 2 name words)
_ROLE_MODIFIER_PREFIX = (
    r"(?:(?:Senior|Sr\.?|Staff|Principal|Distinguished|Associate|Lead|Junior|Chief|"
    r"Group|Global|Regional|Android|iOS|Web|Mobile|Cloud|Core|AI|ML|Data|"
    r"Software|Engineering|Design|Startup|Relations|Ecosystem|Operations|Community|"
    r"Graphics|Solutions|Systems|Hardware|Frontend|Backend|Platform|"
    r"Infrastructure|Security|Product|Program|Research|Technical|Developer|"
    r"Production|Front\s+End|UX|UI|Quant|GTM|DevRel|Content|Editorial|Communications)\s+){1,5}"
)
_INLINE_ROLE_START_RE = re.compile(
    rf"\b(?:"
    rf"Member\s+of\s+Technical\s+Staff|"
    rf"Office\s+of\s+the\s+CISO|"
    rf"Head\s+of\b|"
    rf"Director(?:\s+of\b|,|\s+[A-Z]|$)|"
    rf"Chief\s+[A-Z]|"
    rf"Vice\s+President\b|"
    rf"Group\s+Product\b|"
    rf"{_ROLE_MODIFIER_PREFIX}(?:Engineer|Developer|Manager|Director|Lead|"
    rf"Scientist|Designer|Writer|Author|Architect|Analyst|Specialist|"
    rf"Advocate|Relations|Marketing|Solutions|Research|Assurance|Intern|"
    rf"Associate|Coordinator|Evangelist|Fellow|Strategist|Editor)\b|"
    rf"Developer\s+(?:Advocate|Relations|Marketing)\b|"
    rf"DevRel\b|"
    rf"Solutions\s+Architect\b|"
    rf"Technical\s+(?:Writer|Author|Solutions)\b|"
    rf"UX\s+Research\b|"
    rf"Quant\s+Research\b|"
    rf"GTM\s+(?:Lead|Industries)\b|"
    rf"MCP\s+Apps\s+Co-creator\b|"
    rf"Generative\s+AI\b|"
    rf"Creative\s+Technologist\b|"
    rf"North\s+America\s+GDSC\b|"
    rf"Americas\s+Program\s+Lead\b|"
    rf"Google\s+for\s+startups\b|"
    rf"Erlangen\s+Centre\b|"
    rf"Scalable\s+Systems\b|"
    rf"Product\s+(?:Assurance|and\s+Business)\b|"
    rf"API\s+Standards\b|"
    rf"Global\s+Payments\b|"
    rf"BizOps\b|"
    rf"Founder(?:\s+&|\s+and|\s+of|,|$)|"
    rf"Co-founder\b|"
    rf"Manager\s+[IVX]+\b|"
    rf"Engineering\s+Intern\b|"
    rf"Tech(?:nical)?\s+Editor\b|"
    rf"Twilion\b|"
    rf"CTO\b|CEO\b|CPO\b|CFO\b|COO\b|CIO\b|CISO\b|SVP\b|EVP\b|"
    rf"(?:Engineer|Engineering|Designer|Architect|Marketing|Community)(?=\s*(?:$|,))"
    rf")",
    re.IGNORECASE,
)

# Role terminator words for inline multi-card splitting (flat spaced_text cards)
_ROLE_TERMINATOR_RE = re.compile(
    r"(?i)^(?:Engineer|Engineering|Manager|Lead|Director|Advocate|Scientist|Architect|"
    r"Designer|Writer|Author|Specialist|Technologist|Blackbelt|Editor|"
    r"Developer|Intern|Staff|CTO|CEO|CPO|SVP|VP|Twilion|Co-creator|"
    r"Marketing|Community|Standards|Performance|Assurance|Relations|"
    r"Business|Payments|Labs|AI|LATAM|Igalia|Ltd|Confluent|TLM|Co\.?|"
    r"Ecosystem|Experts|Frameworks|ARCore|Reality|Physics|Bain|Citadel|"
    r"Radar|Intelligence|Link|Management|Marketplaces|Travel|Global|Disputes|"
    r"Product|Connect|team|Studio|Workspace|Platforms)$"
)

# Bio sentence verbs following a person's name
_BIO_VERB_RE = re.compile(
    r"\b(?:is\s+(?:a|an|the)\b|was\s+(?:a|an|the)\b|"
    r"works\s+(?:on|at|for|in|with|across)\b|"
    r"leads\s+(?:the|a|an)\b|manages\s+(?:the|a|an)\b|"
    r"builds\s+|focuses\s+on\b|has\s+been\b|joined\s+|"
    r"serves\s+as\b|specializes\s+in\b|writes\s+about\b|"
    r"oversees\s+|runs\s+the\b|designed\b|created\b)",
)

_BIO_START_PRONOUN_RE = re.compile(
    r"(?i)^(?:He|She|They|I|We|It|Originally|Previously|Currently|"
    r"Before\s+joining|Opinions\s+expressed|This\s+work|Interested\s+candidates|"
    r"Former\s+|Advisor\s+and\s+Investor)\b"
)

# Multi-bio flat line extractor (e.g. Stripe spaced_text:
# "Jack Loughran Jack Loughran is a Software Engineer... Cara Mecozzi Cara Mecozzi is a technical writer...")
_FLAT_REPEATED_BIO_RE = re.compile(
    r"\b(?P<first>[^\W\d_][^\W\d_'-]+)\s+"
    r"(?P<rest>[^\W\d_][^\W\d_'-]+(?:\s+[^\W\d_][^\W\d_'-]+)?)\s+"
    r"(?P=first)(?:\s+(?P=rest))?\s+"
    r"(?:is\s+(?:a|an|the)\b|works\s+(?:on|at|for|in|with|across)\b)"
)

# Article title / prose heuristic (e.g. Stripe's related-article links inside "About the authors")
_ARTICLE_TITLE_STARTER_RE = re.compile(
    r"^(?:How|Why|What|When|Where|Building|Extending|Formatting|Introducing|"
    r"Meet|Modern|Using|Scaling|Understanding|Getting|Learning|Making|"
    r"Writing|Running|Testing|Deploying|Inside|Designing|Optimizing|"
    r"Migrating|Rethinking|Exploring|Debugging|Deep\s+Dive|A\s+Guide|Yep,)\s+",
)
_PROSE_STOPWORDS = frozenset(
    {
        "the",
        "a",
        "an",
        "to",
        "for",
        "with",
        "from",
        "into",
        "that",
        "which",
        "their",
        "your",
        "our",
        "how",
        "as",
        "at",
        "on",
        "in",
        "is",
        "are",
        "was",
        "were",
        "built",
        "uses",
        "flow",
        "pay",
        "own",
        "its",
        "about",
        "across",
        "entire",
        "working",
        "where",
        "who",
        "so",
        "up",
        "right",
    }
)

# Dash-separated role suffix: "Jarrod Ballou - Head of Brand Creative"
_DASH_ROLE_RE = re.compile(r"\s+[—–-]\s+(.+)$")

# Trailing parenthetical role/affiliation: "Tarun Pothulapati (Engineer)",
# "Joel Persson (Research Scientist, Computational Economics)"
# Only matches parens at end-of-item (before separator or end-of-string),
# NEVER middle nicknames like "Jackie (Jiaqi) Xu" or "Vaibhav (VB) Srivastav"!
_TRAILING_PAREN_RE = re.compile(
    r"\s*\(([^()]{1,120})\)(?=\s*(?:$|[,;/&|\n•·]|\band\b|\bguest\b))",
    re.IGNORECASE,
)

# Placeholders for avatar initials like "xx" before "tugot17"
_AVATAR_PLACEHOLDER_TOKENS = frozenset({"xx", "zz", "n/a", "na", "--", "??"})

# Standalone junk segments to ignore
_STANDALONE_JUNK_RE = re.compile(
    r"(?i)^(?:author|authors|name|by|written\s+by|posted\s+by|published\s+by|"
    r"guest|share|permalink|comments|follow|subscribe|linkedin|twitter|github|"
    r"x|website|blog|s|/|\||•|·|,|;|:|-|—|–|\+|\d+\+|\+\d+)$"
)

# Connectors that join inline segments when assembling DOM segments
_PURE_CONNECTOR_SEGS = frozenset(
    {
        ",",
        ";",
        ":",
        "&",
        "and",
        "or",
        "/",
        "•",
        "·",
        "|",
        "—",
        "–",
        "-",
        ")",
        "]",
        ".",
        "),",
        ").",
        ", and",
        ", &",
        "), and",
    }
)
_PREFIX_JOIN_SEGS = re.compile(
    r"(?i)^(?:by|by:|author:|authors:|written\s+by:?|authored\s+by:?|"
    r"co-authored\s+by:?|posted\s+by:?|published\s+by:?|presented\s+by:?|"
    r"updated\s+by:?|reviewed\s+by:?|published\s+on|updated\s+on|on|par|//\s*by)$"
)
_PROSE_CONTINUATION_START_RE = re.compile(
    r"^(?:is\s+|was\s+|works\s+|leads\s+|manages\s+|builds\s+|team\.?$|and\s+|"
    r"or\s+|of\s+|for\s+|at\s+|on\s+|in\s+|with\s+|from\s+|who\s+|par\s+|s$)"
)
_TRAILING_PREPOSITION_END_RE = re.compile(
    r"(?i)(?:[,;/&|(\[]|\b(?:of|our|the|a|an|for|at|with|from|in|to|including|and|by|on|par))\s*$"
)


# ---------------------------------------------------------------------------
# Internal helpers
# ---------------------------------------------------------------------------

def _clean_unicode_and_artifacts(text: str) -> str:
    value = unicodedata.normalize("NFKC", text)
    value = _ZERO_WIDTH_RE.sub("", value)
    value = _HTML_COMMENT_RE.sub(" ", value)
    value = _APOSTROPHE_VARIANTS_RE.sub("'", value)
    value = _DOUBLE_APOSTROPHE_RE.sub("'", value)
    # Unwrap literal markdown links: [Raunak choudhary] (https://...) -> Raunak choudhary
    value = _MARKDOWN_LINK_RE.sub(r"\1", value)
    # Strip Svelte hydration comments like [-1] or [0 LiquidAI] -> LiquidAI
    value = _SVELTE_COMMENT_RE.sub(
        lambda m: f" {m.group(1)} " if m.group(1) else " ", value
    )
    # Strip stray unclosed Svelte prefixes like "[-1" or "[0"
    value = re.sub(r"\[(?:-1|0)\b", " ", value)
    # Unwrap Vue-commented single bracketed string like "[GitLab]" (not "[@handle]")
    stripped = value.strip()
    if (
        len(stripped) >= 3
        and stripped.startswith("[")
        and stripped.endswith("]")
        and "@" not in stripped
        and "[" not in stripped[1:-1]
        and "]" not in stripped[1:-1]
    ):
        value = stripped[1:-1]
    # Remove bare URLs
    value = _BARE_URL_RE.sub(" ", value)
    return value


def _assemble_segments(segments: Sequence[str]) -> str:
    """Reassemble ordered DOM text segments into logical lines.

    Preserves card/block boundaries as newlines while stitching back inline
    punctuation, unbalanced parentheses/brackets, and split prose clauses.
    """

    cleaned_segs: list[str] = []
    for raw in segments:
        if raw == "\n":
            cleaned_segs.append("\n")
            continue
        seg = _clean_unicode_and_artifacts(raw)
        seg = re.sub(r"[ \t\r\f\v]+", " ", seg).strip()
        if not seg:
            continue
        cleaned_segs.append(seg)

    # Filter stray outer Svelte "[" ... "]" wrapping a multi-card list
    # (keep "[" when immediately followed by "@" for PlanetScale "[ @ handle ]").
    filtered: list[str] = []
    for i, seg in enumerate(cleaned_segs):
        if seg == "[":
            nxt = cleaned_segs[i + 1] if i + 1 < len(cleaned_segs) else ""
            if not nxt.startswith("@"):
                continue
        elif seg == "]":
            prev = filtered[-1] if filtered else ""
            if "@" not in prev and "[" not in prev:
                continue
        filtered.append(seg)

    lines: list[str] = []
    paren_depth = 0
    bracket_depth = 0

    for seg in filtered:
        if seg == "\n":
            if lines and lines[-1] != "":
                lines.append("")
            paren_depth = 0
            bracket_depth = 0
            continue

        join_prev = False
        if lines and lines[-1]:
            prev = lines[-1]
            if paren_depth > 0 or bracket_depth > 0:
                join_prev = True
            elif seg in _PURE_CONNECTOR_SEGS or seg[0] in ",;:.])":
                join_prev = True
            elif seg == "[":
                join_prev = True
            elif _PREFIX_JOIN_SEGS.match(prev):
                join_prev = True
            elif _TRAILING_PREPOSITION_END_RE.search(prev) and not re.match(
                r"(?i)^(?:about\s+the\s+author|contributors?|leadership)\b", prev
            ):
                join_prev = True
            elif _PROSE_CONTINUATION_START_RE.match(seg):
                join_prev = True
            elif prev.endswith("Author") and seg == "Name":
                join_prev = True
            elif re.match(r"(?i)^about\s+the\s+author$", prev) and seg.lower() == "s":
                join_prev = True
            elif seg.lower() == "in" and _EMBEDDED_DATE_RE.search(prev):
                join_prev = True

        if join_prev and lines:
            prev = lines[-1]
            if seg[0] in ",;:.])" or prev.endswith(("(", "[")):
                lines[-1] = prev + seg
            else:
                lines[-1] = f"{prev} {seg}"
        else:
            if lines and lines[-1] == "":
                lines[-1] = seg
            else:
                lines.append(seg)

        paren_depth = max(0, paren_depth + seg.count("(") - seg.count(")"))
        bracket_depth = max(0, bracket_depth + seg.count("[") - seg.count("]"))

    return "\n".join(line for line in lines if line)


def _split_missing_space_names(line: str) -> str:
    """Split missing-space concatenated names like 'Richard MarmorsteinAustin Ray'.

    Preserves legitimate CamelCase surnames (LeCun, McCullough, VanBenschoten,
    BenKhaled, LaMattina, MacWilliam), CamelCase given names (ZhongLi Shen,
    LinKai Ma), and brand/org compounds (ClickStack, OpenAI, DevRel, GeForce).
    """

    # Never split CamelCase tokens inside explicit org/team lines
    if re.search(r"(?i)\b(?:team|working\s+group|community|writers|dev\s+blog|engineering)\b$", line):
        return line

    tokens = line.split(" ")
    if len(tokens) < 2:
        return line

    out: list[str] = []
    for idx, tok in enumerate(tokens):
        # Need BOTH a previous token AND a following token to be a surname+firstname glue.
        if idx == 0 or idx == len(tokens) - 1 or len(tok) < 5:
            out.append(tok)
            continue
        # Never split if preceded by punctuation-terminated token (start of a new
        # comma/list item like ", LinKai Ma,") or determiner/conjunction ("The", "and")
        prev_tok = tokens[idx - 1]
        if prev_tok[-1] in ",;:/•·|&(" or prev_tok.lower() in {
            "the",
            "a",
            "an",
            "of",
            "for",
            "at",
            "in",
            "by",
            "and",
            "or",
        }:
            out.append(tok)
            continue
        if not re.match(r"^(?:[^\W\d_]|['-])+$", tok):
            out.append(tok)
            continue

        split_positions: list[int] = []
        for pos in range(1, len(tok) - 1):
            if tok[pos - 1].islower() and tok[pos].isupper():
                left_part = tok[:pos]
                right_part = tok[pos:]
                if left_part in _CAMEL_SURNAME_PREFIXES:
                    continue
                if right_part in _TECH_CAMEL_SUFFIXES:
                    continue
                if len(right_part) >= 2 and (
                    right_part[1].islower() or right_part[:2].isupper()
                ):
                    split_positions.append(pos)

        if not split_positions:
            out.append(tok)
            continue

        pieces: list[str] = []
        last = 0
        for pos in split_positions:
            pieces.append(tok[last:pos])
            last = pos
        pieces.append(tok[last:])
        out.append("\n".join(pieces))

    return " ".join(out).replace(" \n", "\n").replace("\n ", "\n")


def _strip_missing_space_glues(text: str) -> str:
    """Insert boundaries for missing-space prefixes, roles, names, and reading times."""

    lines: list[str] = []
    for raw_line in text.splitlines():
        # Preserve wide 3+ space gaps between multi-word person names (HubSpot)
        # before collapsing inline runs of spaces.
        prepared = _WIDE_SPACE_AUTHOR_SEP_RE.sub("\n", raw_line.replace("\t", " "))
        for sub_raw in prepared.splitlines():
            line = re.sub(r" {2,}", " ", sub_raw).strip()
            if not line:
                continue
            line = _MISSING_SPACE_PREFIX_RE.sub(r"\1 ", line)
            line = _MISSING_SPACE_BY_RE.sub(r"\1 ", line)
            line = _MISSING_SPACE_READTIME_RE.sub(r" \1", line)
            line = _MISSING_SPACE_SEP_RE.sub(r" \1 ", line)
            line = _MISSING_SPACE_COMMA_RE.sub(", ", line)
            # Missing-space Name+Role (e.g. "Luke Phillips-SheardEngineering Manager")
            # Only split after a Unicode lowercase letter so uppercase acronyms never split,
            # and skip explicit org/team bylines like "OpenAI Rosalind team".
            if not re.search(r"(?i)\b(?:team|working\s+group|community)\b$", line):
                line = _MISSING_SPACE_ROLE_RE.sub(
                    lambda m: "\n" if m.start() > 0 and line[m.start() - 1].islower() else "",
                    line,
                )
            for sub in line.splitlines():
                sub = sub.strip()
                if sub:
                    lines.append(_split_missing_space_names(sub))
    return "\n".join(lines)


def _initials_match(initials: str, following_text: str) -> bool:
    """Return True if 2-3 uppercase letters match initials of the following name."""

    if not re.match(r"^[A-Z]{2,3}$", initials):
        return False
    target = re.sub(r"(?i)^by\s+", "", following_text.strip())
    words = re.findall(r"[^\W\d_][\w'-]*", target)
    if len(words) < len(initials):
        return False
    first_letters = "".join(w[0].upper() for w in words[: len(initials)])
    if first_letters == initials and all(w[0].isupper() for w in words[: len(initials)]):
        return True
    if len(initials) == 2 and len(words) >= 2:
        if words[0][0].upper() + words[-1][0].upper() == initials and words[0][0].isupper():
            return True
    return False


def _looks_like_handle_for_name(token: str, prev_name: str) -> bool:
    """Return True if a single token looks like a username/handle for prev_name."""

    if " " in token or not prev_name:
        return False
    norm_tok = re.sub(r"[^a-z0-9]", "", token.casefold())
    norm_prev = re.sub(r"[^a-z0-9]", "", normalize_author_key(prev_name))
    prev_parts = normalize_author_key(prev_name).split()
    if not norm_tok or not norm_prev:
        return False

    # Lowercase / slug handle (e.g., ykhrustalev, iamleonie, j-chim, rchadha-nv, marcsun13)
    if re.match(r"^[a-z][a-z0-9_-]{1,}$", token):
        return True
    # CamelCase handle compressing prev_name (e.g., "BenOliveri", "ArthurZ")
    if norm_tok == norm_prev:
        return True
    if (
        len(prev_parts) >= 2
        and norm_tok.startswith(prev_parts[0])
        and len(norm_tok) > len(prev_parts[0])
    ):
        if prev_parts[-1].startswith(norm_tok[len(prev_parts[0]) :]):
            return True
    return False


def _looks_like_article_title_or_prose(text: str) -> bool:
    """Return True for leaked article titles or full prose sentences inside bio boxes."""

    stripped = text.strip()
    if not stripped:
        return True
    if ":" in stripped and not re.match(r"(?i)^(?:authors?|by|contributors?)\s*:", stripped):
        return True
    if _ARTICLE_TITLE_STARTER_RE.match(stripped):
        words = stripped.split()
        if len(words) >= 4:
            return True
    words = re.findall(r"(?:[^\W\d_]|')+", stripped)
    if len(words) >= 6:
        lower_stops = sum(1 for w in words if w.lower() in _PROSE_STOPWORDS)
        if lower_stops >= 2:
            return True
    if _BIO_START_PRONOUN_RE.match(stripped):
        return True
    if stripped.endswith(".") and len(words) >= 5 and _BIO_VERB_RE.search(stripped):
        return True
    return False


def _looks_like_person_prefix(words: list[str]) -> bool:
    """Return True if the leading 2 words look like a person's First Last name."""

    if len(words) < 2:
        return False
    w0, w1 = words[0], words[1]
    if _ROLE_KEYWORD_RE.fullmatch(w0) or _ROLE_KEYWORD_RE.fullmatch(w1):
        return False
    non_person_first = {
        "north",
        "south",
        "east",
        "west",
        "americas",
        "global",
        "general",
        "google",
        "stripe",
        "shopify",
        "anthropic",
        "openai",
        "amazon",
        "microsoft",
        "verizon",
        "confluent",
        "erlangen",
        "raspberry",
        "scalable",
        "augmented",
        "generative",
        "creative",
        "android",
        "startup",
        "startups",
        "core",
        "smart",
        "api",
        "mcp",
        "ai",
        "ml",
        "ux",
        "ui",
        "gtm",
        "cloud",
        "devrel",
        "former",
        "office",
        "member",
        "head",
        "group",
        "the",
        "geforce",
        "now",
        "money",
        "link",
        "consumer",
    }
    if w0.lower() in non_person_first or w1.lower() in non_person_first:
        return False
    if w0.lower() in _PROSE_STOPWORDS or w1.lower() in _PROSE_STOPWORDS:
        return False
    # Reject internal CamelCase brand words like "GeForce" or ALL-CAPS "NOW" as 2nd word
    if _CAMEL_BRAND_RE.match(w0) and not any(
        w0.startswith(p) and len(w0) > len(p) + 1 for p in _CAMEL_SURNAME_PREFIXES
    ):
        return False
    if len(w1) >= 3 and w1.isupper():
        return False
    return bool(
        re.match(r"^[^\W\d_](?:[^\W\d_]|[.'-])*$", w0)
        and re.match(r"^[^\W\d_](?:[^\W\d_]|[.'-])*$", w1)
    )


def _is_role_or_affiliation_chunk(chunk: str) -> bool:
    """Return True if an entire line/comma-chunk is a role, title, or org affiliation."""

    cleaned = " ".join(chunk.split()).strip(" ,;-–—•·|")
    if not cleaned:
        return True
    if _STANDALONE_JUNK_RE.match(cleaned):
        return True
    if _SECONDARY_ROLE_LINE_RE.match(cleaned):
        return True
    # "@ Company" pattern ONLY when NOT preceded by a person name (so
    # "Member of Technical Staff @ Brain Co" is True, while
    # "James Huang Member of Technical Staff @ Brain Co" is False and gets split!)
    at_m = re.search(r"@\s+[A-Z]", cleaned)
    if at_m:
        before_at = cleaned[: at_m.start()].strip()
        if not before_at or not _looks_like_person_prefix(before_at.split()[:2]):
            return True
    # ALL-CAPS 2-5 letter region/title acronym
    if re.match(
        r"^(?:CTO|CEO|CPO|CFO|COO|CIO|CISO|SVP|EVP|VP|TLM|LATAM|APAC|EMEA|USA|UK|FX)$",
        cleaned,
    ):
        return True
    # Starts directly with an explicit role phrase
    if _INLINE_ROLE_START_RE.match(cleaned):
        return True
    words = re.findall(r"(?:[^\W\d_]|\d|[.&'-])+", cleaned)
    if not words:
        return True
    if _ROLE_KEYWORD_RE.search(cleaned):
        if _ROLE_KEYWORD_RE.match(words[0]):
            return True
        if len(words) <= 2:
            if words[0].isupper() or words[0].lower() in {
                "core",
                "api",
                "smart",
                "global",
                "general",
                "scalable",
                "augmented",
                "google",
                "stripe",
                "shopify",
                "verizon",
                "erlangen",
                "north",
                "americas",
                "startup",
                "generative",
                "creative",
                "android",
                "group",
                "quant",
                "gtm",
                "mcp",
                "money",
                "link",
            }:
                return True
        role_hits = len(_ROLE_KEYWORD_RE.findall(cleaned))
        if role_hits >= 2 or (
            role_hits >= 1
            and any(w.lower() in {"of", "for", "at", "on", "&", "and"} for w in words)
        ):
            if len(words) >= 3 and _looks_like_person_prefix(words[:2]):
                return False
            return True
        if role_hits >= 1 and len(words) >= 3 and not _looks_like_person_prefix(words[:2]):
            return True
    return False


def _should_keep_org_with_conjunction(text: str) -> bool:
    """Return True ONLY when 'and'/'&' sits inside a single org/team name."""

    cleaned = " ".join(text.split()).strip()
    if "," in cleaned or "(" in cleaned or ")" in cleaned:
        return False
    if not re.search(r"\s+(?:and|&)\s+", cleaned, re.IGNORECASE):
        return False
    if not re.search(
        r"(?i)\b(?:team|teams|group|working\s+group|community|committee|council|division|department|collective|coalition)$",
        cleaned,
    ):
        return False
    if _looks_like_person_prefix(cleaned.split()[:2]):
        return False
    return True


def _strip_inline_role_and_split_cards(chunk: str) -> tuple[list[str], bool, bool]:
    """Strip inline role suffixes from a chunk; also splits flat Name Role Name Role cards.

    Returns (extracted_name_candidates, stripped_any_role, had_secondary_credit).
    """

    stripped_role = False
    had_secondary = False

    # 1. Dash-separated role: "Jarrod Ballou - Head of Brand Creative"
    dash_match = _DASH_ROLE_RE.search(chunk)
    if dash_match:
        left = chunk[: dash_match.start()].strip()
        right = dash_match.group(1).strip()
        if left and _is_role_or_affiliation_chunk(right):
            chunk = left
            stripped_role = True

    # 2. Inline role start after a person name (and optional multi-card continuation)
    results: list[tuple[str, bool]] = []  # (name, is_secondary)
    remaining = chunk.strip()
    while remaining:
        # Preserve pure org-like bylines (e.g. "GeForce NOW Community", "Google AI Edge Team")
        # unless a subsequent person+role card follows.
        if (
            is_org_like_name(remaining)
            and not _looks_like_person_prefix(remaining.split()[:2])
            and not _INLINE_ROLE_START_RE.search(remaining)
        ):
            results.append((remaining, False))
            break

        # Find earliest _INLINE_ROLE_START_RE match AFTER at least 2 words of a person name
        # (protects "Shopify Engineering", "GeForce NOW Community", etc.)
        found_match: re.Match[str] | None = None
        for m in _INLINE_ROLE_START_RE.finditer(remaining):
            prefix = remaining[: m.start()].strip()
            prefix_words = prefix.split()
            if len(prefix_words) >= 2 and _looks_like_person_prefix(prefix_words[:2]):
                found_match = m
                break
            # Also handle mixed org+person card in flat spaced_text like
            # "Google A2UI Team Ido Salomon MCP Apps Co-creator ..."
            if len(prefix_words) >= 4 and re.search(r"(?i)\bteam\b", prefix):
                team_m = re.search(r"(?i)^(.+?\bteam)\s+(.+)$", prefix)
                if team_m and _looks_like_person_prefix(team_m.group(2).split()[:2]):
                    results.append((team_m.group(1).strip(), False))
                    remaining = remaining[team_m.start(2) :].strip()
                    found_match = _INLINE_ROLE_START_RE.search(remaining)
                    break

        if found_match is None:
            results.append((remaining, False))
            break

        # Also strip trailing ", PhD" on a glued second card inside _strip_inline_role_and_split_cards
        name_part = _CREDENTIAL_SUFFIX_RE.sub("", remaining[: found_match.start()].strip(" ,;-–—")).strip()
        role_tail = remaining[found_match.start() :].strip()
        is_sec_card = bool(
            re.match(
                r"(?i)^(?:Tech(?:nical)?\s+Editor|Copy\s+Editor|Technical\s+Reviewer|Reviewer)\b",
                role_tail,
            )
        )
        if is_sec_card:
            had_secondary = True
        if name_part:
            results.append((name_part, is_sec_card))
        stripped_role = True

        # Check if ANOTHER person+role card follows inside role_tail (flat spaced_text case).
        next_card_start: int | None = None
        tail_tokens = list(re.finditer(r"\S+", role_tail))
        for i, tok_m in enumerate(tail_tokens):
            tok_clean = tok_m.group(0).strip(",.;:")
            if not _ROLE_TERMINATOR_RE.match(tok_clean):
                continue
            if i + 2 >= len(tail_tokens):
                continue
            after_pos = tail_tokens[i + 1].start()
            after_str = role_tail[after_pos:]
            after_words = [t.strip(",.;:") for t in after_str.split()[:3]]
            _DOMAIN_ROLE_WORDS = frozenset({
                "privacy", "safety", "security", "cloud", "data", "platform",
                "product", "engineering", "infrastructure", "research", "trust",
                "marketing", "design", "operations", "analytics", "ecosystem",
                "payments", "developer", "enterprise", "intelligence", "systems",
                "services", "solutions", "strategy", "architecture", "growth",
            })
            if (
                _looks_like_person_prefix(after_words[:2])
                and not any(w.lower() in _DOMAIN_ROLE_WORDS for w in after_words[:2])
            ):
                after_no_cred = re.sub(r"(?i),\s*Ph\.?D\.?", "", after_str)
                later_role = _INLINE_ROLE_START_RE.search(after_no_cred)
                if later_role is not None and len(after_no_cred[: later_role.start()].split()) >= 2:
                    next_card_start = after_pos
                    break
        if next_card_start is not None:
            remaining = role_tail[next_card_start:].strip()
        else:
            break

    primary = [n for n, is_sec in results if not is_sec]
    final_names = primary if primary else [n for n, _ in results]
    return final_names, stripped_role, had_secondary


def _truncate_bio_on_line(line: str, prev_names: Sequence[str]) -> tuple[str | None, bool]:
    """Detect and truncate bio text on a line.

    Returns (cleaned_line_or_None_if_dropped, had_bio_or_role).
    """

    stripped = line.strip()
    if not stripped:
        return None, False

    # 1. Line is a bio paragraph for a previously extracted author
    if prev_names:
        last_name = prev_names[-1]
        last_parts = last_name.split()
        first_token = last_parts[0] if last_parts else ""
        if first_token and (
            stripped.startswith(last_name + " ")
            or stripped.startswith(first_token + " ")
        ):
            rest = (
                stripped[len(last_name) :].strip()
                if stripped.startswith(last_name + " ")
                else stripped[len(first_token) :].strip()
            )
            if _BIO_VERB_RE.match(rest):
                return None, True

    # 2. Same-line repeated-name bio (single or multiple bios on one flat line!)
    flat_bios = list(_FLAT_REPEATED_BIO_RE.finditer(stripped))
    if flat_bios:
        bio_names = [f"{m.group('first')} {m.group('rest')}" for m in flat_bios]
        return "\n".join(bio_names), True

    # 3. Direct "Name is a/an/the ..." or "Name works on/at/for ..." bio:
    # "Eric Poirier is a Technical Lead for Shopify's HR Technology Team."
    m = _BIO_VERB_RE.search(stripped)
    if m is not None and m.start() > 0:
        prefix = stripped[: m.start()].strip(" ,;-–—")
        prefix_words = prefix.split()
        if 1 <= len(prefix_words) <= 4 and not _looks_like_article_title_or_prose(prefix):
            if (
                not _BIO_START_PRONOUN_RE.match(prefix)
                and prefix_words[0].lower() not in _PROSE_STOPWORDS
            ):
                return prefix, True

    return stripped, False


def _finalize_single_name(raw: str) -> str:
    """Clean stray punctuation/quotes/spacing from an individual candidate name."""

    name = " ".join(raw.split()).strip()
    if not name:
        return ""
    while len(name) >= 2 and (
        (name[0] in '"\'“‘«' and name[-1] in '"\'”’»')
        or (name[0] == "[" and name[-1] == "]")
    ):
        name = name[1:-1].strip()
    name = name.lstrip(" ,;:|•·/—–-*•()[]\"“”‘’")
    while name and name[-1] in " ,;:|•·/—–-*()[]\"“”‘’":
        name = name[:-1]
    if name.endswith("."):
        if not re.search(r"(?:\b[A-Za-z]|\b(?:Jr|Sr|Dr|Mr|Ms|Mrs))\.$", name):
            name = name.rstrip(".")
    name = " ".join(name.split())
    if name.count("(") != name.count(")"):
        name = name.replace("(", "").replace(")", "").strip()
        name = " ".join(name.split())
    return name


def _split_line_into_authors(
    line: str,
) -> tuple[list[str], bool, bool]:
    """Split one cleaned byline line into individual author names.

    Returns (names, had_role_suffix, had_secondary_credit).
    """

    had_role = False
    had_secondary = False
    text = line.strip()
    if not text:
        return [], False, False

    # Strip trailing overflow counts ("1+", "and 1 other", "+2") and trailing "guest"
    text_new = _OVERFLOW_BADGE_RE.sub("", text).strip()
    if text_new != text:
        text = text_new
    text_new = _TRAILING_GUEST_RE.sub("", text).strip()
    if text_new != text:
        had_role = True
        text = text_new

    if not text or _STANDALONE_JUNK_RE.match(text):
        return [], had_role, had_secondary

    # Preserve co-branded publication bylines ("AI Engineer × The Pragmatic Engineer")
    # and explicit org/team bylines ("Shopify Engineering", "Elastic DevRel team",
    # "GeForce NOW Community", "The ClickStack Team", "Google for Developers",
    # "The Databricks AI Product and Engineering Team")
    if "×" in text or _ORG_PHRASE_RE.match(text) or _should_keep_org_with_conjunction(text):
        final = _finalize_single_name(text)
        return ([final] if final else []), had_role, had_secondary
    if (
        is_org_like_name(text)
        and not _looks_like_person_prefix(text.split()[:2])
        and not re.search(r"[,;/•·|]|\s+(?:and|&)\s+", text, re.IGNORECASE)
        and not re.search(r"(?i)\bteam\s+[A-Z][a-z]+\s+[A-Z]", text)
    ):
        # Guard against pure individual job titles (e.g. "Senior Software Engineer")
        # while keeping explicit org/team bylines ("Shopify Engineering", "Elastic DevRel team",
        # "GeForce NOW Community", "GitHub Engineering", "OpenAI Rosalind team").
        if not _INLINE_ROLE_START_RE.match(text):
            final = _finalize_single_name(text)
            return ([final] if final else []), had_role, had_secondary

    # Strip leading category label when glued before a person name (e.g., Blender
    # "General Development Jacques Lucke" after date removal)
    cat_m = re.match(r"(?i)^General\s+Development\s+(?=[A-Z])", text)
    if cat_m:
        text = text[cat_m.end() :].strip()
        had_role = True

    # Strip trailing parenthetical roles/affiliations BEFORE splitting on commas/and/&/slash!
    had_paren_role_marker = "\x01"

    def _replace_trailing_paren(match: re.Match[str]) -> str:
        nonlocal had_role
        had_role = True
        return f" {had_paren_role_marker}"

    text = _TRAILING_PAREN_RE.sub(_replace_trailing_paren, text)

    # Strip academic credential suffixes like ", PhD" before comma splitting
    if _CREDENTIAL_SUFFIX_RE.search(text):
        text = _CREDENTIAL_SUFFIX_RE.sub("", text)
        had_role = True

    # Strip dash-separated role if the whole line is "Name - Role"
    dash_m = _DASH_ROLE_RE.search(text)
    if dash_m and not re.search(r"[,;/•·|]", text[: dash_m.start()]):
        if _is_role_or_affiliation_chunk(dash_m.group(1)):
            text = text[: dash_m.start()].strip()
            had_role = True

    # Check if an UN-COMMA'D inline role starts directly after a person's name
    # (e.g., "Bart Heideman Head of Product, Payouts, FX & Marketplaces",
    # "Kai Strubel Product Manager, Smart Disputes",
    # "David Mclaughlin Director, Google Developer Ecosystem",
    # "Andrew Beckmann GTM Lead, Hospitality and Travel",
    # "Amir Hardon Senior Staff Software Engineer Philipp Schmid Developer Relations Engineer").
    # Handling this BEFORE comma/and splitting prevents role-scoped team names
    # after a comma (like ", Smart Disputes" or ", Payouts, FX & Marketplaces")
    # from being mistaken for separate authors!
    inline_m = _INLINE_ROLE_START_RE.search(text)
    if inline_m is not None:
        before_inline = text[: inline_m.start()].strip()
        if (
            before_inline
            and "," not in before_inline
            and not re.search(r"[;/•·|]|\s+(?:and|&)\s+", before_inline, re.IGNORECASE)
            and (
                (len(before_inline.split()) >= 2 and _looks_like_person_prefix(before_inline.split()[:2]))
                or bool(re.search(r"(?i)\bteam\s+[A-Z][a-z]+\s+[A-Z]", before_inline))
            )
        ):
            sub_names, sub_had_role, sub_had_sec = _strip_inline_role_and_split_cards(text)
            if sub_had_sec:
                had_secondary = True
            if sub_had_role:
                had_role = True
                cleaned_subs = []
                for sub in sub_names:
                    sub = _CREDENTIAL_SUFFIX_RE.sub("", sub).strip()
                    final = _finalize_single_name(sub)
                    if (
                        final
                        and not _STANDALONE_JUNK_RE.match(final)
                        and not _looks_like_article_title_or_prose(final)
                    ):
                        cleaned_subs.append(final)
                return cleaned_subs, had_role, had_secondary

    # Split on hard multi-author separators first: ;, •, ·, |, /
    hard_parts = re.split(
        r"\s*(?:;|•|·|\||(?<=\S)\s+/\s+(?=\S)|\s*/\s+(?=[A-Z]))\s*", text
    )

    raw_chunks: list[tuple[str, bool]] = []  # (chunk_text, preceded_by_comma)
    for part in hard_parts:
        part = part.strip()
        if not part:
            continue
        if _should_keep_org_with_conjunction(part):
            raw_chunks.append((part, False))
            continue
        if _is_role_or_affiliation_chunk(part):
            had_role = True
            continue
        conj_parts = re.split(r"(?:,\s*|\s+)(?:and|&)\s+", part, flags=re.IGNORECASE)
        for cp in conj_parts:
            cp = cp.strip()
            if not cp:
                continue
            comma_pieces = [c.strip() for c in cp.split(",") if c.strip()]
            for ci, piece in enumerate(comma_pieces):
                raw_chunks.append((piece, ci > 0))

    # Detect alternating [Multi-word Person, Single-word Company, ...] pattern
    # e.g. "Conner Swenberg, Coinbase, Amie Corso, Coinbase, and Simon Lacoursière, Shopify"
    clean_for_alt = [c.replace(had_paren_role_marker, "").strip() for c, _ in raw_chunks]
    if len(clean_for_alt) >= 4 and len(clean_for_alt) % 2 == 0:
        evens = clean_for_alt[0::2]
        odds = clean_for_alt[1::2]
        if (
            all(len(e.split()) >= 2 and not _is_role_or_affiliation_chunk(e) for e in evens)
            and all(len(o.split()) == 1 and o[0:1].isupper() for o in odds)
            and (
                len(set(o.casefold() for o in odds)) < len(odds)
                or any(is_org_like_name(o) for o in odds)
            )
        ):
            raw_chunks = [raw_chunks[i] for i in range(0, len(raw_chunks), 2)]
            had_role = True

    # Filter role/company chunks and strip inline role suffixes
    names: list[str] = []
    prev_was_role_or_paren = False
    for raw_piece, after_comma in raw_chunks:
        piece_had_paren = had_paren_role_marker in raw_piece
        piece = raw_piece.replace(had_paren_role_marker, "").strip()
        if not piece or _STANDALONE_JUNK_RE.match(piece):
            continue

        if _SECONDARY_ROLE_LINE_RE.match(piece):
            had_secondary = True
            if names:
                names.pop()
            prev_was_role_or_paren = True
            continue

        if _CREDENTIAL_SUFFIX_RE.search(piece):
            piece = _CREDENTIAL_SUFFIX_RE.sub("", piece).strip()
            had_role = True

        # Single-word company or org affiliation immediately following a role chunk
        if after_comma and prev_was_role_or_paren:
            if (
                len(piece.split()) == 1
                or is_org_like_name(piece)
                or _is_role_or_affiliation_chunk(piece)
            ):
                had_role = True
                prev_was_role_or_paren = True
                continue

        if _is_role_or_affiliation_chunk(piece):
            # Keep explicit team/working-group bylines (e.g. "Agentic Foundation Modeling Team")
            if (
                re.search(r"(?i)\b(?:team|working\s+group)\b$", piece)
                and not _INLINE_ROLE_START_RE.match(piece)
                and (not after_comma or len(piece.split()) >= 3)
            ):
                final = _finalize_single_name(piece)
                if final:
                    names.append(final)
                    prev_was_role_or_paren = piece_had_paren
                    continue
            if (
                re.search(r"(?i)\b(?:community|writers|blog|developers|engineering)\b$", piece)
                and not after_comma
                and not _INLINE_ROLE_START_RE.match(piece)
            ):
                final = _finalize_single_name(piece)
                if final:
                    names.append(final)
                    prev_was_role_or_paren = piece_had_paren
                    continue
            had_role = True
            prev_was_role_or_paren = True
            continue

        sub_names, sub_had_role, sub_had_sec = _strip_inline_role_and_split_cards(piece)
        if sub_had_role:
            had_role = True
        if sub_had_sec:
            had_secondary = True
        for sub in sub_names:
            final = _finalize_single_name(sub)
            if (
                final
                and not _STANDALONE_JUNK_RE.match(final)
                and not _looks_like_article_title_or_prose(final)
            ):
                names.append(final)
        prev_was_role_or_paren = piece_had_paren or sub_had_role

    return names, had_role, had_secondary


def _strip_leading_prefixes(text: str) -> tuple[str, bool]:
    """Repeatedly strip leading byline prefixes; returns (remaining, stripped_any)."""

    had_prefix = False
    value = text.strip()
    changed = True
    while changed:
        changed = False
        for pref_re in _LEADING_BY_PREFIX_RES:
            m = pref_re.match(value)
            if m is not None:
                value = value[m.end() :].lstrip()
                had_prefix = True
                changed = True
                break
    return value, had_prefix


# ---------------------------------------------------------------------------
# Public API
# ---------------------------------------------------------------------------

def clean_author_span(
    raw_text: str,
    segments: Sequence[str] | None = None,
) -> CleanedAuthorSpan:
    """Clean a raw author byline span (and optional DOM child segments).

    Returns a CleanedAuthorSpan containing individual normalized author names
    plus boolean flags describing what contamination/structure was observed.
    """

    had_by_prefix = False
    had_role_suffix = False
    had_embedded_date = False
    had_reading_time = False
    had_handle = False
    had_secondary_credit = False

    if segments:
        text = _assemble_segments(segments)
    else:
        text = _clean_unicode_and_artifacts(raw_text or "")

    if not text.strip():
        return CleanedAuthorSpan(names=[])

    # 1. Strip handles, URLs, social parentheticals FIRST (so CamelCase usernames
    # like "[ @ NickVanWig ]" are never split across lines by missing-space splitting!)
    if _BRACKET_HANDLE_RE.search(text):
        text = _BRACKET_HANDLE_RE.sub(" ", text)
        had_handle = True
    if _BSKY_HANDLE_RE.search(text):
        text = _BSKY_HANDLE_RE.sub(" ", text)
        had_handle = True
    if _AT_HANDLE_RE.search(text):
        text = _AT_HANDLE_RE.sub(" ", text)
        had_handle = True
    text = _SOCIAL_PAREN_RE.sub(" ", text)

    # 2. Strip leaked HTML-comment prose before "  By <Name>" (Artsy) BEFORE collapsing spaces
    artsy_by = re.search(r"\s{2,}(By\s+[A-Z])", text)
    if artsy_by and _looks_like_article_title_or_prose(text[: artsy_by.start()]):
        text = text[artsy_by.start() :].strip()

    # 3. Insert missing spaces (prefixes, roles, glued names, reading times, separators)
    text = _strip_missing_space_glues(text)

    # 4. French "le DD/MM/YYYY par ..." & WordPress "This entry was posted in ... by Name"
    wp_posted = re.search(
        r"(?i)this\s+entry\s+was\s+posted\s+(?:in|on)\b.*?\bby\s+([^\W\d_].+)$",
        text,
        flags=re.DOTALL,
    )
    if wp_posted:
        tail = wp_posted.group(1)
        # Strip trailing WordPress boilerplate like ". Bookmark the permalink."
        tail = re.split(r"(?i)\.\s+(?:Bookmark|You\s+can|Leave|Tags?)\b", tail, maxsplit=1)[0]
        text = tail.strip(" .")
        had_by_prefix = True
    if _FRENCH_DATE_BY_RE.search(text):
        text = _FRENCH_DATE_BY_RE.sub("", text)
        had_embedded_date = True
        had_by_prefix = True

    # 5. Screen-reader / heading labels ("About the authors", "About <Name>", "Author Name", leading "Name ")
    text = _ABOUT_HEADING_INLINE_RE.sub("\n", text)
    # Strip bio-section heading prefix "About First Last" (e.g. "About Neha Hudait")
    text = re.sub(
        r"(?m)^\s*About\s+(?!(?:the|our|this|us|me)\b)([A-Z][\w'’.-]+\s+[A-Z][\w'’.-]+)",
        r"\1",
        text,
    )
    if _AUTHOR_NAME_SR_RE.search(text):
        text = _AUTHOR_NAME_SR_RE.sub("\n", text)
    text = _LEADING_NAME_SR_RE.sub("\n", text)

    # 6. Reading times ("17 min read", "| 15 minutes", "• 9 min read")
    if _READING_TIME_EXPLICIT_RE.search(text):
        text = _READING_TIME_EXPLICIT_RE.sub(" ", text)
        had_reading_time = True
    if _READING_TIME_RE.search(text):
        text = _READING_TIME_RE.sub(" ", text)
        had_reading_time = True

    # 7. Embedded dates (press datelines, AWS "on DATE in tags...", general dates)
    if _PRESS_DATELINE_RE.search(text):
        text = _PRESS_DATELINE_RE.sub("\n", text)
        had_embedded_date = True
    if _ON_DATE_IN_TAIL_RE.search(text):
        text = _ON_DATE_IN_TAIL_RE.sub("", text)
        had_embedded_date = True
    if _LABELED_MONTH_YEAR_RE.search(text):
        text = _LABELED_MONTH_YEAR_RE.sub("\n", text)
        had_embedded_date = True
    while _EMBEDDED_DATE_RE.search(text):
        text = _EMBEDDED_DATE_RE.sub("\n", text)
        had_embedded_date = True
    if _DATELINE_CITY_REGION_RE.search(text):
        text = _DATELINE_CITY_REGION_RE.sub("\n", text)

    # 8. Strip leading byline prefixes BEFORE secondary-credit stripping!
    # (Prevents "This blog was co-authored by: ..." from triggering mid-string "co-authored by".)
    text, pref_hit = _strip_leading_prefixes(text)
    if pref_hit:
        had_by_prefix = True

    # Team-colon intro right after a by-prefix ("Anthropic's Applied AI team: Prithvi ...")
    team_colon = _TEAM_COLON_INTRO_RE.match(text)
    if team_colon and text[team_colon.end() :].strip():
        text = text[team_colon.end() :].strip()

    # 9. Secondary credit clauses (only strip when primary author text precedes them)
    for sec_re in _SECONDARY_CREDIT_CLAUSE_RES:
        m = sec_re.search(text)
        if m is not None and text[: m.start()].strip():
            text = text[: m.start()].strip()
            had_secondary_credit = True

    # 10. Trailing prose sentences, relative clauses, and appositive bio clauses
    if _TRAILING_PROSE_SENTENCE_RE.search(text):
        text = _TRAILING_PROSE_SENTENCE_RE.sub("", text)
        had_role_suffix = True
    if _TRAILING_RELATIVE_CLAUSE_RE.search(text):
        text = _TRAILING_RELATIVE_CLAUSE_RE.sub("", text)
        had_role_suffix = True
    if _TRAILING_APPOSITIVE_ROLE_RE.search(text):
        text = _TRAILING_APPOSITIVE_ROLE_RE.sub("", text)
        had_role_suffix = True

    # 11. Split into lines and detect repeated org/affiliation badges (e.g. HuggingFace "LiquidAI").
    # Use exact case-sensitive matching AND require non-adjacent repetitions (gap >= 2)
    # so a display name + its own lowercase handle ("Lysandre" / "lysandre") is NEVER
    # confused for a repeated org badge!
    raw_lines = [re.sub(r"[ \t]+", " ", ln).strip() for ln in text.splitlines()]
    raw_lines = [ln for ln in raw_lines if ln]

    line_positions: dict[str, list[int]] = {}
    for idx, ln in enumerate(raw_lines):
        line_positions.setdefault(ln, []).append(idx)
    repeated_badges = {
        ln
        for ln, positions in line_positions.items()
        if len(positions) >= 2
        and len(ln.split()) <= 2
        and len(raw_lines) >= 4
        and any(positions[j + 1] - positions[j] >= 2 for j in range(len(positions) - 1))
    }

    # 12. Process lines sequentially with look-ahead and look-behind
    extracted: list[tuple[str, bool]] = []  # (name, is_secondary)
    prev_was_role = False

    i = 0
    while i < len(raw_lines):
        ln = raw_lines[i]
        nxt = raw_lines[i + 1] if i + 1 < len(raw_lines) else ""

        # Strip per-line leading byline prefix (if a multi-line span repeats "by ...")
        ln, ln_pref = _strip_leading_prefixes(ln)
        if ln_pref:
            had_by_prefix = True

        if not ln or _STANDALONE_JUNK_RE.match(ln):
            i += 1
            continue

        # Standalone avatar initials line matching next line's name ("LA" before "Laura Abbott")
        if nxt and _initials_match(ln, nxt):
            i += 1
            continue

        # Avatar placeholder line ("xx" before "tugot17")
        if nxt and ln.casefold() in _AVATAR_PLACEHOLDER_TOKENS:
            i += 1
            continue

        # Inline avatar initials at start of line ("LA Laura Abbott", "TC by Ted Chaiwachirasak", "xx tugot17")
        first_tok_m = re.match(r"^(\S+)\s+(.+)$", ln)
        if first_tok_m:
            ftok, frest = first_tok_m.group(1), first_tok_m.group(2)
            if _initials_match(ftok, frest) or ftok.casefold() in _AVATAR_PLACEHOLDER_TOKENS:
                ln = frest.strip()
                m = re.match(r"(?i)^by\s+", ln)
                if m:
                    ln = ln[m.end() :].strip()
                    had_by_prefix = True

        # Repeated org/affiliation badge line (e.g. "LiquidAI" or "nvidia" repeated across HF cards)
        if ln in repeated_badges and (extracted or nxt):
            had_role_suffix = True
            prev_was_role = True
            i += 1
            continue

        # Secondary-credit role line (e.g., "Tech Editor" right after "Travis Turner")
        if _SECONDARY_ROLE_LINE_RE.match(ln):
            had_secondary_credit = True
            if extracted:
                prev_name, _ = extracted[-1]
                extracted[-1] = (prev_name, True)
            prev_was_role = True
            i += 1
            continue

        # Un-prefixed username/handle line immediately following a display name (HuggingFace)
        if extracted and _looks_like_handle_for_name(ln, extracted[-1][0]):
            had_handle = True
            prev_was_role = True
            i += 1
            continue

        # Single-word company affiliation line immediately following a role/handle line
        # (e.g. Google "José María Casanova" / "Graphics Software Engineer" / "Igalia")
        if prev_was_role and " " not in ln and (
            is_org_like_name(ln)
            or re.match(r"^[a-z][a-z0-9-]+$", ln)
            or (nxt and len(nxt.split()) >= 2)
            or (not nxt and extracted and len(extracted[-1][0].split()) >= 2)
        ):
            had_role_suffix = True
            prev_was_role = True
            i += 1
            continue

        # Bio truncation / dropping (note: flat multi-bio lines return "\n"-separated names!)
        prev_names = [n for n, _ in extracted]
        ln_after_bio, bio_hit = _truncate_bio_on_line(ln, prev_names)
        if bio_hit:
            had_role_suffix = True
        if ln_after_bio is None:
            prev_was_role = True
            i += 1
            continue
        if "\n" in ln_after_bio:
            for bio_name in ln_after_bio.splitlines():
                final = _finalize_single_name(bio_name)
                if final:
                    extracted.append((final, False))
            prev_was_role = False
            i += 1
            continue
        ln = ln_after_bio

        # Drop leaked article titles or prose sentences
        if _looks_like_article_title_or_prose(ln):
            had_role_suffix = True
            prev_was_role = True
            i += 1
            continue

        # Pure role / department / affiliation line (unless explicit org byline!)
        if _is_role_or_affiliation_chunk(ln):
            # Also allow flat mixed "Google A2UI Team Ido Salomon MCP Apps Co-creator..."
            has_glued_person_card = bool(
                re.search(r"(?i)\bteam\s+[A-Z][a-z]+\s+[A-Z]", ln)
                or re.match(r"(?i)^General\s+Development\s+[A-Z]", ln)
            )
            is_explicit_org_byline = (
                (len(raw_lines) == 1 and is_org_like_name(ln))
                or (
                    not _INLINE_ROLE_START_RE.match(ln)
                    and bool(
                        re.search(
                            r"(?i)\b(?:team|working\s+group|community|writers|dev\s+blog|for\s+developers)\b$",
                            ln,
                        )
                    )
                )
            )
            if not is_explicit_org_byline and not has_glued_person_card:
                had_role_suffix = True
                prev_was_role = True
                i += 1
                continue

        # Split surviving line into author names
        line_names, line_had_role, line_had_sec = _split_line_into_authors(ln)
        if line_had_role:
            had_role_suffix = True
        if line_had_sec:
            had_secondary_credit = True
        if line_names:
            for nm in line_names:
                extracted.append((nm, False))
            prev_was_role = False
        else:
            prev_was_role = True
        i += 1

    # Drop secondary-credit entries (e.g., Tech Editor) if at least one primary author exists
    primary_names = [nm for nm, is_sec in extracted if not is_sec]
    final_raw = primary_names if primary_names else [nm for nm, _ in extracted]

    # Deduplicate while preserving order
    deduped: list[str] = []
    seen_keys: set[str] = set()
    for name in final_raw:
        key = normalize_author_key(name)
        if not key or key in seen_keys:
            continue
        seen_keys.add(key)
        deduped.append(name)

    is_org = bool(deduped) and all(is_org_like_name(nm) for nm in deduped)

    return CleanedAuthorSpan(
        names=deduped,
        had_by_prefix=had_by_prefix,
        had_role_suffix=had_role_suffix,
        had_embedded_date=had_embedded_date,
        had_reading_time=had_reading_time,
        had_handle=had_handle,
        had_secondary_credit=had_secondary_credit,
        is_org_like=is_org,
    )


def parse_author_names(
    text: str,
    segments: Sequence[str] | None = None,
) -> list[str]:
    """Parse and normalize raw author byline text (and optional DOM segments) into names."""

    return clean_author_span(text, segments=segments).names
