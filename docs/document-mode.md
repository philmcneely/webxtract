# Document mode

See the [document cleanup report](document-cleanup.md) for the latest 760-page comparison, metadata checks, rendering changes and limitations.

This checkpoint adds a JavaScript option for extracting short pages, documentation, articles and discussion threads. It runs offline in Node and the browser. The published 0.0.3 package and Python API do not have this option.

```js
import { extract } from './dist/index.js'

const doc = await extract(
  '<article><p>Plot $x^2$.</p><img src="/curve.svg" alt="Curve"></article>',
  { mode: 'document', url: 'https://example.org/post' }
)
```

Selected fields from the built Node bundle

```json
{
  "isArticle": false,
  "bodyText": "Plot $x^2$.",
  "content": "<p>Plot <span class=\"math\">$x^2$</span>.</p>\n<p><img src=\"https://example.org/curve.svg\" alt=\"Curve\"></p>",
  "contentMarkdown": "Plot $x^2$.\n\n![Curve](https://example.org/curve.svg)",
  "image": "https://example.org/curve.svg",
  "images": [{ "src": "https://example.org/curve.svg", "alt": "Curve" }],
  "embeds": [],
  "equations": [{ "latex": "x^2", "display": false }],
  "codeBlocks": [],
  "footnotes": []
}
```

Use `extract(html, { url })` to keep the existing behavior for article indexing. Use `mode: 'document'` to get best-effort content even when `isArticle` is false. This works with the main module's `extractMany(htmls, options)` too. The separate worker-pool adapter remains article-only. The URL resolves relative links. The caller supplies HTML.

## How it works

Both modes use the existing streaming parser, decision trees and weights. Document mode keeps more input, including asides with footnote definitions and scripts containing TeX. It uses the model's selected paragraphs to set boundaries when enough prose is present. Short fragments and specialized layouts can use a structural root instead. Long prose articles can use the model's plain text when the two selections have similar lengths. Structured documents retain text from the document renderer. The HTML fragment is built from the selected Markdown, semantic tables, restricted diagrams and structured footnotes, with a restricted set of elements and attributes. Discussion handlers assemble messages in source order.

`isArticleConfidence` refers to the predicted class. `bodyBlockIds` and `bodyConfidence` describe the original model selection. Additional content such as resolved footnotes can appear outside those blocks.

| Field | Contents |
| --- | --- |
| `content` | Cleaned HTML fragment with semantic headings, lists, tables, source code, links, images, TeX spans and linked notes. Players become links. |
| `contentMarkdown` | Markdown with links, headings, lists, tables, quotes, callouts, code, math, references and images. |
| `image` | Lead image URL from social metadata, otherwise the first extracted image or null. |
| `images` | Inline image sources and alt text. Includes support for responsive and lazy sources. |
| `embeds` | Recognized video and social embeds with a source URL. |
| `codeBlocks` | Source and detected language. An empty language means unknown. |
| `equations` | TeX and a display flag. Original TeX is preferred. MathML and MathJax conversion is approximate. |
| `footnotes` | Numbered definitions with plain text and Markdown. |
| `author`, `published` | Comma-separated author names and a source publication string. The existing `authors` and `publishedAt` fields remain available for structured use. |
| `description`, `domain`, `site`, `language`, `favicon` | Descriptive metadata resolved from page tags and structured data. Missing string values are empty. |
| `schemaOrgData`, `metaTags` | Parsed JSON-LD entries, including flattened graphs, and meta tag records with name, property and content. |
| `wordCount`, `parseTime`, `extractorType` | Plain-text word count, elapsed extraction milliseconds excluding weight loading, and Webxtract's handler category. |

The result shares field names with Defuddle. Values, handling of missing data and the meaning of `extractorType` can differ. Defuddle's optional debugging, profiling and variable features are outside this API.

Treat page output as untrusted when rendering. Apply your application's HTML policy, including any restrictions on remote images. The extractor does not execute page scripts or fetch media. It can recover some streamed HTML already in the input. It cannot see content available only after client-side requests.

## Reproducing the regression check

From the repository root, use Node 22 or newer for the benchmark tools.

```sh
fixtures=$(mktemp -d)
git clone --depth 1 --branch 0.19.13 https://github.com/kepano/defuddle.git "$fixtures"
cd packages/dom-extractor
npm install
npm run build
npm test
npm run bench:defuddle -- "$fixtures"
```

