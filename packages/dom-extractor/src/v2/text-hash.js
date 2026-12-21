/**
 * Bit-exact UTF-8 FNV-1a feature hashing matching `eng_universe/extraction/v2/text_hash.py`.
 * Bucket 0 is reserved for PAD; all hashed tokens map into [1, numBuckets - 1].
 */

const FNV1A_32_OFFSET_BASIS = 0x811c9dc5;
const FNV1A_32_PRIME = 0x01000193;
const UTF8 = new TextEncoder();
const ASCII_ONLY_RE = /^[\x00-\x7f]*$/;
const ASCII_WORD_RE = /[a-z0-9]+/g;
const UNICODE_WORD_RE = /[\p{L}\p{N}]+/gu;

const hashCache = new Map();

export function fnv1a32(text) {
  const cached = hashCache.get(text);
  if (cached !== undefined) return cached;
  const bytes = UTF8.encode(text);
  let h = FNV1A_32_OFFSET_BASIS;
  for (let i = 0; i < bytes.length; i += 1) {
    h ^= bytes[i];
    h = Math.imul(h, FNV1A_32_PRIME) >>> 0;
  }
  if (hashCache.size > 32768) hashCache.clear();
  hashCache.set(text, h);
  return h;
}

export function bucketToken(token, numBuckets) {
  return (fnv1a32(token) % (numBuckets - 1)) + 1;
}

function hashTextRow(text, mod, maxTokens, charNgrams, includeWords, maxNgramWords = 6) {
  const row = new Int32Array(maxTokens);
  if (!text) return row;

  const charLimit = maxTokens <= 16 ? 1024 : maxTokens * 64;
  const slice = text.length > charLimit ? text.slice(0, charLimit) : text;
  const words = ASCII_ONLY_RE.test(slice)
    ? (slice.toLowerCase().match(ASCII_WORD_RE) ?? [])
    : (slice.normalize("NFKC").toLowerCase().match(UNICODE_WORD_RE) ?? []);
  if (words.length === 0) return row;

  const seen = new Set();
  let pos = 0;

  if (includeWords) {
    for (let i = 0; i < words.length; i += 1) {
      const b = (fnv1a32("w:" + words[i]) % mod) + 1;
      if (!seen.has(b)) {
        seen.add(b);
        row[pos++] = b;
        if (pos >= maxTokens) return row;
      }
    }
    if (words.length >= 2) {
      const cap = words.length > 4 ? 3 : words.length - 1;
      for (let i = 0; i < cap; i += 1) {
        const b = (fnv1a32(`b:${words[i]}_${words[i + 1]}`) % mod) + 1;
        if (!seen.has(b)) {
          seen.add(b);
          row[pos++] = b;
          if (pos >= maxTokens) return row;
        }
      }
    }
  }

  if (charNgrams.length > 0 && pos < maxTokens) {
    const lim = Math.min(words.length, maxNgramWords);
    const padded = new Array(lim);
    for (let i = 0; i < lim; i += 1) padded[i] = `^${words[i]}$`;

    for (let ni = 0; ni < charNgrams.length; ni += 1) {
      const n = charNgrams[ni];
      if (n <= 0) continue;
      const pfx = `c${n}:`;
      const interiors = [];
      for (let wi = 0; wi < padded.length; wi += 1) {
        const pw = padded[wi];
        const plen = pw.length;
        if (plen < n) continue;
        let b = (fnv1a32(pfx + pw.slice(0, n)) % mod) + 1;
        if (!seen.has(b)) {
          seen.add(b);
          row[pos++] = b;
          if (pos >= maxTokens) return row;
        }
        if (plen > n) {
          b = (fnv1a32(pfx + pw.slice(plen - n)) % mod) + 1;
          if (!seen.has(b)) {
            seen.add(b);
            row[pos++] = b;
            if (pos >= maxTokens) return row;
          }
        }
        if (plen > n + 1) {
          const lst = [];
          for (let j = 1; j < plen - n; j += 1) lst.push(pw.slice(j, j + n));
          interiors.push(lst);
        }
      }
      if (interiors.length > 0) {
        let maxLen = 0;
        for (let k = 0; k < interiors.length; k += 1) {
          if (interiors[k].length > maxLen) maxLen = interiors[k].length;
        }
        for (let idx = 0; idx < maxLen; idx += 1) {
          for (let k = 0; k < interiors.length; k += 1) {
            if (idx < interiors[k].length) {
              const b = (fnv1a32(pfx + interiors[k][idx]) % mod) + 1;
              if (!seen.has(b)) {
                seen.add(b);
                row[pos++] = b;
                if (pos >= maxTokens) return row;
              }
            }
          }
        }
      }
    }
  }
  return row;
}

export function hashTextBatch(
  texts,
  { numBuckets, maxTokens, charNgrams = [3, 4], includeWords = true }
) {
  const mod = numBuckets - 1;
  const out = new Int32Array(texts.length * maxTokens);
  for (let i = 0; i < texts.length; i += 1) {
    const row = hashTextRow(texts[i] || "", mod, maxTokens, charNgrams, includeWords);
    out.set(row, i * maxTokens);
  }
  return out;
}
