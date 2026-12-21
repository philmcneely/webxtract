"""Pure-Python / NumPy inference runtime for Webxtract Tiny v9 (``tiny.bin``).

Mirrors ``packages/dom-extractor/src/{compact-core,geometry,boundary,selection,engine}.js``.
"""

from __future__ import annotations

import math
import re
import struct
from datetime import date as _date
from pathlib import Path
from typing import Any, Callable, Sequence

import numpy as np

from eng_universe.extraction.v2.candidates import (
    attach_stage1_author_features,
    build_page_context,
    extract_author_candidates,
    extract_body_features,
    extract_date_candidates,
    extract_title_candidates,
)
from eng_universe.extraction.v2.gbdt import (
    build_author_pass2_features,
    build_body_window_features,
    build_candidate_rel_features,
)
from eng_universe.extraction.v2.html_tree import AtomicBlock, Node, extract_blocks, parse_html
from eng_universe.extraction.v2.metadata import extract_metadata
from eng_universe.extraction.v2.runtime import ExtractedArticle
from webxtract._prune import trim_page

_CJK_4_RE = re.compile(r"[\u4e00-\u9fff\u3040-\u309f\u30a0-\u30ff]{4}")
_CJK_RUN_RE = re.compile(r"[\u4e00-\u9fff\u3040-\u309f\u30a0-\u30ff]+")
_NON_CJK_WORD_RE = re.compile(r"[A-Za-z0-9]+")

_GEO_CHROME_RE = re.compile(
    r"related|recommend|latest|trending|popular|newsletter|promo|sidebar|widget|"
    r"breadcrumb|dialog|cookie|carousel|gallery|advert|footer|more-post",
    re.IGNORECASE,
)
_GEO_BODY_RE = re.compile(
    r"article.body|entry.content|post.content|story.body|rich.?text|prose|"
    r"article.content|post.body|content.body|article.text",
    re.IGNORECASE,
)
_GEO_CAPTION_RE = re.compile(r"caption|credit|photo|image|figure", re.IGNORECASE)
_GEO_AUTHOR_RE = re.compile(r"author|byline|publish|metadata|contributor", re.IGNORECASE)
_GEO_BOILER_RE = re.compile(
    r"^(?:related|you (?:may|might) also|read (?:more|also)|subscribe|sign up|"
    r"more (?:from|like)|share (?:this|on)|recommended|advertisement)\b",
    re.IGNORECASE,
)
_GEO_END_PUNCT_RE = re.compile(r"[.!?\u201d\u2019\"\u3002]$")
_H26_RE = re.compile(r"^h[2-6]$")
_DIV_H16_RE = re.compile(r"^(?:div|h[1-6])$")
_TEASER_RE = re.compile(r"\bteaser\b", re.IGNORECASE)
_PUB_META_KEY_RE = re.compile(r"^(?:article:published_time|dc\.date|datepublished)$", re.IGNORECASE)
_ISO_PREFIX_RE = re.compile(r"^\d{4}-\d{2}-\d{2}")
_CREATED_MOD_RE = re.compile(r"\bCreated\s+(\d\d)-(\d\d)-(\d{4}).*Last Modified", re.IGNORECASE)


def _round4(v: float) -> float:
    if not math.isfinite(v):
        return 0.0
    return round(max(0.0, min(1.0, float(v))) * 10_000.0) / 10_000.0


def _iso_to_days(iso: str) -> int | None:
    try:
        return _date.fromisoformat(iso[:10]).toordinal()
    except Exception:
        return None


# ---------------------------------------------------------------------------
# Compact binary checkpoint reader (compact-core.js)
# ---------------------------------------------------------------------------


