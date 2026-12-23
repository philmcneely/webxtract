# webxtract

Extract article titles, authors, publication dates and body text from raw HTML. Use experimental rich mode for Markdown, cleaned HTML and structured media. The parser and model run locally with zero runtime dependencies.

[Try the playground](https://webxtract.taekim.dev) · [Benchmarks](https://github.com/taehnkim/webxtract/blob/main/docs/benchmarks.md) · [Source](https://github.com/taehnkim/webxtract)

## Install

```sh
npm install webxtract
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

## License

MIT. See LICENSE and THIRD_PARTY_LICENSES.txt.
