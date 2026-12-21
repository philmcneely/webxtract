"""Comprehensive, zero-dependency date mention extraction and parsing.

Supports 30+ real-world publication date formats across English, French, German,
and Spanish, dot-separated dates (``2026.9.14``), multi-line ordinal dates
(``August\\n21st,\\n2023``), numeric slash dates, 13-digit/10-digit Unix epochs
(for ``datetime`` attributes), and ``data-year``/``data-month``/``data-day``
element attributes.
"""

from __future__ import annotations

import datetime as dt
import re
from dataclasses import dataclass

from eng_universe.extraction.v2.html_tree import Node

MIN_YEAR = 1990
MAX_YEAR = 2035

# Epoch bounds corresponding to 1990-01-01T00:00:00Z .. 2035-12-31T23:59:59Z.
_MIN_EPOCH_S = 631_152_000
_MAX_EPOCH_S = 2_082_758_399
_MIN_EPOCH_MS = _MIN_EPOCH_S * 1000
_MAX_EPOCH_MS = _MAX_EPOCH_S * 1000 + 999

# Month name lookup (English, French, German, Spanish; casefolded, trailing dots stripped).
MONTH_MAP: dict[str, int] = {
    # English
    "january": 1,
    "jan": 1,
    "february": 2,
    "feb": 2,
    "march": 3,
    "mar": 3,
    "april": 4,
    "apr": 4,
    "may": 5,
    "june": 6,
    "jun": 6,
    "july": 7,
    "jul": 7,
    "august": 8,
    "aug": 8,
    "september": 9,
    "sept": 9,
    "sep": 9,
    "october": 10,
    "oct": 10,
    "november": 11,
    "nov": 11,
    "december": 12,
    "dec": 12,
    # French
    "janvier": 1,
    "janv": 1,
    "février": 2,
    "fevrier": 2,
    "févr": 2,
    "fevr": 2,
    "fév": 2,
    "fev": 2,
    "mars": 3,
    "avril": 4,
    "avr": 4,
    "mai": 5,
    "juin": 6,
    "juillet": 7,
    "juil": 7,
    "août": 8,
    "aout": 8,
    "septembre": 9,
    "octobre": 10,
    "novembre": 11,
    "décembre": 12,
    "decembre": 12,
    "déc": 12,
    # German
    "januar": 1,
    "jänner": 1,
    "februar": 2,
    "märz": 3,
    "maerz": 3,
    "mrz": 3,
    "juni": 6,
    "juli": 7,
    "oktober": 10,
    "okt": 10,
    "dezember": 12,
    "dez": 12,
    # Spanish (deliberately excludes bare "ago" to avoid English "3 days ago")
    "enero": 1,
    "ene": 1,
    "febrero": 2,
    "marzo": 3,
    "abril": 4,
    "mayo": 5,
    "junio": 6,
    "julio": 7,
    "agosto": 8,
    "septiembre": 9,
    "setiembre": 9,
    "octubre": 10,
    "noviembre": 11,
    "diciembre": 12,
    "dic": 12,
}

# Build sorted longest-first regex alternation of month names (with optional trailing dot).
_MONTH_ALT = "|".join(
    re.escape(m) for m in sorted(MONTH_MAP.keys(), key=len, reverse=True)
)
_WEEKDAY_OPT = (
    r"(?:(?:mon(?:day)?|tue(?:s(?:day)?)?|wed(?:nesday)?|thu(?:r(?:s(?:day)?)?)?|"
    r"fri(?:day)?|sat(?:urday)?|sun(?:day)?|"
    r"lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche|"
    r"montag|dienstag|mittwoch|donnerstag|freitag|samstag|sonntag|"
    r"lunes|martes|mi[eé]rcoles|jueves|viernes|s[aá]bado|domingo)\.?\s*,?\s+)?"
)

# 1. ISO datetime: YYYY-MM-DD[T ]HH:MM(:SS(.fff)?)?(Z|+-HH:?MM)?
#    Preserves source calendar YYYY-MM-DD without timezone shifting!
_ISO_DATETIME_RE = re.compile(
    r"(?<![\w./-])"
    r"(?P<y>(?:199\d|20[0-3]\d))-(?P<m>\d{1,2})-(?P<d>\d{1,2})"
    r"(?:[T\s]+(?:\d{1,2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:\s*(?:Z|[+-]\d{2}:?\d{2}|GMT|UTC))?))"
    r"(?![\w/-])",
    re.IGNORECASE,
)

