"""Deterministic, JS-parity text hashing for V2 neural extraction models.

Provides zero-vocabulary feature hashing using unsigned 32-bit FNV-1a over UTF-8
bytes so Python and JavaScript implementations produce bit-exact bucket IDs.

Bucket ``0`` is strictly reserved for padding (PAD); all hashed tokens map into
``[1, num_buckets - 1]``.
"""

from __future__ import annotations

import functools
import re
import unicodedata
from collections.abc import Sequence

import numpy as np

__all__ = [
    "FNV1A_32_OFFSET_BASIS",
    "FNV1A_32_PRIME",
    "bucket_token",
    "extract_hash_features",
    "fnv1a_32",
    "hash_text_batch",
    "hash_text_tokens",
    "hash_tokens",
]

FNV1A_32_OFFSET_BASIS: int = 0x811C9DC5
FNV1A_32_PRIME: int = 0x01000193

# Matches contiguous Unicode letter/digit runs (excluding underscore).
_WORD_RE = re.compile(r"[^\W_]+", re.UNICODE)
_ASCII_WORD_RE = re.compile(r"[a-z0-9]+")


@functools.lru_cache(maxsize=32768)
def fnv1a_32(text: str) -> int:
    """Compute deterministic unsigned 32-bit FNV-1a hash over UTF-8 bytes.

    Bit-exact JavaScript equivalent::

        function fnv1a32(text) {
          const bytes = new TextEncoder().encode(text);
          let h = 0x811c9dc5;
          for (let i = 0; i < bytes.length; i++) {
            h ^= bytes[i];
            h = Math.imul(h, 0x01000193) >>> 0;
          }
          return h >>> 0;
        }
    """
    h = FNV1A_32_OFFSET_BASIS
    for byte in text.encode("utf-8"):
        h ^= byte
        h = (h * FNV1A_32_PRIME) & 0xFFFFFFFF
    return h


def bucket_token(token: str, num_buckets: int) -> int:
    """Map a string token deterministically into ``[1, num_buckets - 1]``."""
    if num_buckets < 2:
        raise ValueError(f"num_buckets must be >= 2 (got {num_buckets})")
    return (fnv1a_32(token) % (num_buckets - 1)) + 1


def extract_hash_features(
    text: str,
    *,
    max_tokens: int,
    char_ngrams: tuple[int, ...] = (3, 4),
    include_words: bool = True,
    max_ngram_words: int = 6,
) -> list[str]:
    """Extract ordered, deduplicated word and boundary char n-gram feature strings.

    Ordering prioritizes:
    1. Normalized lowercase word tokens (``w:<word>``), when ``include_words=True``.
    2. Adjacent word bigrams (``b:<w1>_<w2>``), up to 3, when ``include_words=True``
       and slots remain.
    3. Boundary-first character n-grams (``c<n>:<gram>``) over ``^<word>$`` for each
       ``n`` in ``char_ngrams`` across the first ``max_ngram_words`` words (emitting
       each word's leading prefix and trailing suffix first, then interior n-grams
       round-robin so every word in a short phrase gets morphological coverage).
    """
    if not text or max_tokens <= 0:
        return []

    char_limit = max(1024, max_tokens * 64)
    if len(text) > char_limit:
        text = text[:char_limit]

    if text.isascii():
        words = _ASCII_WORD_RE.findall(text.lower())
    else:
        words = _WORD_RE.findall(unicodedata.normalize("NFKC", text).lower())
    if not words:
        return []

    features: list[str] = []
    seen: set[str] = set()

    if include_words:
        for w in words:
            feat = "w:" + w
            if feat not in seen:
                seen.add(feat)
                features.append(feat)
                if len(features) >= max_tokens:
                    return features

        n_words = len(words)
        if n_words >= 2:
            bigram_cap = 3 if n_words > 4 else n_words - 1
            for i in range(bigram_cap):
                feat = f"b:{words[i]}_{words[i + 1]}"
                if feat not in seen:
                    seen.add(feat)
                    features.append(feat)
                    if len(features) >= max_tokens:
                        return features

    if char_ngrams and len(features) < max_tokens:
        padded_words = [f"^{w}$" for w in words[:max_ngram_words]]

        for n in char_ngrams:
            if n <= 0:
                continue
            prefix_tag = f"c{n}:"
            interior_lists: list[list[str]] = []
            for pw in padded_words:
                plen = len(pw)
                if plen < n:
                    continue
                feat = prefix_tag + pw[:n]
                if feat not in seen:
                    seen.add(feat)
                    features.append(feat)
                    if len(features) >= max_tokens:
                        return features
                if plen > n:
                    feat = prefix_tag + pw[plen - n :]
                    if feat not in seen:
                        seen.add(feat)
                        features.append(feat)
                        if len(features) >= max_tokens:
                            return features
                if plen > n + 1:
                    interior_lists.append(
                        [pw[i : i + n] for i in range(1, plen - n)]
                    )

            if interior_lists:
                max_len = max(len(lst) for lst in interior_lists)
                for idx in range(max_len):
                    for lst in interior_lists:
                        if idx < len(lst):
                            feat = prefix_tag + lst[idx]
                            if feat not in seen:
                                seen.add(feat)
                                features.append(feat)
                                if len(features) >= max_tokens:
                                    return features

    return features


