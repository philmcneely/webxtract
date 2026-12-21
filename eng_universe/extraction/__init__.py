"""Public extraction interface."""
from .v2 import ExtractedArticle, extract_v2 as extract

__all__ = ["extract", "ExtractedArticle"]