class _Forest:
    """Flattened preorder quantized GBDT forest."""

    __slots__ = ("bias", "roots", "ix", "threshold", "right")

    def __init__(
        self,
        bias: float,
        roots: list[int],
        ix: list[int],
        threshold: list[float],
        right: list[int],
    ) -> None:
        self.bias = bias
        self.roots = roots
        self.ix = ix
        self.threshold = threshold
        self.right = right

    def predict(self, x: np.ndarray) -> np.ndarray:
        arr = np.asarray(x, dtype=np.float32)
        if arr.ndim == 1:
            arr = arr[None, :]
        n = arr.shape[0]
        if n == 0:
            return np.zeros((0,), dtype=np.float32)
        out = np.empty((n,), dtype=np.float32)
        bias = self.bias
        roots = self.roots
        ix = self.ix
        thr = self.threshold
        right = self.right
        rows = arr.tolist()
        for i in range(n):
            row = rows[i]
            s = bias
            for root in roots:
                t = root
                f = ix[t]
                while f >= 0:
                    t = (t + 1) if row[f] <= thr[t] else right[t]
                    f = ix[t]
                s += thr[t]
            if s > 40.0:
                out[i] = 1.0
            elif s < -40.0:
                out[i] = 0.0
            else:
                out[i] = 1.0 / (1.0 + math.exp(-s))
        return out


class TinyModel:
    """Loaded ``tiny.bin`` checkpoint holding all 10 quantized forests."""

    def __init__(self, data: bytes) -> None:
        ptr = 0
        total = len(data)

        def u16() -> int:
            nonlocal ptr
            val = struct.unpack_from("<H", data, ptr)[0]
            ptr += 2
            return val

        def f32() -> float:
            nonlocal ptr
            val = struct.unpack_from("<f", data, ptr)[0]
            ptr += 4
            return val

        def read_model() -> _Forest:
            bias = f32()
            count = u16()
            roots: list[int] = []
            feature: list[int] = []
            value: list[float] = []
            jump: list[int] = []

            def unpack() -> int:
                idx = len(feature)
                f = u16()
                if f >= 32768:
                    feature.append(-1)
                    value.append((f - 49152) / 4096.0)
                    jump.append(0)
                else:
                    bits = (((f >> 9) << 16) | u16()) << 10
                    thr_val = struct.unpack(">f", struct.pack(">I", bits & 0xFFFFFFFF))[0]
                    feature.append(f & 511)
                    value.append(thr_val)
                    jump.append(0)
                    unpack()
                    jump[idx] = unpack()
                return idx

            for _ in range(count):
                roots.append(unpack())
            return _Forest(bias, roots, feature, value, jump)

        self.limits = {
            "is_article": f32(),
            "body_block": f32(),
            "date_missing": f32(),
            "author": f32(),
        }
        self.article = read_model()
        self.title = read_model()
        self.date = read_model()
        self.body = read_model()
        self.author = read_model()
        self.author2 = read_model()
        self.presence = read_model()
        self.edge = read_model()
        self.table = read_model()
        self.brief = read_model()
        if ptr != total:
            raise ValueError(f"Invalid tiny checkpoint: consumed {ptr} of {total} bytes")

    def run_body_hybrid(
        self,
        block_features: np.ndarray,
        page_features: np.ndarray,
        blocks: Sequence[AtomicBlock],
    ) -> tuple[np.ndarray, np.ndarray, np.ndarray, float]:
        n = len(blocks)
        if n == 0:
            empty = np.zeros((0,), dtype=np.float32)
            return empty, empty, empty, 0.0
        g = geometry(blocks)
        win = build_body_window_features(block_features, page_features)
        features = augment(win, g)
        base = self.body.predict(features)
        span = self.edge.predict(span_features(base, g))
        block_probs = base.copy()

        body_cut = self.limits["body_block"]
        words = 0
        chars = 0
        for i in range(n):
            if base[i] < body_cut:
                continue
            words += blocks[i].word_count
            chars += len(blocks[i].text)
        use_brief = words <= 420 and chars <= 2400

        row = np.empty((469,), dtype=np.float32)
        for i in range(n):
            v = blocks[i]
            is_table = v.tag == "table"
            if is_table:
                if (
                    v.is_hidden
                    or v.word_count < 12
                    or v.link_word_count > v.word_count * 0.2
                    or span[i] < 0.65
                ):
                    continue
            elif not use_brief:
                continue
            row[0] = base[i]
            row[1] = span[i]
            row[2:] = features[i]
            if is_table:
                score = float(self.table.predict(row)[0])
                if score >= 0.85:
                    block_probs[i] = max(float(base[i]), score)
            else:
                brief_score = float(self.brief.predict(row)[0])
                block_probs[i] = 0.65 * float(base[i]) + 0.35 * brief_score
                span[i] = 0.5

        is_article_prob = float(self.article.predict(page_features)[0])
        return base, block_probs, span, is_article_prob

    def run_title_ranker(self, features: np.ndarray) -> np.ndarray:
        if features.shape[0] == 0:
            return np.zeros((0,), dtype=np.float32)
        return self.title.predict(build_candidate_rel_features(features))

    def run_date_hybrid(self, features: np.ndarray) -> np.ndarray:
        n = features.shape[0]
        out = np.zeros((n + 1,), dtype=np.float32)
        if n > 0:
            probs = self.date.predict(build_candidate_rel_features(features))
            out[:n] = probs
            out[n] = 1.0 - float(np.max(probs))
        else:
            out[0] = 1.0
        return out

    def run_author_hybrid(
        self,
        s2_features: np.ndarray,
        cand_block_indices: Sequence[Sequence[int]],
    ) -> tuple[np.ndarray, float]:
        n = s2_features.shape[0]
        if n == 0:
            z = np.zeros((166,), dtype=np.float32)
            return np.zeros((0,), dtype=np.float32), float(self.presence.predict(z)[0])

        p = self.author.predict(build_candidate_rel_features(s2_features))
        scores = self.author2.predict(
            build_author_pass2_features(s2_features, cand_block_indices, p)
        )
        z = np.zeros((166,), dtype=np.float32)
        top = 0
        second = 0.0
        for k in range(n):
            pk = float(p[k])
            if pk > float(p[top]):
                second = float(p[top])
                top = k
            elif k != top and pk > second:
                second = pk
            if k == 0:
                z[80:160] = s2_features[0]
            else:
                z[80:160] = np.maximum(z[80:160], s2_features[k])
            if pk >= 0.5:
                z[164] += 1.0
            z[165] += pk / n
        z[:80] = s2_features[top]
        z[160] = float(p[top])
        z[161] = second
        z[162] = float(p[top]) - second
        z[163] = float(n)

        blended = (scores * 0.55 + p * 0.45).astype(np.float32)
        present = float(self.presence.predict(z)[0])
        return blended, present


