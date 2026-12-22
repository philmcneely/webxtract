# Document mode

Use this mode for offline extraction of short pages, documentation, discussion threads and full articles in Node or a browser. The option is available on the JavaScript `defuddle` branch.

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
  "charts": [],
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
| `charts` | SVG charts with explicit numeric accessibility labels. Entries contain `title`, `axes`, `series` and source strings in `points`, including alternate views already in the page. |
| `codeBlocks` | Source and detected language. An empty language means unknown. |
| `equations` | TeX and a display flag. Original TeX is preferred. MathML and MathJax conversion is approximate. |
| `footnotes` | Numbered definitions with plain text and Markdown. |
| `author`, `published` | Comma-separated author names and a source publication string. The existing `authors` and `publishedAt` fields remain available for structured use. |
| `description`, `domain`, `site`, `language`, `favicon` | Descriptive metadata resolved from page tags and structured data. Missing string values are empty. |
| `schemaOrgData`, `metaTags` | Parsed JSON-LD entries, including flattened graphs, and meta tag records with name, property and content. |
| `wordCount`, `parseTime`, `extractorType` | Plain-text word count, elapsed extraction milliseconds excluding weight loading, and Webxtract's handler category. |

The result shares field names with Defuddle. Values, handling of missing data and the meaning of `extractorType` can differ. Defuddle's optional debugging, profiling and variable features are outside this API.

In document mode, names can include a publisher-provided handle or alternate spelling. The extractor can recover a uniquely corroborated candidate below the usual individual threshold. The returned confidence for that name remains the original model score.

Treat page output as untrusted when rendering. Apply your application's HTML policy, including any restrictions on remote images. The extractor does not execute page scripts or fetch media. It can recover some streamed HTML already in the input. It cannot see content available only after client-side requests.

## Reading charts and tables

Use the body for the active chart view. Read `doc.charts` if you also need alternate panels included in the source. Each point is the original label string. The extractor does not estimate values from pixel positions, run scripts or open tooltips. When prose selection skips a pricing grid, document mode also looks for comparison tables in linked offer panels. The HTML projection preserves table headers, cell spans and captions. When a table uses a decorative symbol paired with a screen-reader label, the label supplies the cell value. Ordinary numeric cells and unlabelled dashes stay intact.

## Diagrams, equations and replies

For small standalone SVG diagrams, the renderer resolves common utility colors at shades 400, 500 and 600. It uses the light color when a page supplies a light and dark pair. A custom palette can look different offline. The HTML projection carries over an accessible label from a surrounding image wrapper when available.

When original TeX is unavailable, the MathML converter keeps empty operand positions. For example, an empty subscript followed by a superscript of 2 yields `x^{2}`. Matrix cells retain their column positions. Fenced expressions support custom delimiters and separators.

In X threads, a quoted post keeps its own attribution, timestamp and media. Repeated copies of a post with the same status ID appear once. Replies with identical text and distinct IDs remain separate. Without an ID, the fallback compares author, timestamp and text.

## Choosing an output for reuse

Use `codeBlocks` to copy code. The Markdown preview can expand leading indentation tabs to four-column stops for common brace-delimited languages. Tabs inside lines, unlabeled snippets and languages such as Make and Python keep their literal tabs. The HTML projection and structured code retain the original indentation.

The Markdown projection simplifies X profile links that repeat the handle, and displays the date of a clickable quote card as text. Use `content` for the full links. Note attachments come from the image grid adjacent to the selected note or its wrapper. A recommendation elsewhere on the page cannot establish that the selected note has an attachment.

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

Append `--diff-markdown` to print the first differing text for each mismatch. Add `--strict-markdown` to require exact agreement. The strict check currently fails on 12 fixtures.

