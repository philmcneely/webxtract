<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/logo-dark.svg">
    <source media="(prefers-color-scheme: light)" srcset="docs/logo-light.svg">
    <img alt="Webxtract ML extractor for raw HTML" src="docs/logo-light.svg" width="420">
  </picture>
</p>

<p align="center">
  <strong>Extract title, authors, publication date, and body text and Markdown from raw HTML.</strong><br/>
  JavaScript · Zero runtime dependencies · Node and browser bundles under 100 KB gzipped.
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

## Install

```sh
npm install webxtract
```

Use ES modules with Node.js 20+ or a browser bundler that supports the browser export condition, top-level await and DecompressionStream.

## Extract text

```js
import { extract } from 'webxtract'

const url = 'https://go.dev/blog/maps'
const response = await fetch(url)
if (!response.ok) throw new Error(response.statusText)
const html = await response.text()

const article = await extract(html, { url })
console.log(article.title, article.authors, article.publishedAt)
console.log(article.bodyText)
```

Supply the HTML string yourself. The optional URL resolves relative links and provides metadata hints. Webxtract makes no network requests and does not run page scripts. Input must be nonempty HTML up to 10 MiB.

The default `mode: 'text'` keeps the article filter and return shape from 0.0.3. Check `isArticle` before indexing. Missing authors return `[]`. Missing title, date and body return `null`. Dates use `YYYY-MM-DD` when the full day is available. Results include field confidences, `bodyBlockIds`, `publishedAtRaw` and `modelVersion`. Model predictions may differ between releases.

## Extract Markdown and HTML

```js
const page = await extract(html, { url, mode: 'rich' })

console.log(page.markdown, page.html, page.bodyText)
console.log(page.images, page.embeds, page.codeBlocks, page.footnotes)
```

Rich mode is experimental. It attempts extraction even when `isArticle` is false, including short pages, discussions and documentation. It selects and renders a content region, so its `bodyText` can differ from text mode. It can miss endnotes or include unrelated replies. Treat extracted HTML, links and Markdown as untrusted input and sanitize before rendering.

| Field | Rich output |
| --- | --- |
| `markdown`, `html` | Markdown and a cleaned HTML fragment |
| `image`, `images`, `embeds` | Lead image URL, images with alt text and embedded media links |
| `codeBlocks`, `equations`, `footnotes`, `charts` | Structured content when present |
| `site`, `domain`, `language`, `description`, `favicon` | Page metadata |
| `schemaOrgData`, `metaTags` | Source metadata |
| `wordCount`, `parseTime`, `extractorType` | Word count, elapsed milliseconds and detected content type |

TypeScript selects `RichResult` for a literal `mode: 'rich'` and `ExtractionResult` by default. Use `as const` for a shared options object. The optional `webxtract/schema.json` describes individual results.

## Batch extraction

```js
import { extractMany } from 'webxtract'

const batch = await extractMany([html, '<main>Another page</main>'], { mode: 'rich' })
for (const item of batch.results) {
  if (item.status === 'ok') console.log(item.result.markdown)
  else console.error(item.error.code, item.error.message)
}
```

The main batch API preserves order and returns `modelVersion` once per batch. For CPU parallelism in Node, use the separate worker pool with per-page URLs.

```js
import { extractMany as parallel } from 'webxtract/batch'

const rows = await parallel([{ html, url }], { workers: 4, mode: 'text' })
for (const row of rows) {
  if ('result' in row) console.log(row.result.bodyText)
  else console.error(row.error)
}
```

## Performance

On 710 held-out pages from 270 publisher groups, the v10.4 checkpoint had median extraction times of 4.23 ms in text mode and 7.19 ms in rich mode. Downloads were excluded. Results depend on input and hardware. Each entry includes both modes. With gzip level 9, Node is 92,187 bytes and the browser is 93,775 bytes. These figures are per runtime, not the entire npm archive.

[Full results and scoring](https://github.com/taehnkim/webxtract/blob/main/docs/benchmarks.md) · [Rich mode details](https://github.com/taehnkim/webxtract/blob/main/docs/document-mode.md)

## Python (separate v9 runtime)

```sh
pip install webxtract
```

Example from `examples/extract.py`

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

Sample output

```python
{
    "title": "Why we batched our writes",
    "authors": ["Tae Kim"],
    "published_at": "2026-05-04",
    "body_text": "Our crawler used to write one row per request...",
}
```

> Ships with `33.9 KB` quantized Tiny v9 weights (`tiny.bin`) bundled inside the wheel. Use `extract_many(htmls, workers=4)` for batch extraction. Missing bylines return `[]`. Missing dates return `None`.

---

## Development

From `packages/dom-extractor`, run `npm install`, `npm run build`, then `npm test`. Public checkouts use the compiled Node and browser models. [Model development](packages/dom-extractor/research/v10/README.md) describes rebuilding the inference bundles. From the repository root, run `node site/dev-server.mjs` and open http://localhost:4173 for the playground. Run Python tests with `uv run --extra test pytest tests/extraction`.

## License

[MIT](LICENSE). Bundled parser attributions are listed in [`THIRD_PARTY_LICENSES.txt`](THIRD_PARTY_LICENSES.txt).