# ---------------------------------------------------------------------------
# Container geometry & span features (geometry.js + boundary.js)
# ---------------------------------------------------------------------------


def geometry(blocks: Sequence[AtomicBlock]) -> np.ndarray:
    n = len(blocks)
    if n == 0:
        return np.zeros((0, 29), dtype=np.float32)

    stats: dict[int, list[int]] = {}
    paths: list[list[Node]] = []
    total_prose = 0

    for b in blocks:
        path = [b.element, *list(b.element.ancestors())[:6]]
        paths.append(path)
        prose = (
            b.word_count
            if (
                b.word_count >= 12
                and not b.context.in_nav
                and not b.context.is_hidden
                and b.link_word_count < b.word_count * 0.35
            )
            else 0
        )
        total_prose += prose
        for a in path:
            aid = a.node_id
            v = stats.get(aid)
            if v is None:
                v = [0, 0, 0, 0, 0]
                stats[aid] = v
            v[0] += b.word_count
            v[1] += b.link_word_count
            v[2] += prose
            v[3] += 1
            if prose > 0:
                v[4] += 1

    out = np.zeros((n, 29), dtype=np.float32)
    denom_total = float(total_prose or 1)
    for i, b in enumerate(blocks):
        path = paths[i]
        plen = len(path)
        col = 0
        for k in (1, 2, 4, 6):
            w, l, p, cnt, c = stats[path[min(plen - 1, k)].node_id]
            out[i, col] = math.log1p(w)
            out[i, col + 1] = l / (w or 1)
            out[i, col + 2] = p / denom_total
            out[i, col + 3] = math.log1p(cnt)
            out[i, col + 4] = c / cnt
            col += 5

        cls = " ".join(
            f"{a.attrs.get('class', '')} {a.attrs.get('id', '')}" for a in path[:5]
        )
        out[i, 20] = 1.0 if _GEO_CHROME_RE.search(cls) else 0.0
        out[i, 21] = 1.0 if _GEO_BODY_RE.search(cls) else 0.0
        out[i, 22] = 1.0 if _GEO_CAPTION_RE.search(cls) else 0.0
        out[i, 23] = 1.0 if _GEO_AUTHOR_RE.search(cls) else 0.0
        out[i, 24] = 1.0 if _GEO_BOILER_RE.search(b.text) else 0.0
        out[i, 25] = 1.0 if _GEO_END_PUNCT_RE.search(b.text) else 0.0
        out[i, 26] = 1.0 if any(a.tag == "article" for a in path) else 0.0
        p1_cur = path[1] if plen > 1 else None
        p1_prev = paths[i - 1][1] if i > 0 and len(paths[i - 1]) > 1 else None
        p1_next = paths[i + 1][1] if i + 1 < n and len(paths[i + 1]) > 1 else None
        out[i, 27] = 1.0 if (i > 0 and p1_cur is p1_prev) else 0.0
        out[i, 28] = 1.0 if (i + 1 < n and p1_cur is p1_next) else 0.0
    return out