The runner checks the [upstream revision](https://github.com/kepano/defuddle/tree/aabdc3156a69a45a14fce20b9e4d6c6f571dfb0d/tests) and requires a clean fixture directory. It uses every HTML input and the upstream URL rule. It compares text with the rendered Markdown after removing the JSON preamble. Marked is compiled into both bundles. Linkedom is used only by the benchmark. Neither Defuddle nor its test data is bundled.

| Measure | Result |
| --- | ---: |
| Default article mode, body passes | 113/250 |
| Bypassing the article gate alone, intermediate experiment | 177/250 |
| Document mode, plain text passes | 250/250 |
| Document mode, rendered Markdown text passes | 250/250 |
| Document mode, cleaned HTML text passes | 250/250 |
| Mean plain-text token F1 | 99.71% |
| Mean cleaned HTML text F1 | 99.59% |
| Lowest plain-text token F1 | 91.18% |
| Mean rendered-text token F1 | 99.96% |
| Exact Markdown body after trimming outer whitespace | 238/250 |
| Node and browser bundle output equality under Node excluding elapsed time | 250/250 |
| Dedicated footnote cases with matching definition counts | 29/29 |

A pass requires at least 0.90 F1 on lowercase, NFKC-normalized alphanumeric token counts. This penalizes missing and extra words, but ignores word order, punctuation, link destinations and most formatting. The score excludes metadata. Raw Markdown equality is a separate diagnostic. The benchmark checks body text even when the classifier returns false, since document mode explicitly supports non-articles.

These are development fixtures generated by Defuddle and used during iteration. They measure compatibility. Independent accuracy requires a separate evaluation. The comparison does not cover Defuddle's unit tests, HTML snapshots, or every metadata field. No model retraining was needed.

### Why 12 Markdown outputs still differ

The list and code example on the Obsidian page and the quoted X conversation now match. The previous 236 exact matches also pass. The runner still compares the complete Markdown after trimming the outer whitespace. It has no exception list.

Six of the remaining pages have identical rendered word counts for every token. Links, media and whitespace can still differ.

| Page | What differs |
| --- | --- |
| Embedded videos | Markdown uses an embed link for Vimeo. The HTML output contains a clickable link. The reference includes an active iframe. |
| Lazy images | Webxtract prefers full images to low-resolution previews and leaves an unlabeled command without an inferred code language. |
| Substack app | The selected note has an attached image. Webxtract includes it. |
| Figma | Webxtract selects the full image URL. The reference embeds a base64 preview. The repeated author portrait is now excluded. |
| X article | The outputs differ in blank lines and the image size parameter. Webxtract rewrites sizes only on the platform's media host. |
| KaTeX comparison | After deduplicating the author and date, only leading spaces before formulas differ. |

The other six differ in rendered tokens as well.

| Page | What differs |
| --- | --- |
| Xanadu | The final illustration is restored. Image descriptions remain alt text where no caption exists. A book card, quoted post and inline spacing also differ. |
| Wikipedia references | Webxtract keeps an additional paragraph that cites an earlier note again. The definition appears once. |
| LessWrong | Webxtract preserves word fragments around emphasis and literal text within code. The gap following the note is restored. |
| SVG issue | Webxtract retains a single-variable inline equation omitted by the reference. |
| KaTeX paper | The download link is retained. A rendering timer is absent and equation spacing differs. |
| MathJax | The converter respects inline and display markup and reconstructs TeX from presentation markup. Delimiters, text spacing and display choices differ. |

Use `--diff-markdown` to inspect the first differing fragment on each page. The `--strict-markdown` check still exits with status 1.

## Bundle size

Minified JavaScript and weights total 144,134 bytes gzipped for Node and 145,751 for browsers. Each file was gzipped separately at level 9. The totals exclude test dependencies and the worker adapter. The test suite enforces 150,000 bytes per target.

[Earlier development and publisher comparisons](https://github.com/taehnkim/webxtract/blob/308cb022ca2a4f5e740d85c6cb66e901ee110cc1/docs/document-mode.md#article-regressions-and-size) describe a previous build.
