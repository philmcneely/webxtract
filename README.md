<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/logo-dark.svg">
    <source media="(prefers-color-scheme: light)" srcset="docs/logo-light.svg">
    <img alt="Webxtract ML extractor for raw HTML" src="docs/logo-light.svg" width="420">
  </picture>
</p>

<p align="center">
  <strong>Extract title, authors, publication date, and clean article body from raw HTML in ~4.6 ms.</strong><br/>
  Zero runtime dependencies · No jsdom · No LLM · Runs in Node, Edge workers, and browsers.
</p>

<p align="center">
  <a href="https://webxtract.taekim.dev"><img src="https://img.shields.io/badge/demo-webxtract.taekim.dev-006fe6?style=flat-square" alt="Live demo"></a>
  <a href="https://www.npmjs.com/package/webxtract"><img src="https://img.shields.io/badge/npm-webxtract-cb3837?style=flat-square&logo=npm" alt="npm"></a>
  <a href="https://webxtract.taekim.dev/#benchmarks"><img src="https://img.shields.io/badge/benchmarks-accuracy%20%26%20speed-178c47?style=flat-square" alt="Benchmarks"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-72736b?style=flat-square" alt="MIT License"></a>
</p>

---

<p align="center">
  <a href="https://webxtract.taekim.dev">
    <img width="2132" height="1312" alt="Webxtract live browser playground highlighting extracted Title, Authors, Date, and Body boxes" src="https://github.com/user-attachments/assets/15a95bac-047c-491a-a8db-83a5a1abb607" />
  </a>
</p>

## Document mode on this branch

Use `await extract(html, { url, mode: 'document' })` to extract best-effort text, cleaned HTML and Markdown, including short pages that fail the article classifier. Read `content` for HTML. The result also includes `contentMarkdown`, `image`, `images`, `embeds`, `equations`, `codeBlocks` and `footnotes` from the result. Use the default mode for article indexing.

This JavaScript checkpoint requires a build from the branch. [See sample output, limitations and regression results](docs/document-mode.md).

## Why Webxtract?

- 130.3 KB for Node and 132.3 KB for browsers, gzipped including weights
- **Fast (`~4.6 ms` median)**: ~5.7× faster than Mozilla Readability + `jsdom`, with zero network calls and zero script execution.
- **Runs anywhere**: Node.js 20+, Cloudflare Workers / Edge runtimes, browsers (see [`site/`](site/)), and Python (unreleased).

---

## Quick Start

### JavaScript / TypeScript

```sh
npm install webxtract
```

**Input (`examples/article.html`)**

```html
<nav><a href="/">Home</a> <a href="/jobs">Careers</a></nav>
<article>
  <h1>Why we batched our writes</h1>
  <p class="byline">By <a rel="author" href="/authors/tae">Tae Kim</a></p>
  <time datetime="2026-05-04">May 4, 2026</time>
  <p>Our crawler used to write one row per request. Most of its time went into waiting for the database to reply.</p>
  <p>We grouped the rows into batches of 100. The same worker could now save a hundred articles in a single round trip.</p>
</article>
<footer><a href="/share">Post on LinkedIn</a></footer>
```

**Code**

```js
import { readFile } from 'node:fs/promises'
import { extract } from 'webxtract'

const html = await readFile('examples/article.html', 'utf8')
const article = await extract(html, {
  url: 'https://example.org/blog/batched-writes', // optional context; never fetched
})

console.log({
  title: article.title,
  authors: article.authors,
  publishedAt: article.publishedAt,
  bodyText: article.bodyText,
})
```

**Output**

```json
{
  "title": "Why we batched our writes",
  "authors": ["Tae Kim"],
  "publishedAt": "2026-05-04",
  "bodyText": "Our crawler used to write one row per request. Most of its time went into waiting for the database to reply.\n\nWe grouped the rows into batches of 100. The same worker could now save a hundred articles in a single round trip."
}
```

<details>
<summary>Full return shape &amp; batch extraction (<code>extractMany</code>)</summary>

