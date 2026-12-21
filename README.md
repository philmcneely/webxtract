<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/logo-dark.svg">
    <source media="(prefers-color-scheme: light)" srcset="docs/logo-light.svg">
    <img alt="webxtract — 98KB ML extractor for raw HTML" src="docs/logo-light.svg" width="420">
  </picture>
</p>

<p align="center">
  <strong>Extract title, authors, publication date, and clean article body from raw HTML in ~4.6 ms.</strong><br/>
  Zero runtime dependencies · No jsdom · No LLM · Runs in Node, Edge workers, and browsers.
</p>

<p align="center">
  <a href="https://www.npmjs.com/package/@taehnkim/webxtract"><img src="https://img.shields.io/badge/npm-%40taehnkim%2Fwebxtract-006fe6?style=flat-square&logo=npm" alt="npm"></a>
  <img src="https://img.shields.io/badge/gzip-98.8%20KB-178c47?style=flat-square" alt="98.8 KB gzipped">
  <img src="https://img.shields.io/badge/latency-~4.6%20ms-32332f?style=flat-square" alt="~4.6 ms median latency">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-72736b?style=flat-square" alt="MIT License"></a>
</p>

---

<p align="center">
  <img width="2674" height="1506" alt="Webxtract live browser playground highlighting extracted Title, Authors, Date, and Body boxes" src="https://github.com/user-attachments/assets/6e877958-6d75-4a09-97a5-369753dc3319" />
</p>

## Why Webxtract?

- **Tiny footprint (`98.8 KB` gzipped)**: A zero-DOM streaming HTML parser plus `29.5 KB` of quantized gradient-boosted decision trees (`tiny.bin`).
- **Fast (`~4.6 ms` median)**: ~5.7× faster than Mozilla Readability + `jsdom`, with zero network calls and zero script execution.
- **Handles missing authors honestly**: Predicts a clean `authors: []` array on uncredited posts instead of hallucinating site names, dates, or CMS slugs.
- **Runs anywhere**: Node.js 20+, Cloudflare Workers / Edge runtimes, browsers (see [`site/`](site/)), and Python.

---

## Quick Start

### JavaScript / TypeScript

```sh
npm install @taehnkim/webxtract
```

> Package publication to [npmjs.com/package/@taehnkim/webxtract](https://www.npmjs.com/package/@taehnkim/webxtract) is coming shortly. Until published, run directly from this repository with `node examples/extract.mjs`.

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
import { extract } from '@taehnkim/webxtract'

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
import { extractMany } from '@taehnkim/webxtract'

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
uv sync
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

> Pass a local V2 checkpoint via `WEBXTRACT_CHECKPOINT=/path/to/bundle.npz` or `extract(html, bundle_path=...)`. Missing bylines return `[]`; missing dates return `None`.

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

<p align="center">
  <img src="docs/benchmark.png" alt="Webxtract Tiny v8 blind benchmark across 500 held-out domains" width="860">
</p>

<sub>Title and body require token-multiset F1 ≥ 0.90; authors require an exact normalized name set; dates compare exact calendar days (`YYYY-MM-DD`). All four must pass on the same page.</sub>

---

## Interactive Website (`/site`)

[`site/`](site/) is a zero-build static web app that runs Webxtract **100% client-side in the browser**. Paste or upload any `.html` file to inspect highlighted **Title**, **Author**, **Date**, and **Body** boxes and click any metadata card to scroll directly to it.

<p align="center">
  <img src="docs/site-preview.png" alt="Webxtract site hero showing code snippet and before/after HTML extraction" width="860">
</p>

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
# Build Node + browser bundles and run JS tests (including the <100 KB gzip budget check)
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