# 2. ISO date: YYYY-MM-DD or YYYY/MM/DD (avoiding URL paths like /2026/09/24/post)
_ISO_DATE_RE = re.compile(
    r"(?<![\w./:-])"
    r"(?P<y>(?:199\d|20[0-3]\d))(?P<sep>[-/])(?P<m>\d{1,2})(?P=sep)(?P<d>\d{1,2})"
    r"(?!\.\d)(?![\w/-])",
)

# 3. Dot-separated YYYY.M.D (e.g., Stripe "2026.9.14") — guarded against 4-part versions/IPs.
_DOT_YMD_RE = re.compile(
    r"(?<![\w./:-])"
    r"(?P<y>(?:199\d|20[0-3]\d))\.(?P<m>\d{1,2})\.(?P<d>\d{1,2})"
    r"(?!\.\d)(?![\w])",
)

# 4. Dot-separated DD.MM.YYYY (European/German/Russian dot dates).
_DOT_DMY_RE = re.compile(
    r"(?<![\w./:-])"
    r"(?P<d>\d{1,2})\.(?P<m>\d{1,2})\.(?P<y>(?:199\d|20[0-3]\d))"
    r"(?!\.\d)(?![\w])",
)

# 5. French "le DD/MM/YYYY" (or "le DD/MM/YY" / "le DD.MM.YYYY") — unambiguously DMY.
_FRENCH_LE_DMY_RE = re.compile(
    r"\ble\s+"
    r"(?P<d>\d{1,2})(?P<sep>[/. -])(?P<m>\d{1,2})(?P=sep)(?P<y>(?:199\d|20[0-3]\d|\d{2}))"
    r"(?!\.\d)(?![\w/-])",
    re.IGNORECASE,
)

# 6. Month-first textual: "September 16, 2026", "SEPT. 17, 2026", "Sep 2, 2026",
#    "September 10th, 2026", multi-line "August \n 21st, \n 2023".
_MONTH_FIRST_RE = re.compile(
    r"(?<![\w])"
    + _WEEKDAY_OPT
    + r"(?P<mon>"
    + _MONTH_ALT
    + r")\.?\s+"
    + r"(?P<d>\d{1,2})(?:st|nd|rd|th|er)?\.?\s*(?:,\s*|\s+)"
    + r"(?P<y>(?:199\d|20[0-3]\d))"
    + r"(?!\d)",
    re.IGNORECASE | re.UNICODE,
)

# 7. Day-first textual: "28 Jul 2026", "14th Aug 2026", "Monday, 23 September 2024",
#    "22 SEP 2026", "22. September 2026", "22 de septiembre de 2026", "1er janvier 2026".
_DAY_FIRST_RE = re.compile(
    r"(?<![\w./-])"
    + _WEEKDAY_OPT
    + r"(?P<d>\d{1,2})(?:st|nd|rd|th|er)?\.?\s+(?:de\s+)?"
    + r"(?P<mon>"
    + _MONTH_ALT
    + r")\.?\s*(?:(?:de\s+|,\s*)|\s+)"
    + r"(?P<y>(?:199\d|20[0-3]\d))"
    + r"(?!\d)",
    re.IGNORECASE | re.UNICODE,
)

# 8. Year-first textual: "2023 Jun 23", "2023, June 23", "2023 Sep. 5th".
_YEAR_FIRST_TEXT_RE = re.compile(
    r"(?<![\w./-])"
    r"(?P<y>(?:199\d|20[0-3]\d))(?:\s*,\s*|\s+)"
    r"(?P<mon>"
    + _MONTH_ALT
    + r")\.?\s+"
    r"(?P<d>\d{1,2})(?:st|nd|rd|th|er)?"
    r"(?!\d)",
    re.IGNORECASE | re.UNICODE,
)

# 9. CJK year-month-day: "2026年9月24日"
_CJK_YMD_RE = re.compile(
    r"(?P<y>(?:199\d|20[0-3]\d))\s*年\s*(?P<m>\d{1,2})\s*月\s*(?P<d>\d{1,2})\s*日"
)

