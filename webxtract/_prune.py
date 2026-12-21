"""Auxiliary-markup pruning and React streaming-section restoration.

Direct Python port of ``packages/dom-extractor/src/prune.js`` and
``packages/dom-extractor/src/stream.js`` using only the Python standard library.
"""

from __future__ import annotations

import re
from html.parser import HTMLParser

_VOID_TAGS = frozenset(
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

_PRUNE_RE = re.compile(
    r"<(?:!--|(\/?)(script|style|svg|nav|footer|noscript|form|aside)\b(?:[^>\"'<]|\"[^\"]*\"|'[^']*')*>)",
    re.IGNORECASE,
)
_RC_RS_RE = re.compile(
    r'(?:^|;)\$R(?:C\("(B:\w+)","(S:\w+)"|S\("(S:\w+)","(P:\w+)")\);?\s*$'
)
_SLOT_ID_RE = re.compile(r"^[BP]:\w+$")
_LD_JSON_RE = re.compile(r"ld\+json", re.IGNORECASE)
_ARTICLE_MAIN_RE = re.compile(r"<(?:article|main)\b", re.IGNORECASE)
_FOOTER_KEEP_RE = re.compile(r"author|byline|ld\+json", re.IGNORECASE)


def _build_line_starts(html: str) -> list[int]:
    starts = [0]
    idx = html.find("\n")
    while idx != -1:
        starts.append(idx + 1)
        idx = html.find("\n", idx + 1)
    return starts


def restore_sections(html: str, pairs: dict[str, str]) -> str:
    """Replay explicit React streaming ``$RC``/``$RS`` segment-to-slot swaps."""
    line_starts = _build_line_starts(html)
    segments: dict[str, dict] = {}
    slots: dict[str, dict] = {}
    stack: list[tuple[str, dict | None]] = []

    class _StreamScanner(HTMLParser):
        def __init__(self) -> None:
            super().__init__(convert_charrefs=False)

        def _offset(self) -> int:
            line, col = self.getpos()
            return line_starts[line - 1] + col

        def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
            t = tag.lower()
            if t in _VOID_TAGS:
                return
            open_idx = self._offset()
            raw = self.get_starttag_text() or ""
            after_open = open_idx + len(raw)
            attr_map = {k.lower(): v for k, v in attrs}
            el_id = attr_map.get("id") or ""
            rec: dict | None = None
            if t == "template" and _SLOT_ID_RE.match(el_id):
                rec = {"start": open_idx, "id": el_id, "open": open_idx, "tag": "template"}
            elif (
                t == "div"
                and "hidden" in attr_map
                and attr_map["hidden"] in ("", None)
                and el_id in pairs
            ):
                rec = {"start": after_open, "id": el_id, "open": open_idx, "tag": "div"}
            stack.append((t, rec))

        def handle_startendtag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
            return

        def handle_endtag(self, tag: str) -> None:
            t = tag.lower()
            close_idx = self._offset()
            gt = html.find(">", close_idx)
            end_idx = (gt + 1) if gt >= 0 else len(html)
            # Mirror htmlparser2: only record explicit closes (not implied closes).
            match_idx = -1
            for idx in range(len(stack) - 1, -1, -1):
                if stack[idx][0] == t:
                    match_idx = idx
                    break
            if match_idx < 0:
                return
            # Discard implicitly closed elements above match_idx.
            while len(stack) - 1 > match_idx:
                stack.pop()
            _, rec = stack.pop()
            if rec is None:
                return
            rec["end"] = end_idx
            rec["close"] = close_idx
            if rec["tag"] == "template":
                slots[rec["id"]] = rec
            else:
                segments[rec["id"]] = rec

    scanner = _StreamScanner()
    scanner.feed(html)
    scanner.close()

    changes: list[dict] = []
    for seg_id, target_id in pairs.items():
        src = segments.get(seg_id)
        dst = slots.get(target_id)
        if not src or not dst or dst["end"] > src["open"] or dst.get("used"):
            continue
        dst["used"] = True
        changes.append({**dst, "src": src})
        changes.append(src)
    changes.sort(key=lambda e: e["open"])

    def render(start: int, end: int) -> str:
        parts: list[str] = []
        cur = start
        for e in changes:
            if e["open"] < cur or e["end"] > end:
                continue
            parts.append(html[cur : e["open"]])
            src = e.get("src")
            if src is not None and not src.get("used"):
                src["used"] = True
                parts.append(render(src["start"], src["close"]))
            cur = e["end"]
        parts.append(html[cur:end])
        return "".join(parts)

    return render(0, len(html))


def trim_page(s: str) -> str:
    """Skip complete auxiliary sections while preserving JSON-LD and React streams."""
    pairs: dict[str, str] | None = {}
    pairs_disabled = False
    out_parts: list[str] = []
    pos = 0
    tag = ""
    level = 0
    begin = 0
    cursor = 0
    n = len(s)

    while cursor < n:
        m = _PRUNE_RE.search(s, cursor)
        if m is None:
            break
        cursor = m.end()
        closing = bool(m.group(1))
        t = m.group(2).lower() if m.group(2) else ""
        if not t or t in ("script", "style"):
            if closing:
                continue
            end_marker = f"</{t}>" if t else "-->"
            j = s.find(end_marker, cursor)
            if j < 0:
                return s
            if (
                not pairs_disabled
                and t == "script"
                and not tag
                and not _LD_JSON_RE.search(m.group(0))
            ):
                tail = s[max(cursor, j - 128) : j]
                if "$R" in tail:
                    call = _RC_RS_RE.search(tail)
                    if call:
                        assert pairs is not None
                        pairs[call.group(2) or call.group(3)] = call.group(1) or call.group(4)
                        if len(pairs) > 64:
                            pairs = None
                            pairs_disabled = True
            cursor = j + len(end_marker)
            if not tag and (not t or not _LD_JSON_RE.search(m.group(0))):
                out_parts.append(s[pos : m.start()])
                pos = cursor
            continue

        if not tag:
            if closing or m.group(0).endswith("/>"):
                continue
            tag = t
            level = 1
            begin = m.start()
            out_parts.append(s[pos : m.start()])
        elif t == tag:
            if not closing:
                level += 1
            else:
                level -= 1
                if level == 0:
                    section = s[begin:cursor]
                    if (
                        _ARTICLE_MAIN_RE.search(section)
                        or (t == "form" and len(section) > 12000)
                        or (t == "footer" and _FOOTER_KEEP_RE.search(section))
                    ):
                        out_parts.append(section)
                    else:
                        out_parts.append(" ")
                    tag = ""
                    pos = cursor

    if tag:
        return s
    page = "".join(out_parts) + s[pos:]
    return restore_sections(page, pairs) if pairs else page