def augment(x: np.ndarray, g: np.ndarray) -> np.ndarray:
    return np.concatenate((np.asarray(x, dtype=np.float32), g), axis=1).astype(np.float32)


def span_features(p: Sequence[float] | np.ndarray, g: np.ndarray) -> np.ndarray:
    p_arr = np.asarray(p, dtype=np.float32)
    n = p_arr.shape[0]
    if n == 0:
        return np.zeros((0, 45), dtype=np.float32)
    out = np.zeros((n, 45), dtype=np.float32)
    hi = 0.0
    lo = 0.0
    for i in range(n):
        j = n - 1 - i
        pi = float(p_arr[i])
        pj = float(p_arr[j])
        out[i, 0] = pi
        out[i, 1] = i / n
        if pi > hi:
            hi = pi
        out[i, 2] = hi
        if pj > lo:
            lo = pj
        out[j, 3] = lo
    out[:, 16:45] = g

    c = np.zeros((n + 1,), dtype=np.float64)
    for mode in (0, 1):
        for i in range(n):
            c[i + 1] = c[i] + ((1.0 if p_arr[i] >= 0.75 else 0.0) if mode else float(p_arr[i]))
        cn = float(c[n])
        denom = max(cn, 0.001)
        base_col = 4 + mode * 6
        for i in range(n):
            col = base_col
            for k in (4, 16):
                a = max(i - k, 0)
                b = min(n, i + k + 1)
                out[i, col] = (c[i] - c[a]) / max(1, i - a)
                out[i, col + 1] = (c[b] - c[i + 1]) / max(1, b - i - 1)
                col += 2
            out[i, col] = c[i] / denom
            out[i, col + 1] = (cn - c[i + 1]) / denom
    return out


# ---------------------------------------------------------------------------
# Block selection & postprocessing (selection.js)
# ---------------------------------------------------------------------------


def _remove_repeated_runs(b: Sequence[AtomicBlock], indices: list[int]) -> list[int]:
    seen: dict[str, int] = {}
    kept: list[int] = []
    i = 0
    total = len(indices)
    while i < total:
        v = b[indices[i]]
        prev = seen.get(v.text)
        if prev is not None and v.text and v.word_count >= 3:
            run = 0
            words = 0
            while (
                run < 256
                and i + run < total
                and prev + run < i
                and b[indices[i + run]].text == b[indices[prev + run]].text
            ):
                words += b[indices[i + run]].word_count
                run += 1
            if run >= 3 and words >= 35:
                i += run
                continue
        seen[v.text] = i
        kept.append(indices[i])
        i += 1
    return kept


def _collapse_copies(b: Sequence[AtomicBlock], indices: list[int]) -> list[int]:
    result: list[int] = []
    n = len(b)
    for i in indices:
        v = b[i]
        heading = b[i - 1] if i > 0 else None
        if (
            v.tag == "p"
            and v.word_count >= 8
            and heading is not None
            and not heading.is_hidden
            and not heading.link_word_count
            and heading.word_count <= 12
            and _DIV_H16_RE.match(heading.tag)
        ):
            def same(j: int | None) -> bool:
                return (
                    j is not None
                    and 1 <= j < n
                    and b[j].text == v.text
                    and b[j - 1].text == heading.text
                )

            previous = (
                (result[-2] if len(result) >= 2 else None)
                if (result and result[-1] == i - 1)
                else (result[-1] if result else None)
            )
            if previous in (i - 2, i - 3) and same(previous):
                if result and result[-1] == i - 1:
                    result.pop()
                continue
            if (same(i + 2) or same(i + 3)) and (not result or result[-1] != i - 1):
                result.append(i - 1)
        result.append(i)
    return result