# 10. Numeric slash: M/D/YYYY, M/D/YY, or unambiguous DD/MM/YYYY (when first > 12).
_NUMERIC_SLASH_RE = re.compile(
    r"(?<![\w./:$%-])"
    r"(?P<a>\d{1,2})/(?P<b>\d{1,2})/(?P<y>(?:199\d|20[0-3]\d|\d{2}))"
    r"(?!\.\d)(?![\w/%$-])",
)

# Epoch integer patterns (only used in parse_date_string / attribute parsing, NOT prose).
_EPOCH_13_RE = re.compile(r"^\d{13}$")
_EPOCH_10_RE = re.compile(r"^\d{10}$")

# Context cue regexes.
_PUBLISHED_CUE_RE = re.compile(
    r"\b(?:published(?:\s+on|\s+at)?|posted(?:\s+on|\s+at)?|written(?:\s+on)?|"
    r"created(?:\s+on)?|date\s*:|publi[ée](?:\s+le)?|post[ée](?:\s+le)?|"
    r"ver[öo]ffentlicht(?:\s+am)?|publicado(?:\s+el)?)\b",
    re.IGNORECASE,
)
_FRENCH_LE_BEFORE_RE = re.compile(r"\ble\s+$", re.IGNORECASE)
_UPDATED_CUE_RE = re.compile(
    r"\b(?:(?:last\s+)?updated(?:\s+on|\s+at)?|(?:last\s+)?modified(?:\s+on|\s+at)?|"
    r"(?:last\s+)?edited(?:\s+on|\s+at)?|revised(?:\s+on)?|"
    r"mis[e]?\s+[àa]\s+jour(?:\s+le)?|aktualisiert(?:\s+am)?|actualizado(?:\s+el)?)\b",
    re.IGNORECASE,
)
_READING_TIME_RE = re.compile(
    r"\b(?:\d+\s*(?:min(?:ute)?s?)\s*(?:read|to\s+read|reading)|"
    r"(?:est\.?\s+)?reading\s+time|time\s+to\s+read|temps\s+de\s+lecture)\b",
    re.IGNORECASE,
)
# Press dateline immediately preceding a date, e.g.:
# "SAN FRANCISCO, CA — September 16, 2026"
# "MENLO PARK, Calif., Sept. 17, 2026"
# "NEW YORK (Reuters) — 22 Sep 2026"
# "BOSTON, Mass. (BUSINESS WIRE) -- September 16, 2026"
_PRESS_DATELINE_BEFORE_RE = re.compile(
    r"(?:^|[\n\r])\s*"
    r"(?P<city>[A-Z][A-Z\s.\-]{2,30})"
    r"(?:,\s*(?:[A-Z]{2}|[A-Z][a-z]{1,6}\.))?"
    r"(?:\s*\([A-Za-z\s.&-]{2,30}\))?"
    r"\s*(?:—|–|--|-|,)\s*$"
)
_NON_CITY_CAPS: frozenset[str] = frozenset(
    {
        "ARTICLE",
        "BLOG",
        "DATE",
        "EDITED",
        "MODIFIED",
        "NEWS",
        "POSTED",
        "PUBLISHED",
        "RELEASE",
        "UPDATED",
        "WRITTEN",
    }
)
_FRENCH_EU_CONTEXT_RE = re.compile(
    r"\b(?:le|du|publi[ée]|post[ée]|par|mis\s+[àa]\s+jour|am|vom|el)\b",
    re.IGNORECASE,
)


@dataclass(frozen=True, slots=True)
class ParsedDate:
    """A validated calendar date mention extracted from text or an HTML attribute."""

    iso: str
    raw_match: str
    format_kind: str
    has_published_cue: bool = False
    has_updated_cue: bool = False
    has_reading_time: bool = False
    is_press_dateline: bool = False
    is_ambiguous: bool = False
    start: int = 0
    end: int = 0

    @property
    def is_ambiguous_numeric(self) -> bool:
        """Alias for ``is_ambiguous``."""
        return self.is_ambiguous