def _hash_text_to_row(
    text: str,
    *,
    mod: int,
    max_tokens: int,
    char_ngrams: tuple[int, ...],
    include_words: bool,
    max_ngram_words: int = 6,
) -> list[int]:
    """Single-pass feature extraction & bucket hashing returning a zero-padded list[int]."""
    row = [0] * max_tokens
    if not text:
        return row

    char_limit = 1024 if max_tokens <= 16 else max_tokens * 64
    if len(text) > char_limit:
        text = text[:char_limit]

    if text.isascii():
        words = _ASCII_WORD_RE.findall(text.lower())
    else:
        words = _WORD_RE.findall(unicodedata.normalize("NFKC", text).lower())
    if not words:
        return row

    seen_buckets: set[int] = set()
    pos = 0
    _hash = fnv1a_32

    if include_words:
        for w in words:
            b = (_hash("w:" + w) % mod) + 1
            if b not in seen_buckets:
                seen_buckets.add(b)
                row[pos] = b
                pos += 1
                if pos >= max_tokens:
                    return row

        n_words = len(words)
        if n_words >= 2:
            bigram_cap = 3 if n_words > 4 else n_words - 1
            for i in range(bigram_cap):
                b = (_hash(f"b:{words[i]}_{words[i + 1]}") % mod) + 1
                if b not in seen_buckets:
                    seen_buckets.add(b)
                    row[pos] = b
                    pos += 1
                    if pos >= max_tokens:
                        return row

    if char_ngrams and pos < max_tokens:
        padded_words = [f"^{w}$" for w in words[:max_ngram_words]]
        for n in char_ngrams:
            if n <= 0:
                continue
            prefix_tag = f"c{n}:"
            interior_lists: list[list[str]] = []
            for pw in padded_words:
                plen = len(pw)
                if plen < n:
                    continue
                b = (_hash(prefix_tag + pw[:n]) % mod) + 1
                if b not in seen_buckets:
                    seen_buckets.add(b)
                    row[pos] = b
                    pos += 1
                    if pos >= max_tokens:
                        return row
                if plen > n:
                    b = (_hash(prefix_tag + pw[plen - n :]) % mod) + 1
                    if b not in seen_buckets:
                        seen_buckets.add(b)
                        row[pos] = b
                        pos += 1
                        if pos >= max_tokens:
                            return row
                if plen > n + 1:
                    interior_lists.append(
                        [pw[i : i + n] for i in range(1, plen - n)]
                    )

            if interior_lists:
                max_len = max(len(lst) for lst in interior_lists)
                for idx in range(max_len):
                    for lst in interior_lists:
                        if idx < len(lst):
                            b = (_hash(prefix_tag + lst[idx]) % mod) + 1
                            if b not in seen_buckets:
                                seen_buckets.add(b)
                                row[pos] = b
                                pos += 1
                                if pos >= max_tokens:
                                    return row

    return row


def hash_tokens(
    tokens: Sequence[str],
    *,
    num_buckets: int,
    max_tokens: int,
) -> np.ndarray:
    """Hash pre-extracted tokens into a padded ``int32`` bucket-ID array of shape ``(max_tokens,)``.

    Deduplicates bucket IDs while preserving first-seen order and reserves ``0`` for PAD.
    """
    if num_buckets < 2:
        raise ValueError(f"num_buckets must be >= 2 (got {num_buckets})")
    if max_tokens <= 0:
        return np.zeros((0,), dtype=np.int32)

    row = [0] * max_tokens
    if not tokens:
        return np.array(row, dtype=np.int32)

    mod = num_buckets - 1
    seen_buckets: set[int] = set()
    pos = 0
    _hash = fnv1a_32
    for tok in tokens:
        if not tok:
            continue
        bucket = (_hash(tok) % mod) + 1
        if bucket in seen_buckets:
            continue
        seen_buckets.add(bucket)
        row[pos] = bucket
        pos += 1
        if pos >= max_tokens:
            break
    return np.array(row, dtype=np.int32)


def hash_text_tokens(
    text: str,
    *,
    num_buckets: int,
    max_tokens: int,
    char_ngrams: tuple[int, ...] = (3, 4),
    include_words: bool = True,
) -> np.ndarray:
    """Hash ``text`` into a padded ``int32`` array of shape ``(max_tokens,)``.

    Extracts normalized lowercase word tokens (and short bigrams) plus bounded
    character n-grams with ``^word$`` boundary markers, maps each feature via
    32-bit FNV-1a into ``[1, num_buckets - 1]`` (reserving ``0`` for PAD),
    deduplicates bucket IDs while preserving order up to ``max_tokens``, and
    zero-pads the remainder.
    """
    if num_buckets < 2:
        raise ValueError(f"num_buckets must be >= 2 (got {num_buckets})")
    if max_tokens <= 0:
        return np.zeros((0,), dtype=np.int32)

    if not text:
        return np.zeros((max_tokens,), dtype=np.int32)

    row = _hash_text_to_row(
        text,
        mod=num_buckets - 1,
        max_tokens=max_tokens,
        char_ngrams=char_ngrams,
        include_words=include_words,
    )
    return np.array(row, dtype=np.int32)


def hash_text_batch(
    texts: Sequence[str],
    *,
    num_buckets: int,
    max_tokens: int,
    char_ngrams: tuple[int, ...] = (3, 4),
    include_words: bool = True,
) -> np.ndarray:
    """Hash a sequence of strings into a 2D ``int32`` array of shape ``(len(texts), max_tokens)``."""
    if num_buckets < 2:
        raise ValueError(f"num_buckets must be >= 2 (got {num_buckets})")
    if max_tokens <= 0:
        return np.zeros((len(texts), 0), dtype=np.int32)
    if not texts:
        return np.zeros((0, max_tokens), dtype=np.int32)

    mod = num_buckets - 1
    rows = [
        _hash_text_to_row(
            t,
            mod=mod,
            max_tokens=max_tokens,
            char_ngrams=char_ngrams,
            include_words=include_words,
        )
        for t in texts
    ]
    return np.array(rows, dtype=np.int32)
