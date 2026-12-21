"""V2 semantic HTML extraction package (pure-NumPy zero-PyTorch runtime)."""

from __future__ import annotations

from eng_universe.extraction.v2.runtime import (
    DEFAULT_V2_BUNDLE,
    ExtractedArticle,
    V2Extractor,
    extract_v2,
)

__all__ = [
    "DEFAULT_V2_BUNDLE",
    "ExtractedArticle",
    "V2Extractor",
    "extract_v2",
]