def _validate_ymd(year: int, month: int, day: int) -> str | None:
    """Return canonical ``YYYY-MM-DD`` if valid calendar date within 1990..2035, else None."""
    if not (MIN_YEAR <= year <= MAX_YEAR):
        return None
    if not (1 <= month <= 12 and 1 <= day <= 31):
        return None
    try:
        return dt.date(year, month, day).isoformat()
    except ValueError:
        return None


def _expand_year(raw_y: str) -> int | None:
    y = int(raw_y)
    if len(raw_y) == 4:
        return y if MIN_YEAR <= y <= MAX_YEAR else None
    if len(raw_y) == 2:
        if 0 <= y <= 35:
            return 2000 + y
        if 90 <= y <= 99:
            return 1900 + y
    return None


def _parse_epoch_value(raw: str) -> ParsedDate | None:
    stripped = raw.strip()
    if _EPOCH_13_RE.match(stripped):
        ms = int(stripped)
        if _MIN_EPOCH_MS <= ms <= _MAX_EPOCH_MS:
            iso = dt.datetime.fromtimestamp(ms / 1000.0, tz=dt.timezone.utc).date().isoformat()
            return ParsedDate(
                iso=iso,
                raw_match=stripped,
                format_kind="epoch_ms",
                start=0,
                end=len(stripped),
            )
        return None
    if _EPOCH_10_RE.match(stripped):
        sec = int(stripped)
        if _MIN_EPOCH_S <= sec <= _MAX_EPOCH_S:
            iso = dt.datetime.fromtimestamp(sec, tz=dt.timezone.utc).date().isoformat()
            return ParsedDate(
                iso=iso,
                raw_match=stripped,
                format_kind="epoch_s",
                start=0,
                end=len(stripped),
            )
        return None
    return None


def _context_flags(
    text: str, start: int, end: int, *, default_published: bool = False
) -> tuple[bool, bool, bool, bool]:
    before = text[max(0, start - 50) : start]
    after = text[end : min(len(text), end + 50)]
    window = before + " " + after

    has_updated = bool(_UPDATED_CUE_RE.search(before)) or (
        # Allow short trailing cue only if no published cue precedes it.
        not _PUBLISHED_CUE_RE.search(before) and bool(_UPDATED_CUE_RE.search(after[:25]))
    )
    has_published = default_published or bool(_PUBLISHED_CUE_RE.search(before))
    if not has_published and not has_updated:
        if _FRENCH_LE_BEFORE_RE.search(before):
            has_published = True
        else:
            # Check short immediate suffix on the same line if needed.
            has_published = bool(_PUBLISHED_CUE_RE.search(after[:20]))
    has_reading_time = bool(_READING_TIME_RE.search(window))

    # Press dateline requires ALL-CAPS city prefix immediately before the match.
    line_before = text[max(0, start - 80) : start]
    m_press = _PRESS_DATELINE_BEFORE_RE.search(line_before)
    is_press = False
    if m_press is not None:
        city_token = m_press.group("city").strip()
        if city_token not in _NON_CITY_CAPS:
            is_press = True

    return has_published, has_updated, has_reading_time, is_press


