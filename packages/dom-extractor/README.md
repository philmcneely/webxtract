# webxtract

Extract article text, titles, authors and publication dates from HTML. Experimental rich mode adds Markdown, cleaned HTML and structured media. The parser and v10.4 machine learning model run locally with zero runtime dependencies.

[Try the playground](https://webxtract.taekim.dev) · [Benchmarks](https://github.com/taehnkim/webxtract/blob/main/docs/benchmarks.md) · [Source](https://github.com/taehnkim/webxtract)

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

## License

MIT. See LICENSE and THIRD_PARTY_LICENSES.txt.
