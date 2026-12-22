# webxtract

A machine learning library that extracts title, authors, publication date, and clean article body directly from raw HTML.

[Live demo](https://webxtract.taekim.dev) · [Benchmarks](https://webxtract.taekim.dev/#benchmarks) · [How it works](https://webxtract.taekim.dev/#how-it-works) · [GitHub](https://github.com/taehnkim/webxtract)

- 130.3 KB gzipped for Node, including the streaming HTML parser and quantized model weights.
- **~4.7 ms median latency** — runs locally on CPU with no `jsdom`, no LLM, and no external API calls.
- Zero runtime dependencies. Document mode adds layout rules for discussions, code, math and footnotes.
- **Honest missing fields** — returns `authors: []` on uncredited articles and `publishedAt: null` when no publication date is present.

## Document mode on this branch

Build this checkout and use `await extract(html, { url, mode: 'document' })`. Read `content` for cleaned HTML, `contentMarkdown` for Markdown or access `images`, `embeds`, `equations`, `codeBlocks` and `footnotes` directly. Document mode can return content with `isArticle: false`. The default article filter is unchanged.

[See the example and regression benchmark](https://github.com/taehnkim/webxtract/blob/defuddle/docs/document-mode.md). This option is not in the npm 0.0.3 release.

## Installation

```sh
npm install webxtract
```

## Quick start

```js
import { extract } from 'webxtract'

const url = 'https://go.dev/blog/maps'
const html = await fetch(url).then(r => r.text())
const article = await extract(html, { url })

console.log(article)
```

Example output (abbreviated):

```json
{
  "isArticle": true,
  "title": "Go maps in action",
  "authors": ["Andrew Gerrand"],
  "publishedAt": "2013-02-06",
  "bodyText": "One of the most useful data structures in computer science is the hash table..."
}
```

## What it does

Given raw HTML containing navigation, headers, article prose, and footers:

```html
<nav>Home · Docs · Careers</nav>
<header>
  <h1>Why we batched our writes</h1>
  <p class="byline">By Tae Kim</p>
  <time datetime="2026-05-04">May 4, 2026</time>
</header>
<article>
  <p>Our crawler used to write one row at a time. Now it sends 500 rows in a single request.</p>
</article>
<footer>Share on LinkedIn</footer>
```

`webxtract` strips surrounding boilerplate and returns structured fields:

```json
{
  "isArticle": true,
  "title": "Why we batched our writes",
  "authors": ["Tae Kim"],
  "publishedAt": "2026-05-04",
  "bodyText": "Our crawler used to write one row at a time. Now it sends 500 rows in a single request."
}
```

## Batch extraction

```js
import { extractMany } from 'webxtract'

const batch = await extractMany(htmlPages)

for (const item of batch.results) {
  if (item.status === 'ok') {
    console.log(item.result.title)
  }
}
```

For multi-core parallel extraction in Node.js, import `extractMany` from `webxtract/batch`.

## Use cases

- Search engines and web crawlers
- Cleaning HTML before generating embeddings or RAG chunks
- RSS readers and article summarizers
- Structured metadata extraction in ETL pipelines

## How it works

Trained on 1,384 real HTML pages across 599 domains, including 777 reviewed engineering articles:

1. A streaming HTML tokenizer splits the page into text blocks without building a browser DOM.
2. Each block and candidate is scored on position, length, HTML tags, link density, metadata, and surrounding structure.
3. Quantized gradient-boosted decision trees predict the title, authors, publication date, and article body.
4. Selected blocks are assembled into a structured article object.

[Architecture details and benchmarks →](https://webxtract.taekim.dev/#how-it-works)

## Limitations

- Alpha release; extraction accuracy varies across websites and layouts.
- Requires Node.js 20+.
- Accepts raw HTML strings — fetching and JavaScript rendering are handled by the caller.
- Missing authors return `[]`; unknown publication dates return `null`.

## License

MIT