def extract_date_mentions_from_text(text: str) -> list[ParsedDate]:
    """Extract all valid, non-overlapping date mentions from ``text`` in document order."""
    if not text:
        return []

    # Candidate tuple: (priority, start, end, iso, raw_match, format_kind, is_ambiguous, default_pub)
    # Lower priority number wins when spans overlap.
    candidates: list[tuple[int, int, int, str, str, str, bool, bool]] = []

    # 1. ISO datetime (highest priority so it absorbs its YYYY-MM-DD prefix).
    for m in _ISO_DATETIME_RE.finditer(text):
        iso = _validate_ymd(int(m.group("y")), int(m.group("m")), int(m.group("d")))
        if iso:
            candidates.append(
                (1, m.start(), m.end(), iso, m.group(0), "iso_datetime", False, False)
            )

    # 2. ISO date (YYYY-MM-DD / YYYY/MM/DD).
    for m in _ISO_DATE_RE.finditer(text):
        iso = _validate_ymd(int(m.group("y")), int(m.group("m")), int(m.group("d")))
        if iso:
            candidates.append(
                (2, m.start(), m.end(), iso, m.group(0), "iso_date", False, False)
            )

    # 3. French "le DD/MM/YYYY" (must beat bare numeric_slash!).
    for m in _FRENCH_LE_DMY_RE.finditer(text):
        year = _expand_year(m.group("y"))
        if year is None:
            continue
        iso = _validate_ymd(year, int(m.group("m")), int(m.group("d")))
        if iso:
            candidates.append(
                (2, m.start(), m.end(), iso, m.group(0), "french_le_dmy", False, True)
            )

    # 4. Month-first textual ("September 16, 2026", "SEPT. 17, 2026", multi-line, etc.).
    for m in _MONTH_FIRST_RE.finditer(text):
        mon = MONTH_MAP.get(m.group("mon").casefold())
        if mon is None:
            continue
        iso = _validate_ymd(int(m.group("y")), mon, int(m.group("d")))
        if iso:
            candidates.append(
                (3, m.start(), m.end(), iso, m.group(0), "month_first", False, False)
            )

    # 5. Day-first textual ("28 Jul 2026", "Monday, 23 September 2024", "22 SEP 2026", etc.).
    for m in _DAY_FIRST_RE.finditer(text):
        mon = MONTH_MAP.get(m.group("mon").casefold())
        if mon is None:
            continue
        iso = _validate_ymd(int(m.group("y")), mon, int(m.group("d")))
        if iso:
            candidates.append(
                (3, m.start(), m.end(), iso, m.group(0), "day_first", False, False)
            )

    # 6. Year-first textual ("2023 Jun 23").
    for m in _YEAR_FIRST_TEXT_RE.finditer(text):
        mon = MONTH_MAP.get(m.group("mon").casefold())
        if mon is None:
            continue
        iso = _validate_ymd(int(m.group("y")), mon, int(m.group("d")))
        if iso:
            candidates.append(
                (4, m.start(), m.end(), iso, m.group(0), "year_first_text", False, False)
            )

    # 7. CJK YYYY年M月D日.
    for m in _CJK_YMD_RE.finditer(text):
        iso = _validate_ymd(int(m.group("y")), int(m.group("m")), int(m.group("d")))
        if iso:
            candidates.append(
                (4, m.start(), m.end(), iso, m.group(0), "cjk_ymd", False, False)
            )

    # 8. Dot-separated YYYY.M.D (e.g. Stripe "2026.9.14").
    for m in _DOT_YMD_RE.finditer(text):
        iso = _validate_ymd(int(m.group("y")), int(m.group("m")), int(m.group("d")))
        if iso:
            candidates.append(
                (5, m.start(), m.end(), iso, m.group(0), "dot_ymd", False, False)
            )

    # 9. Dot-separated DD.MM.YYYY (European dot dates).
    for m in _DOT_DMY_RE.finditer(text):
        d_val, m_val, y_val = int(m.group("d")), int(m.group("m")), int(m.group("y"))
        iso = _validate_ymd(y_val, m_val, d_val)
        if iso:
            # Dot DD.MM.YYYY is standard DMY, mark ambiguous only if both <= 12 and distinct
            # AND no EU cue? Usually DD.MM.YYYY is unambiguous in EU, keep False unless swapped.
            ambig = False
            candidates.append(
                (5, m.start(), m.end(), iso, m.group(0), "dot_dmy", ambig, False)
            )

    # 10. Numeric slash M/D/YYYY, M/D/YY, or DD/MM/YYYY.
    for m in _NUMERIC_SLASH_RE.finditer(text):
        year = _expand_year(m.group("y"))
        if year is None:
            continue
        a = int(m.group("a"))
        b = int(m.group("b"))
        before_short = text[max(0, m.start() - 25) : m.start()]
        has_eu_cue = bool(_FRENCH_EU_CONTEXT_RE.search(before_short))

        iso: str | None = None
        is_ambig = False
        if a > 12 and 1 <= b <= 12:
            # Unambiguous DD/MM/YYYY.
            iso = _validate_ymd(year, b, a)
        elif b > 12 and 1 <= a <= 12:
            # Unambiguous M/D/YYYY.
            iso = _validate_ymd(year, a, b)
        elif 1 <= a <= 12 and 1 <= b <= 12:
            if a == b:
                iso = _validate_ymd(year, a, b)
            elif has_eu_cue:
                iso = _validate_ymd(year, b, a)
                is_ambig = False
            else:
                # Ambiguous numeric slash: prefer US M/D/Y and flag is_ambiguous=True.
                iso = _validate_ymd(year, a, b)
                is_ambig = True
        if iso:
            candidates.append(
                (6, m.start(), m.end(), iso, m.group(0), "numeric_slash", is_ambig, False)
            )

    if not candidates:
        return []

    # Resolve overlapping spans: prefer higher priority (smaller number), then longer span,
    # then earlier start offset.
    candidates.sort(key=lambda c: (c[0], -(c[2] - c[1]), c[1]))
    chosen: list[tuple[int, int, int, str, str, str, bool, bool]] = []
    for cand in candidates:
        _, s, e, *_ = cand
        if any(not (e <= cs or s >= ce) for _, cs, ce, *_ in chosen):
            continue
        chosen.append(cand)

    # Sort final results in text order.
    chosen.sort(key=lambda c: c[1])
    results: list[ParsedDate] = []
    for _, s, e, iso, raw_match, fmt_kind, is_ambig, default_pub in chosen:
        has_pub, has_upd, has_rt, is_press = _context_flags(
            text, s, e, default_published=default_pub
        )
        results.append(
            ParsedDate(
                iso=iso,
                raw_match=raw_match,
                format_kind=fmt_kind,
                has_published_cue=has_pub,
                has_updated_cue=has_upd,
                has_reading_time=has_rt,
                is_press_dateline=is_press,
                is_ambiguous=is_ambig,
                start=s,
                end=e,
            )
        )
    return results


