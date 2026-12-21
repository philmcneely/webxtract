"""Extract an article from a decoded HTML string."""

import os
from functools import lru_cache
from pathlib import Path

from eng_universe.extraction.v2.runtime import (
    ExtractedArticle,
    V2Extractor as _Extractor,
    extract_v2 as _extract,
)

__all__ = ["extract", "ExtractedArticle"]


@lru_cache(maxsize=1)
def _load(path: Path) -> _Extractor:
    return _Extractor(path)


def extract(
    html: str, *, url: str | None = None, bundle_path: str | Path | None = None
) -> ExtractedArticle:
    """Return article fields using an optional URL and a local model checkpoint."""
    checkpoint = bundle_path or os.environ.get("WEBXTRACT_CHECKPOINT")
    if checkpoint:
        return _load(Path(checkpoint).expanduser().resolve()).extract(html, url=url)
    return _extract(html, url=url)
