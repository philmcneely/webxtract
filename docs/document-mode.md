# Experimental rich extraction

Request Markdown or HTML for offline extraction of short pages, documentation, discussion threads and full articles in Node or a browser. These examples use webxtract 0.0.5 for JavaScript.

```js
import { extract } from 'webxtract'

const doc = await extract(
  '<article><p>Plot $x^2$.</p><img src="/curve.svg" alt="Curve"></article>',
  { formats: ['text', 'markdown', 'html'], url: 'https://example.org/post' }
)
```

Selected fields from the built Node bundle

```json
{
  "isArticle": false,
  "bodyText": "Plot $x^2$.",
  "html": "<p>Plot <span class=\"math\">$x^2$</span>.</p>\n<p><img src=\"https://example.org/curve.svg\" alt=\"Curve\"></p>",
  "markdown": "Plot $x^2$.\n\n![Curve](https://example.org/curve.svg)",
  "image": "https://example.org/curve.svg",
  "images": [{ "src": "https://example.org/curve.svg", "alt": "Curve" }],
  "embeds": [],
  "charts": [],
  "equations": [{ "latex": "x^2", "display": false }],
  "codeBlocks": [],
  "footnotes": []
}
```

Use `extract(html, { url })` to keep the existing behavior for article indexing. Use `formats: ['markdown']` or `formats: ['html']` to get best-effort content even when `isArticle` is false. This works with the main module's `extractMany(htmls, options)` too. The Node worker pool also accepts the same formats. The URL resolves relative links. The caller supplies HTML.

## How it works

All formats use the existing streaming parser, decision trees and weights. Experimental rich extraction keeps more input, including asides with footnote definitions and scripts containing TeX. It uses the model's selected paragraphs to set boundaries when enough prose is present. Short fragments and specialized layouts can use a structural root instead. Only requested body fields are returned. Rich extraction derives plain text for word counts and uses Markdown internally to construct HTML. It skips HTML rendering when HTML is omitted. The HTML fragment is built from the selected Markdown, semantic tables, restricted diagrams and structured footnotes, with a restricted set of elements and attributes. Discussion handlers assemble messages in source order.

`isArticleConfidence` refers to the predicted class. `bodyBlockIds` and `bodyConfidence` describe the original model selection. Additional content such as resolved footnotes can appear outside those blocks.

| Field | Contents |
| --- | --- |
| `html` | Cleaned HTML fragment with semantic headings, lists, tables, source code, links, images, TeX spans and linked notes. Players become links. |
| `markdown` | Markdown with links, headings, lists, tables, quotes, callouts, code, math, references and images. |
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

In rich extraction, names can include a publisher-provided handle or alternate spelling. The extractor can recover a uniquely corroborated candidate below the usual individual threshold. The returned confidence for that name remains the original model score.

Treat page output as untrusted when rendering. Apply your application's HTML policy, including any restrictions on remote images. The extractor does not execute page scripts or fetch media. It can recover some streamed HTML already in the input. It cannot see content available only after client-side requests.

## Reading charts and tables

Use the body for the active chart view. Read `doc.charts` if you also need alternate panels included in the source. Each point is the original label string. The extractor does not estimate values from pixel positions, run scripts or open tooltips. When prose selection skips a pricing grid, rich extraction also looks for comparison tables in linked offer panels. The HTML projection preserves table headers, cell spans and captions. When a table uses a decorative symbol paired with a screen-reader label, the label supplies the cell value. Ordinary numeric cells and unlabelled dashes stay intact.

## Diagrams, equations and replies

For small standalone SVG diagrams, the renderer resolves common utility colors at shades 400, 500 and 600. It uses the light color when a page supplies a light and dark pair. A custom palette can look different offline. The HTML projection carries over an accessible label from a surrounding image wrapper when available.

When original TeX is unavailable, the MathML converter keeps empty operand positions. For example, an empty subscript followed by a superscript of 2 yields `x^{2}`. Matrix cells retain their column positions. Fenced expressions support custom delimiters and separators.

In X threads, a quoted post keeps its own attribution, timestamp and media. Repeated copies of a post with the same status ID appear once. Replies with identical text and distinct IDs remain separate. Without an ID, the fallback compares author, timestamp and text.

## Choosing an output for reuse

Use `codeBlocks` to copy code. The Markdown preview can expand leading indentation tabs to four-column stops for common brace-delimited languages. Tabs inside lines, unlabeled snippets and languages such as Make and Python keep their literal tabs. The HTML projection and structured code retain the original indentation.

The Markdown projection simplifies X profile links that repeat the handle, and displays the date of a clickable quote card as text. Use `html` for the full links. Note attachments come from the image grid adjacent to the selected note or its wrapper. A recommendation elsewhere on the page cannot establish that the selected note has an attachment.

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

Append `--diff-markdown` to print the first differing text for each mismatch. Add `--strict-markdown` to require exact agreement. The strict check currently fails on 43 of 250 fixtures. The default runner also flags text mismatches. See [the release benchmark](benchmarks.md).