def parse_date_string(value: str, *, allow_epoch: bool = True) -> ParsedDate | None:
    """Parse a single date string (from ``<meta>``, JSON-LD, ``datetime`` attr, or text).

    Epoch millisecond (13-digit) and second (10-digit) timestamps are accepted when
    ``allow_epoch=True`` (the default for standalone attribute strings) and never matched
    inside free prose by :func:`extract_date_mentions_from_text`.
    """
    if not value:
        return None
    stripped = value.strip()
    if not stripped:
        return None

    if allow_epoch:
        epoch_res = _parse_epoch_value(stripped)
        if epoch_res is not None:
            return epoch_res

    mentions = extract_date_mentions_from_text(stripped)
    if mentions:
        return mentions[0]
    return None


def extract_date_from_element(node: Node) -> ParsedDate | None:
    """Extract a structured date from an element's attributes (``datetime``, ``data-year``/etc.).

    Checks:
    1. ``datetime`` attribute (including 13-digit ms / 10-digit s Unix epochs!)
    2. ``data-year`` + ``data-month`` + ``data-day`` attributes (e.g., JetBrains blog)
    3. ``content``, ``data-date``, ``data-published``, ``data-timestamp`` attributes
    """
    attrs = node.attrs
    if not attrs:
        return None

    # 1. Standard HTML5 datetime attribute (supports ISO and epoch ms/s).
    dt_attr = attrs.get("datetime")
    if dt_attr:
        parsed = parse_date_string(dt_attr, allow_epoch=True)
        if parsed is not None:
            return parsed

    # 2. JetBrains-style data-year / data-month / data-day attributes.
    dy = attrs.get("data-year")
    dm = attrs.get("data-month")
    dd = attrs.get("data-day")
    if dy and dm and dd:
        try:
            year = int(dy.strip())
            day = int(dd.strip())
            dm_clean = dm.strip()
            if dm_clean.isdigit():
                month = int(dm_clean)
            else:
                month = MONTH_MAP.get(dm_clean.rstrip(".").casefold(), 0)
            iso = _validate_ymd(year, month, day)
            if iso is not None:
                return ParsedDate(
                    iso=iso,
                    raw_match=f"{dy.strip()}-{dm.strip()}-{dd.strip()}",
                    format_kind="data_attrs",
                    has_published_cue="publish" in node.context.extraction_class_flags,
                )
        except ValueError:
            pass

    # 3. Other common date attributes.
    for key in ("content", "data-date", "data-published", "data-publish-date", "data-timestamp"):
        val = attrs.get(key)
        if val:
            allow_ep = key == "data-timestamp"
            parsed = parse_date_string(val, allow_epoch=allow_ep)
            if parsed is not None:
                return parsed

    return None