def choose_blocks(
    b: Sequence[AtomicBlock],
    p: Sequence[float] | np.ndarray,
    cut: float,
    span: Sequence[float] | np.ndarray | None = None,
) -> list[int]:
    out: list[int] = []
    last = -1
    n = len(b)
    for i in range(n):
        v = b[i]
        pi = float(p[i])
        si = float(span[i]) if span is not None else None
        if (
            v.tag == "table"
            and last == i - 1
            and last >= 0
            and _H26_RE.match(b[last].tag)
            and ((i >= 2 and b[i - 2].tag == "table") or (i + 2 < n and b[i + 2].tag == "table"))
            and v.word_count >= 40
            and v.link_word_count < 0.1 * v.word_count
            and not v.is_hidden
            and pi > 0.1
            and si is not None
            and si >= 0.45
        ):
            out.append(i)
            last = i
            continue

        if pi < cut and not (si is not None and si > 0.95 and pi > 0.42):
            continue
        if si is not None and si < 0.5 and pi < 0.82:
            continue
        if last >= 0 and i - last > 16 and pi < 0.72:
            continue
        if (
            not v.context.in_article
            and "author" in v.context.extraction_class_flags
            and v.tag == "p"
            and v.word_count > 12
            and pi < 0.86
        ):
            continue
        if (
            v.link_word_count == v.word_count
            and v.tag == "p"
            and v.link_word_count > 0
            and any(
                _TEASER_RE.search(a.attrs.get("class", ""))
                for a in list(v.element.ancestors())[:4]
            )
        ):
            continue
        out.append(i)
        last = i

    if out:
        prose = [
            i
            for i in out
            if "comment" not in b[i].context.chrome_class_flags
            and "related" not in b[i].context.chrome_class_flags
        ]
        words = sum(b[i].word_count for i in prose)
        keep = prose if words >= 100 else out
        return _collapse_copies(b, _remove_repeated_runs(b, keep))

    for idx, v in enumerate(b):
        if (
            v.word_count >= 100
            and v.link_word_count < v.word_count * 0.25
            and v.context.in_article
            and not v.context.chrome_class_flags
        ):
            return [idx]
    return out


def body_text_of(v: AtomicBlock) -> str:
    if v.tag != "table" or not v.text.startswith("- ") or "\n  - " not in v.text:
        return v.text
    rows: list[str] = []
    for row in v.element.find_all("tr"):
        parent_table = next((a for a in row.ancestors() if a.tag == "table"), None)
        if parent_table is not v.element:
            continue
        cells = [c for c in row.children if isinstance(c, Node) and c.tag in ("th", "td")]
        if cells:
            rows.append(" | ".join(c.spaced_text() for c in cells))
    return "\n".join(rows) or v.text


# ---------------------------------------------------------------------------
# End-to-end Tiny v9 extraction (engine.js)
# ---------------------------------------------------------------------------


def _estimate_cjk_words(text: str) -> int:
    sample = text[:8192]
    cjk_chars = sum(len(m.group(0)) for m in _CJK_RUN_RE.finditer(sample))
    latin_words = len(_NON_CJK_WORD_RE.findall(sample))
    return (cjk_chars + 1) // 2 + latin_words


