# Document cleanup and validation

The baseline is the package at `6dee565`. The playground commit `6325c37` left that package unchanged. The first blind comparison uses `775aefc`. The final build adds two rules after examining errors. All changes apply to JavaScript document mode. The article classifier, decision trees and weights are unchanged.

## What the page contained

The [Opus announcement](https://www.anthropic.com/claude-opus-5-5) reproduced the reported 26,391 and 39,465 Markdown characters on the same HTML. Selecting the article worked. Its descendants contained responsive copies, accessibility text and UI elements whose roles were lost during conversion.

| Symptom | Cause | Handling |
| --- | --- | --- |
| Nine redundant benchmark labels | A mobile label row marked `aria-hidden` preceded a data row with an identical header. The table walker bypassed visibility checks. | Require a presentation signal, matching label, empty trailing cells and a populated next row. Keep repeated data and genuine blank rows. |
| Tab names, counters and menus in prose | Buttons were already ignored. Hidden sizing copies and adjacent counters were separate siblings. | Skip controls, inactive panels and hidden UI copies. Retain the active testimonial and separate streamed sections. |
| Company logos and incomplete attribution | The logo and tab carried company information missing from the caption. | Filter decorative images in context before recording assets. Keep the speaker and role and recover an available company label. |
| Joined names and percentages | Sibling spans contributed text without their CSS spacing. | Add separators between category and benchmark, title and subtitle, or value and qualifier. Keep ordinary word fragments, code and superscripts adjacent. |
| Table semantics disappeared | A Markdown round trip lost header roles, captions and spans. | Render from shared row and cell records. HTML retains scope, caption, sections and spans. Markdown reserves blank slots for covered cells. |
| Pricing became paragraphs | Only native tables were recognized. | Use ARIA table, row and cell roles. Accept repeated CSS grids only with consistent row widths and evidence of a header. |
| Chart axis values became prose | The old SVG walker joined every text node. | Use descriptions, axes, series and point labels when available. Keep simple standalone diagrams using restricted geometry. Do not infer numbers from pixel positions. |
| Five PC Gamer body failures | Related-story cards survived selection. A link around a figure wrapped block Markdown, causing literal link syntax and URLs to leak into HTML. | Remove recommendation asides, link just the image and keep the caption. All five now pass the same HTML scorer. |

The renderer evaluates cleanup while walking selected descendants, using the lightweight tree. Table records supply each projection, and filtering happens before images enter the result. Long prose can still use the model selection. Rich outputs and plain text can differ. No new model or runtime dependency is required.

## Output accounting

| Opus Markdown component, JS characters | Baseline | Final | Defuddle 0.19.13 |
| --- | ---: | ---: | ---: |
| Inline SVGs | 0 | 0 | 13,730 |
| Table markup and contents | 1,266 | 1,130 | 1,441 |
| Markdown images | 273 | 0 | 0 |
| Link destinations including delimiters | 1,642 | 1,642 | 1,642 |
| Other text, formatting and whitespace | 23,210 | 22,786 | 22,652 |
| Total | 26,391 | 25,558 | 39,465 |

These buckets are disjoint and counted in order. Neither Markdown output contained base64 assets. Removing the two SVGs leaves 25,735 characters for Defuddle. It kept the chart geometry but omitted the pricing labels and the visible speaker name in the Ramp example. Webxtract retained those and summarized the charts. The totals alone cannot measure editorial completeness. Node HTML lengths were 29,156, 27,821 and 41,065 respectively. The reported browser length for Defuddle was 41,804. Its HTML serialization differed from the Node run.

## Compatibility and regression checks

| Measure | Baseline | Final |
| --- | ---: | ---: |
| JavaScript tests | 35/35 | 49/49 |
| Defuddle fixtures passing in each of plain text, rendered Markdown and HTML | 250/250 | 250/250 |
| Markdown exact after outer trimming | 219/250 | 224/250 |
| Mean rendered Markdown token F1 | 99.79% | 99.85% |
| Node/browser bundle parity under Node, excluding elapsed time | 250/250 | 250/250 |
| Development plain body | 604/650 | 604/650 |
| Development all four | 407/650 | 407/650 |
| Earlier 73-page HTML body | 65/73 | 70/73 |
| Earlier 73-page plain body | 70/73 | 70/73 |
| Browser gzip including weights | 132,283 B | 139,201 B |
| Node gzip including weights | 130,318 B | 137,237 B |
| Median, paired document extraction | 8.165 ms | 8.257 ms |
| p95, paired document extraction | 16.179 ms | 16.249 ms |

The default article title, authors, date, body and rejection decision were identical on all 650 pages. Seven document outputs changed without changing any of the four pass decisions. The 250 upstream fixtures are development data. A pass means at least 0.90 normalized token F1, which ignores ordering, punctuation and formatting. See [document mode](document-mode.md) for the fixture runner.

The paired timing test alternated build order on each of 760 saved articles, then reversed it for a second pass. Each build had 60 warmups. Times use Node 26.4 on an Apple M4 Pro without network or file reads in the timed region. A separate offline run of Defuddle on 801 pages including guides had a 63.31 ms median. API work and output formats differ.

## New publisher-feed benchmark

The manifest was fixed before scoring. Of 833 candidates, 65 failed to download, six failed source overlap thresholds and two were too short. The 760 retained pages cover 54 publishers. The gold text comes from publisher feeds including descriptions where no richer field was available. It must contain at least 100 tokens, with at least 85% of tokens and 65% of title tokens present in the saved page. Known prior page hashes were excluded. Publisher domains and templates can recur.

| Matches out of 760 | Baseline | Blind first run | Final recheck | Defuddle |
| --- | ---: | ---: | ---: | ---: |
| Title | 685 | 685 | 685 | 584 |
| Author | 652 | 652 | 652 | 678 |
| Date | 745 | 745 | 745 | 734 |
| Body, HTML text for both | 490 | 565 | 580 | 564 |
| All four, HTML text for both | 368 | 421 | 435 | 396 |
| Body, Webxtract plain text | 582 | 583 | 590 | n/a |
| All four, Webxtract plain text | 435 | 438 | 443 | n/a |

Titles and bodies use token F1 of at least 0.90. Authors use normalized name sets. Dates use calendar days. Feeds can omit authors or contain shortened text. The 22 blank feed bylines cannot establish visible author absence. No individual labels were changed after scoring.

The final recheck followed inspection of the first run. It removes additional suggested-reading asides and list-icon descriptions. The final HTML score gained 92 passes and lost two relative to the baseline. Both losses involve superscripts. The projection merges adjacent base and exponent text while the feed separates them. The earlier output accidentally separated symbols with literal Markdown asterisks. We kept semantic superscripts and the original scorer. The plain body gained eight passes and lost none. Only the first run supports a blind comparison.

A separate check used 41 uncredited Python, Rust and Django documentation pages with independently selected content regions. Both returned no author on 41/41. Webxtract passed body on 41/41 and Defuddle on 39/41. This tests documentation and cannot establish accuracy on uncredited news or personal blogs.

## Metadata audit

The first eligible page per publisher was selected before scoring. A separate HTML parser collected explicit head and structured-data evidence. The denominator includes only pages with that evidence.

| Check | Webxtract | Defuddle |
| --- | ---: | ---: |
| Domain | 54/54 | 54/54 |
| Language | 52/52 | 52/52 |
| Site name | 47/47 | 44/47 |
| Lead image URL | 50/50 | 46/50 |
| Description | 46/47 | 46/47 |
| First declared icon URL | 43/52 | 34/52 |
| Published day | 43/43 | 43/43 |
| All expected named meta tags present | 53/54 | 53/54 |
| Expected JSON-LD types and names present | 47/47 | 44/47 |

Alternative icon sizes can be valid. These are source agreement checks, not human judgments. Webxtract word counts matched whitespace counts on all 54 sampled pages. All 54 returned a valid extractor category and a nonnegative parse time.

## Remaining limitations

Twenty additional component-heavy pages were inspected as development examples. Figma's ARIA pricing grid preserved feature names and accessibility labels. Shopify and Microsoft comparison tables survived desktop visibility rules and wrapper divs. Two W3C irregular tables retained spans. Cloudflare plan tables fell outside the selected region. Content loaded only after interaction remains unavailable. Active panels are preferred over concatenating unrelated alternatives.

The remaining 26 Markdown disagreements include media serialization, SVG, math, citations, discussion threads, layout, whitespace and actual selection differences. Webxtract prefers readable chart summaries, linked players and explicit superscripts. Some embedded media, nested layouts and unusual equations still need work. There is no claim of exact Defuddle compatibility or a statistically established overall win.

Private manifest identifiers

- Feed pages `2bd3b9197965959fc4e7a1fec419c26203c3a17e44b23f0deabfaeda8e8dc858`
- Uncredited guides `62ccb2c4ac11f2975884f27ed41be886c322210111844ca025296d6c7dcbe7b7`