```js
import { extractMany } from 'webxtract'

const { results } = await extractMany([html1, html2], { url: null })
// Each item is { status: 'ok', result } or { status: 'error', error: { code, message } }
```

Every `extract()` result includes:

| Field | Type | Description |
| --- | --- | --- |
| `isArticle` | `boolean` | Whether the HTML is an article page (vs. homepage/index) |
| `title` | `string \| null` | Cleaned article headline |
| `authors` | `string[]` | Deduplicated list of credited authors (`[]` when uncredited) |
| `publishedAt` | `string \| null` | Publication calendar date (`YYYY-MM-DD`) |
| `bodyText` | `string \| null` | Clean article prose with navigation and boilerplate stripped |
| `*Confidence` | `number` | Uncalibrated `[0, 1]` model scores (`titleConfidence`, `bylineConfidence`, `publishedAtConfidence`, `bodyConfidence`, `authorPresence`) |

</details>

---

### Python

```sh
pip install webxtract
```

**Code (`examples/extract.py`)**

```python
from pathlib import Path
from webxtract import extract

html = Path("examples/article.html").read_text(encoding="utf-8")
article = extract(html, url="https://example.org/blog/batched-writes")

print({
    "title": article.title,
    "authors": article.authors,
    "published_at": article.published_at,
    "body_text": article.body_text,
})
```

**Output**

```python
{
    "title": "Why we batched our writes",
    "authors": ["Tae Kim"],
    "published_at": "2026-05-04",
    "body_text": "Our crawler used to write one row per request...",
}
```

> Ships with the same `33.9 KB` quantized Tiny v9 weights (`tiny.bin`) bundled inside the wheel. Use `extract_many(htmls, workers=4)` for batch extraction. Missing bylines return `[]`; missing dates return `None`.

---

## Benchmarks

Evaluated blind on **500 held-out domains** (346 from WCXB + 154 from AndyTheFactory, one snapshot per unseen site, zero domain overlap):

| Extractor | Title | Author | Date | Body | **All Four** |
| --- | ---: | ---: | ---: | ---: | ---: |
| **Webxtract (Tiny v8 · 98 KB gz)** | **89.8%** | **76.2%** | **81.2%** | **88.6%** | **51.8%** |
| Trafilatura | 71.0% | 64.2% | 74.6% | 84.4% | 29.2% |
| Mozilla Readability | 71.2% | 62.0% | 63.4% | 83.8% | 28.4% |
| Newspaper4k | 78.2% | 52.4% | 70.2% | 79.8% | 24.6% |
| Extractus | 64.8% | 39.0% | 61.4% | 80.0% | 13.8% |

---

Run locally:

```sh
python3 -m http.server 4173 --directory site
# open http://localhost:4173
```

Or deploy `site/` directly to Vercel, Cloudflare Pages, or GitHub Pages as a static directory.

---

## How It Works

1. **Streaming HTML parse**: Tokenizes raw HTML into atomic text blocks and structural metadata (`JSON-LD`, OpenGraph, `<meta>`, `<time>`, landmarks) without constructing a browser DOM.
2. **Quantized tree inference**: Evaluates seven tiny gradient-boosted forests packed into a single `29.5 KB` binary (`tiny.bin`) — page classifier, title ranker, publication date selector, window-aware body classifier, two-pass author ranker, and page-level author presence gate.
3. **Structured output**: Reconstructs clean body prose and normalized metadata in ~4.6 ms with zero external runtime dependencies.

---

## Development

```sh
# Build Node + browser bundles and run JS tests (including the 150 KB gzip budget check)
cd packages/dom-extractor
npm install
npm run build
npm test

# Run the JS example
cd ../..
node examples/extract.mjs

# Run Python unit tests
uv sync --extra test
uv run pytest tests/extraction
```

## License

[MIT](LICENSE). Bundled parser attributions are listed in [`THIRD_PARTY_LICENSES.txt`](THIRD_PARTY_LICENSES.txt).