def extract_with_tiny(
    html: str,
    model: TinyModel,
    *,
    url: str | None = None,
) -> ExtractedArticle:
    root = parse_html(trim_page(html))
    blocks = extract_blocks(root)

    # Estimate prose length for unspaced CJK scripts.
    for b in blocks:
        if (
            len(b.text) < 10
            or b.word_count * 6 > len(b.text)
            or not _CJK_4_RE.search(b.text)
        ):
            continue
        b.word_count = max(_estimate_cjk_words(b.text), b.word_count)

    meta = extract_metadata(root)
    pctx = build_page_context(root, blocks, meta, url=url)

    bi = extract_body_features(root, blocks, meta, url=url, page_ctx=pctx)
    base, block_probs, span, is_article_prob = model.run_body_hybrid(
        bi.block_features, bi.page_features, blocks
    )

    is_article_thresh = model.limits["is_article"]
    rescue = (
        is_article_prob < is_article_thresh
        and len(meta.jsonld_articles) == 1
        and bool(meta.jsonld_articles[0].authors)
        and any(b.tag == "h1" and b.text == meta.jsonld_articles[0].headline for b in blocks)
        and sum(
            1
            for b in blocks
            if b.tag == "p"
            and b.word_count >= 25
            and not b.context.in_nav
            and not b.context.chrome_class_flags
        )
        >= 6
    )
    is_article = (
        is_article_prob >= is_article_thresh
        or rescue
        or (
            any(b.tag == "h1" for b in blocks)
            and sum(
                1
                for i, v in enumerate(blocks)
                if v.tag == "p" and v.word_count >= 20 and float(base[i]) > 0.8
            )
            >= 10
        )
    )

    if not is_article:
        neg_conf = _round4(1.0 - is_article_prob)
        return ExtractedArticle(
            is_article=False,
            is_article_confidence=neg_conf,
            title=None,
            title_confidence=neg_conf,
            authors=[],
            author_confidences=[],
            byline_confidence=neg_conf,
            author_presence=None,
            published_at=None,
            published_at_raw=None,
            published_at_confidence=neg_conf,
            body_text=None,
            body_confidence=neg_conf,
            body_block_ids=[],
        )

    # Body blocks
    block_thresh = model.limits["body_block"]
    kept_indices = choose_blocks(blocks, block_probs, block_thresh, span)
    if not kept_indices and len(block_probs) > 0:
        kept_indices.append(int(np.argmax(block_probs)))
    body_block_ids = [blocks[i].block_id for i in kept_indices]
    body_parts = [body_text_of(blocks[i]) for i in kept_indices if blocks[i].text]
    body_prob_sum = sum(float(block_probs[i]) for i in kept_indices)
    body_text = "\n\n".join(body_parts).strip() or None

    best_heading_text = (
        blocks[pctx.best_heading_idx].text
        if pctx.best_heading_idx is not None and 0 <= pctx.best_heading_idx < len(blocks)
        else None
    )
    article_ld = next(
        (
            t
            for t in meta.jsonld_articles
            if t.is_article_type
            and t.in_head
            and t.headline
            and (
                t.headline == meta.og_title
                or t.headline == meta.page_title_stripped
                or (t.url and t.url == meta.canonical_url)
                or (
                    meta.page_title_stripped is not None
                    and meta.page_title_stripped.startswith(t.headline[:40])
                )
                or t.headline == best_heading_text
            )
        ),
        None,
    )
    if (
        article_ld is not None
        and article_ld.structured_body
        and len(article_ld.structured_body) > 1000
        and len(body_text or "") < len(article_ld.structured_body) * 0.2
    ):
        body_text = article_ld.structured_body
        body_block_ids = []
        kept_indices = []
    body_conf = (body_prob_sum / len(kept_indices)) if kept_indices else 0.0

    # Title
    ti = extract_title_candidates(root, blocks, meta, url=url, page_ctx=pctx)
    title_probs = model.run_title_ranker(ti.features)
    pred_title_block_idx = pctx.best_heading_idx
    title: str | None = None
    title_conf = 0.0
    if ti.candidates:
        best_t = int(np.argmax(title_probs))
        chosen_title = ti.candidates[best_t]
        title = chosen_title.text
        title_conf = float(title_probs[best_t])
        if chosen_title.block_idx is not None:
            pred_title_block_idx = chosen_title.block_idx
    if (
        meta.og_title
        and len(meta.og_title) >= 25
        and title is not None
        and meta.og_title in title
        and len(meta.og_title) > len(title) * 0.48
    ):
        title = meta.og_title

    # Date
    di = extract_date_candidates(root, blocks, meta, title_block_idx=None, url=url, page_ctx=pctx)
    date_probs = model.run_date_hybrid(di.features)
    date_missing_thresh = model.limits["date_missing"]
    published_at: str | None = None
    published_at_raw: str | None = None
    date_conf = float(date_probs[len(di.candidates)])
    pred_date_block_indices: list[int] = []

    if di.candidates:
        best_d = int(np.argmax(date_probs[: len(di.candidates)]))

        def has(i: int, j: int) -> float:
            return float(di.features[i, j])

        if (has(best_d, 5) or has(best_d, 9)) and not has(best_d, 6) and not has(best_d, 7):
            pub = next(
                (
                    i
                    for i, c in enumerate(di.candidates)
                    if has(i, 6)
                    and (has(i, 7) or has(i, 8))
                    and c.iso < di.candidates[best_d].iso
                ),
                -1,
            )
            if pub >= 0:
                best_d = pub

        stamp = next(
            (
                d
                for d in meta.meta_dates
                if _PUB_META_KEY_RE.match(d.source_key)
                and not d.is_modified_only
                and _ISO_PREFIX_RE.match(d.raw_value)
            ),
            None,
        )
        published_str = (
            stamp.raw_value
            if stamp is not None
            else (
                article_ld.date_published
                if (article_ld is not None and article_ld.headline == title)
                else None
            )
        )
        pub_index = (
            next(
                (i for i, c in enumerate(di.candidates) if c.iso == published_str[:10]),
                -1,
            )
            if published_str
            else -1
        )
        if pub_index >= 0:
            d_best_days = _iso_to_days(di.candidates[best_d].iso)
            d_pub_days = _iso_to_days(di.candidates[pub_index].iso)
            within_one_day = (
                d_best_days is not None
                and d_pub_days is not None
                and abs(d_best_days - d_pub_days) <= 1
            )
            if (
                (
                    stamp is not None
                    and stamp.source_key == "article:published_time"
                    and any(t.date_published == stamp.raw_value for t in meta.jsonld_articles)
                )
                or (
                    stamp is None
                    and article_ld is not None
                    and bool(article_ld.date_modified)
                    and article_ld.date_modified.startswith(di.candidates[best_d].iso)
                )
                or within_one_day
                or has(best_d, 5)
                or has(best_d, 9)
            ):
                best_d = pub_index

        miss_prob = float(date_probs[len(di.candidates)])
        missing = miss_prob >= date_missing_thresh
        if missing and (
            pub_index < 0 or (stamp is not None and "published" not in stamp.source_key)
        ):
            published_at = None
            published_at_raw = None
            date_conf = miss_prob
        else:
            if missing and pub_index >= 0:
                best_d = pub_index
            chosen_date = di.candidates[best_d]
            published_at = chosen_date.iso
            published_at_raw = (
                chosen_date.raw_examples[0] if chosen_date.raw_examples else chosen_date.iso
            )
            date_conf = float(date_probs[best_d])
            pred_date_block_indices = list(chosen_date.block_indices)

    if not published_at and blocks:
        m = _CREATED_MOD_RE.search(blocks[-1].text)
        if m:
            iso_cand = f"{m.group(3)}-{m.group(1)}-{m.group(2)}"
            try:
                _date.fromisoformat(iso_cand)
                published_at = iso_cand
                published_at_raw = m.group(0)
                date_conf = 0.0
            except ValueError:
                pass

    # Authors (Stage 2)
    ai = extract_author_candidates(
        root, blocks, meta, title_block_idx=None, date_block_indices=None, url=url, page_ctx=pctx
    )
    s2_features = attach_stage1_author_features(
        ai.features,
        ai.candidates,
        base,
        title,
        pred_title_block_idx,
        pred_date_block_indices,
        body_thresh=block_thresh,
    )
    cand_block_indices = [list(c.block_indices) for c in ai.candidates]
    author_probs, present = model.run_author_hybrid(s2_features, cand_block_indices)
    author_thresh = model.limits["author"]
    threshold = 0.7 if present < 0.2 else author_thresh

    authors: list[str] = []
    author_confidences: list[float] = []
    for i, cand in enumerate(ai.candidates):
        if float(author_probs[i]) >= threshold:
            authors.append(cand.name)
            author_confidences.append(_round4(float(author_probs[i])))

    byline_conf = _round4(present if authors else (1.0 - present))
    return ExtractedArticle(
        is_article=True,
        is_article_confidence=_round4(is_article_prob),
        title=title,
        title_confidence=_round4(title_conf),
        authors=authors,
        author_confidences=author_confidences,
        byline_confidence=byline_conf,
        author_presence=_round4(present),
        published_at=published_at,
        published_at_raw=published_at_raw,
        published_at_confidence=_round4(date_conf),
        body_text=body_text,
        body_confidence=_round4(body_conf),
        body_block_ids=body_block_ids,
    )
