# Webxtract

A 99 KB machine learning library for extracting articles from HTML.

[Live demo](https://webxtract.taekim.dev) · [Benchmarks](https://webxtract.taekim.dev/#benchmarks) · [How it works](https://webxtract.taekim.dev/#how-it-works) · [GitHub](https://github.com/taehnkim/webxtract)

I originally built Webxtract for an engineering blog search engine that needed to parse thousands of articles across hundreds of different websites.

I wanted something small, fast, and accurate enough to run locally without maintaining extraction rules for every website.

The result is a tiny machine learning model that extracts titles, authors, publication dates, and article bodies directly from raw HTML.

- Under 99 KB gzipped, including the HTML parser and trained weights.
- ~4.7 ms median extraction time in benchmarks.
- Zero runtime dependencies.
- No LLM, API keys, or external services.
- Runs entirely on CPU.

## Installation

```sh
npm install @taehnkim/webxtract
```

## Quick start

```js
import { extract } from '@taehnkim/webxtract'

const url = 'https://go.dev/blog/maps'
const html = await fetch(url).then(r => r.text())
const article = await extract(html, { url })

console.log(article)
```

Example output, abbreviated:

```json
{
  "isArticle": true,
  "title": "Go maps in action",
  "authors": ["Andrew Gerrand"],
  "publishedAt": "2013-02-06",
  "bodyText": "One of the most useful data structures in computer science is the hash table..."
}
```

## What does it actually do?

Imagine you're crawling a website and receive the following HTML.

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

Webxtract identifies the article, removes the surrounding boilerplate, and returns structured data.

```json
{
  "isArticle": true,
  "title": "Why we batched our writes",
  "authors": ["Tae Kim"],
  "publishedAt": "2026-05-04",
  "bodyText": "Our crawler used to write one row at a time. Now it sends 500 rows in a single request."
}
```

No CSS selectors or site-specific configuration required.

## Use cases

- Building search engines and web crawlers.
- Cleaning HTML before generating embeddings.
- Preparing documents for RAG pipelines.
- Building RSS readers and article summarizers.
- Extracting structured metadata for ETL pipelines.

## Extracting multiple articles

```js
import { extractMany } from '@taehnkim/webxtract'

const batch = await extractMany(htmlPages)

for (const item of batch.results) {
  if (item.status === 'ok') {
    console.log(item.result.title)
  }
}
```

## How it works

I trained Webxtract on 1,384 real HTML pages across 599 domains, including 777 engineering articles with reviewed annotations.

1. A streaming HTML tokenizer splits each page into small blocks of text.
2. Webxtract measures each block's position, length, HTML tags, and surrounding structure.
3. Tiny, quantized decision tree models predict which blocks contain the title, authors, publication date, and article body.
4. Selected blocks are assembled into a structured article.

The entire trained model weighs approximately 34 KB uncompressed.

[Explore the architecture and benchmarks →](https://webxtract.taekim.dev/#how-it-works)

## Limitations

- Webxtract is experimental.
- Requires Node.js 20+ for this npm package.
- Accepts HTML strings. Fetching and JavaScript rendering are your responsibility.
- Missing authors return `[]`. Unknown publication dates return `null`.
- Extraction accuracy varies across websites and layouts.

## License

MIT
