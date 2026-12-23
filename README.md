<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/logo-dark.svg">
    <source media="(prefers-color-scheme: light)" srcset="docs/logo-light.svg">
    <img alt="Webxtract ML extractor for raw HTML" src="docs/logo-light.svg" width="420">
  </picture>
</p>

<p align="center">
  <strong>Extract article metadata, text and Markdown from raw HTML.</strong><br/>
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

Webxtract v0.0.4 is available for JavaScript and TypeScript. Python support is unreleased.

Install the [v0.0.4 GitHub release](https://github.com/taehnkim/webxtract/releases/tag/v0.0.4) with npm.

```sh
npm install https://github.com/taehnkim/webxtract/releases/download/v0.0.4/webxtract-0.0.4.tgz
```

Use ES modules with Node.js 20+ or a browser bundler that supports the browser export condition, top-level await and `DecompressionStream`.

## Quick start

```js
import { extract } from 'webxtract'

const html = `<article>
  <h1>Why we batched our writes</h1>
  <a rel="author">Tae Kim</a>
  <time datetime="2026-05-04">May 4, 2026</time>
  <p>Our crawler used to write one row per request. Most of its time went into waiting for the database to reply.</p>
  <p>We grouped the rows into batches of <strong>100</strong>. Each worker could now save a hundred articles in a single round trip.</p>
</article>`

const article = await extract(html)
console.log(article.title)       // "Why we batched our writes"
console.log(article.authors)     // ["Tae Kim"]
console.log(article.publishedAt) // "2026-05-04"
console.log(article.bodyText)
```

Pass the HTML string directly. If you know the source URL, use `extract(html, { url })` to resolve relative links and supply metadata hints. Webxtract runs locally without fetching the page or executing its scripts. Input must be nonempty HTML up to 10 MiB.

## Choose a mode

| Mode | Best for | What you get |
| --- | --- | --- |
| `text` (default) | Indexing articles and processing large batches | Article detection, metadata, confidence scores and plain `bodyText` |
| `rich` (experimental) | Converting pages to Markdown or HTML, including documentation and discussions | The same fields plus `markdown`, `html` and structured media |

`extract(html)` is equivalent to `extract(html, { mode: 'text' })`. Check `isArticle` before indexing. Missing authors return `[]`. Missing titles, dates and body text return `null`.

### Markdown and HTML

Using the same HTML from the quick start, switch to rich mode to preserve formatting.

```js
const page = await extract(html, { mode: 'rich' })

console.log(page.markdown) // Includes **100**
console.log(page.html)     // Includes <strong>100</strong>
console.log(page.bodyText) // Plain text in both modes
```

Rich mode attempts extraction even when `isArticle` is false. It selects a region of the page for rendering, so `bodyText` can differ between modes. It can miss endnotes or include unrelated replies. Sanitize untrusted HTML, links and Markdown before rendering.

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

const rows = await parallel([{ html, url: 'https://example.org/blog/batched-writes' }], { workers: 4, mode: 'text' })
for (const row of rows) {
  if ('result' in row) console.log(row.result.bodyText)
  else console.error(row.error)
}
```

## Performance

On 710 held-out pages from 270 publisher groups, median extraction time was 4.23 ms in text mode and 7.19 ms in rich mode. These measurements exclude downloading the HTML. Timing varies with input and hardware.

Both modes share one bundle per runtime. At gzip level 9, the Node bundle is 92.2 KB and the browser bundle is 93.8 KB.

[Full results and scoring](https://github.com/taehnkim/webxtract/blob/main/docs/benchmarks.md) · [Rich mode details](https://github.com/taehnkim/webxtract/blob/main/docs/document-mode.md)

## Development

Run the JavaScript tests from the repository root.

```sh
cd packages/dom-extractor
npm install
npm run build
npm test
```

Public checkouts use the compiled Node and browser bundles. To run the playground locally, start `node site/dev-server.mjs` from the repository root and open [localhost:4173](http://localhost:4173).

## License

[MIT](LICENSE). Bundled parser attributions are listed in [`THIRD_PARTY_LICENSES.txt`](THIRD_PARTY_LICENSES.txt).
