# @taehnkim/webxtract

[Live Demo](https://webxtract.taekim.dev) · [Benchmarks](https://webxtract.taekim.dev/#benchmarks) · [GitHub](https://github.com/taehnkim/webxtract)

Alpha for Node.js 20+. Extract a title, authors, publication date and body from an HTML string. The parser and trained weights ship together and run locally. No runtime dependencies.

```sh
npm install @taehnkim/webxtract
```

```js
import { extract } from "@taehnkim/webxtract";

const article = await extract(html, { url });
console.log(article.title, article.authors, article.publishedAt, article.bodyText);
```

The optional URL supplies context. Fetch or render the HTML before calling the extractor. The library does not execute page scripts. Check `isArticle` and expect missing values on some pages. A missing byline returns an empty array. Dates without a known day can return null.
