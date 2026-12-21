"""Extract article title, authors, publication date, and body text from raw HTML."""

from __future__ import annotations

import os
import re
from concurrent.futures import ThreadPoolExecutor
from functools import lru_cache
from pathlib import Path
from typing import Any, Mapping, Sequence

from eng_universe.extraction.v2.runtime import (
    ExtractedArticle,
    V2Extractor as _LegacyV2Extractor,
)
from webxtract._tiny import TinyModel, extract_with_tiny

__version__ = "0.0.2"
model_version = f"webxtract-{__version__}"
_MAX_INPUT_BYTES = 10 * 1024 * 1024
_HTML_TAG_RE = re.compile(r"<[a-zA-Z][^>]*>")
_DEFAULT_TINY_WEIGHTS = Path(__file__).resolve().parent / "tiny.bin"

__all__ = [
    "__version__",
    "model_version",
    "ExtractError",
    "ExtractedArticle",
    "extract",
    "extract_many",
]


class ExtractError(ValueError):
    """Structured error raised on invalid, empty, oversized, or non-HTML input."""

    def __init__(self, code: str, message: str) -> None:
        super().__init__(message)
        self.code = code


@lru_cache(maxsize=2)
def _load_tiny(path: Path) -> TinyModel:
    return TinyModel(path.read_bytes())


@lru_cache(maxsize=1)
def _load_legacy_npz(path: Path) -> _LegacyV2Extractor:
    return _LegacyV2Extractor(path)


def _validate_html(html: Any) -> str:
    if not isinstance(html, str):
        raise ExtractError("invalidInput", "html must be a string")
    if not html.strip():
        raise ExtractError("emptyInput", "html is empty")
    if len(html.encode("utf-8")) > _MAX_INPUT_BYTES:
        raise ExtractError("inputTooLarge", "html exceeds the 10 MB limit")
    if not _HTML_TAG_RE.search(html):
        raise ExtractError("parseError", "HTML has no usable DOM elements")
    return html


def extract(
    html: str,
    *,
    url: str | None = None,
    bundle_path: str | Path | None = None,
) -> ExtractedArticle:
    """Extract article metadata and clean body prose from a raw HTML string.

    Uses the bundled Tiny v9 checkpoint (``tiny.bin``) by default. Pass
    ``bundle_path`` (or set ``WEBXTRACT_CHECKPOINT``) to load a custom
    ``.bin`` or legacy ``.npz`` checkpoint.
    """
    valid_html = _validate_html(html)
    if url is not None and not isinstance(url, str):
        raise TypeError("url must be a string or None")

    checkpoint = bundle_path or os.environ.get("WEBXTRACT_CHECKPOINT")
    if checkpoint:
        cp_path = Path(checkpoint).expanduser().resolve()
        if cp_path.suffix == ".npz":
            return _load_legacy_npz(cp_path).extract(valid_html, url=url)
        return extract_with_tiny(valid_html, _load_tiny(cp_path), url=url)

    return extract_with_tiny(valid_html, _load_tiny(_DEFAULT_TINY_WEIGHTS), url=url)


def extract_many(
    htmls: Sequence[str | Mapping[str, Any]],
    *,
    url: str | None = None,
    bundle_path: str | Path | None = None,
    workers: int = 1,
) -> dict[str, Any]:
    """Extract multiple HTML documents with per-item error isolation.

    Each element of ``htmls`` may be a raw HTML string or a dict with
    ``{"html": ..., "url": ...}``. Returns ``{"model_version": ..., "results": [...]}``.
    """
    if isinstance(htmls, (str, bytes)) or not isinstance(htmls, Sequence):
        raise ExtractError("invalidInput", "htmls must be a sequence of HTML strings or dicts")

    def _run_one(item: str | Mapping[str, Any]) -> dict[str, Any]:
        try:
            if isinstance(item, Mapping):
                raw = item.get("html")
                item_url = item.get("url", url)
            else:
                raw = item
                item_url = url
            result = extract(raw, url=item_url, bundle_path=bundle_path)
            return {"status": "ok", "result": result}
        except ExtractError as exc:
            return {"status": "error", "error": {"code": exc.code, "message": str(exc)}}
        except Exception as exc:  # pragma: no cover
            return {"status": "error", "error": {"code": "internalError", "message": str(exc)}}

    if workers > 1 and len(htmls) > 1:
        with ThreadPoolExecutor(max_workers=min(workers, len(htmls))) as pool:
            results = list(pool.map(_run_one, htmls))
    else:
        results = [_run_one(item) for item in htmls]

    return {"model_version": model_version, "results": results}