The runner checks the [upstream revision](https://github.com/kepano/defuddle/tree/aabdc3156a69a45a14fce20b9e4d6c6f571dfb0d/tests) and requires a clean fixture directory. It uses every HTML input and the upstream URL rule. It compares text with the rendered Markdown after removing the JSON preamble. Marked is compiled into both bundles. Linkedom is used only by the benchmark. Neither Defuddle nor its test data is bundled.

| Measure | Result |
| --- | ---: |
| Default article mode, body passes | 113/250 |
| Bypassing the article gate alone, intermediate experiment | 177/250 |
| Document mode, plain text passes | 250/250 |
| Document mode, rendered Markdown text passes | 250/250 |
| Document mode, cleaned HTML text passes | 250/250 |
| Mean plain-text token F1 | 99.61% |
| Mean cleaned HTML text F1 | 99.48% |
| Lowest plain-text token F1 | 91.18% |
| Mean rendered-text token F1 | 99.85% |
| Exact Markdown body after trimming outer whitespace | 224/250 |
| Node and browser bundle output equality under Node excluding elapsed time | 250/250 |
| Dedicated footnote cases with matching definition counts | 29/29 |

A pass requires at least 0.90 F1 on lowercase, NFKC-normalized alphanumeric token counts. This penalizes missing and extra words, but ignores word order, punctuation, link destinations and most formatting. The score excludes metadata. Raw Markdown equality is a separate diagnostic. The benchmark checks body text even when the classifier returns false, since document mode explicitly supports non-articles.

These are development fixtures generated by Defuddle and used during iteration. They measure compatibility. Independent accuracy requires a separate evaluation. The comparison does not cover Defuddle's unit tests, HTML snapshots, or every metadata field. No model retraining was needed.

## Article regressions and size

| Passes on 650 development pages | Default article | Earlier document | Current document |
| --- | ---: | ---: | ---: |
| Title | 596 | 598 | 598 |
| Author | 537 | 542 | 542 |
| Date | 548 | 553 | 553 |
| Plain body | 598 | 591 | 604 |
| All four | 400 | 396 | 407 |

Compared with the earlier document checkpoint at `19bb028`, 13 pages gained a body pass and none lost one. No other field lost a pass. The default mode's four outputs and rejection decisions matched the 0.0.3 baseline across these pages.

Minified JavaScript and unchanged weights total 137,237 bytes gzipped for Node and 139,201 for browsers. Each file was gzipped separately at level 9. The totals exclude test dependencies and the worker adapter. The build enforces 150,000 bytes per target.

## Earlier publisher-feed comparison at `6dee565`

The reference set was locked before scoring. It contains 73 articles from 16 publishers. We used publisher RSS or Atom content to label the saved HTML independently of either extractor. Of 177 candidates at lock time, 84 had downloaded HTML and 11 of those failed the source agreement filters. The filters required at least 100 reference words, 85% reference token coverage and 65% title coverage in the saved page text. We checked page hashes against the V9 training, validation, challenge, holdout, development and Defuddle sets. Publisher domains may recur. No training or tuning used the results.

| Matches against feed labels | Webxtract document | Defuddle 0.19.13 |
| --- | ---: | ---: |
| Title | 73 | 72 |
| Author | 50 | 59 |
| Date | 67 | 63 |
| Body using Webxtract plain text and Defuddle HTML text | 70 | 67 |
| Body using HTML text for both | 65 | 67 |
| All four using Webxtract plain text and Defuddle HTML text | 46 | 47 |
| Median extraction time | 7.26 ms | 59.74 ms |

The article scorer uses the existing 0.90 token F1 threshold for title and body, normalized author sets and calendar dates. Defuddle ran offline with asynchronous fetching disabled. Both engines took the same HTML strings. Measurements used warm Node 26.4 on an Apple M4 Pro, excluding file reads and network access. The two APIs return different forms of content. The HTML comparison uses the same text projection for both. All five additional Webxtract HTML misses came from one publisher. The sample is small and favors sites with accessible full feeds.

### Separate byline review

All original feed rows named an author. After examining the predictions, we checked the saved HTML for byline evidence and revised 18 references separately. Some feeds supplied a publisher instead of a writer, omitted coauthors or supplied a site-wide author absent from the page. On these reviewed labels Webxtract matched 65 authors and Defuddle matched 53. All-four matches were 57 and 46 respectively using Webxtract plain text. Four reviewed pages had no visible byline, all from one site. This review was unblinded and cannot establish general performance on uncredited pages.

The private manifest SHA-256 is `50c63825cd8559beba6328cbaaead3034dd19dc59d384b3bda0234c09c7aea2c`. The raw pages and per-page labels are kept outside this repository.
