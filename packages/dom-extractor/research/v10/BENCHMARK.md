# v10.3 benchmark

## Confirmation on 1,129 new pages

The final build reduced article p50 by 34% and document p90 by 28% relative to v10.1. All returned fields, including block IDs, Markdown and confidence scores, matched the reference in both modes after excluding the version and elapsed time. The Node and browser modules were both exercised under Node. Browser engine performance was not measured.

Times are milliseconds per page. On this set, 1,129 pages have titles and bodies, 630 have authors, 1,024 have dates and 621 have all four labels. A single warm process per library handled one timed extraction per page after 48 warmups. Process startup, module load, input transfer, scoring and network I/O are excluded. The timer includes parsing raw HTML, DOM construction when needed, model inference and returned output generation. Different libraries return different amounts of data.

| Extractor | p50 | p90 | p95 | Title | Author | Date | Body | All four | Empty |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| Firecrawl HTML Extractor | 1.24 | 4.32 | 5.71 | 33.75% | 31.11% | 56.35% | 87.87% | 11.59% | 0 |
| v10.3 article | 2.37 | 6.89 | 10.15 | 93.80% | 61.75% | 91.70% | 92.29% | 52.17% | 0 |
| v10.1 article | 3.60 | 10.66 | 15.59 | 93.80% | 61.75% | 91.70% | 92.29% | 52.17% | 0 |
| Firecrawl Local | 3.96 | 14.66 | 21.15 | 31.09% | 17.78% | 45.12% | 86.71% | 3.06% | 0 |
| v10.3 document | 4.55 | 12.76 | 17.77 | 94.42% | 62.38% | 92.29% | 93.09% | 52.66% | 0 |
| Readability + linkedom | 6.42 | 22.73 | 35.65 | 75.20% | 43.49% | 56.84% | 92.91% | 27.86% | 6 |
| v9 article | 6.42 | 16.38 | 21.56 | 94.42% | 59.84% | 91.50% | 92.21% | 53.78% | 0 |
| v10.1 document | 6.54 | 17.63 | 25.28 | 94.42% | 62.38% | 92.29% | 93.09% | 52.66% | 0 |
| v9 document | 8.96 | 22.15 | 32.09 | 94.86% | 60.63% | 92.77% | 93.36% | 54.75% | 0 |
| Trafilatura | 11.33 | 31.86 | 47.37 | 77.68% | 58.41% | 89.55% | 92.74% | 38.81% | 0 |
| Extractus | 15.80 | 67.98 | 111.31 | 57.84% | 29.52% | 71.78% | 82.91% | 17.07% | 124 |
| Readability + jsdom | 28.22 | 94.67 | 125.51 | 75.29% | 43.49% | 56.84% | 93.18% | 27.86% | 3 |
| Defuddle | 40.40 | 138.01 | 205.68 | 84.23% | 53.33% | 83.69% | 94.60% | 39.94% | 0 |
| Newspaper4k | 44.47 | 127.49 | 189.57 | 82.37% | 49.05% | 80.66% | 83.97% | 30.76% | 0 |


### Differences by publisher

The table shows v10.3 document minus the comparator in percentage points. A positive value favors v10.3. Each of 10,000 bootstrap replicates resamples the 433 publisher groups with replacement and keeps the paired page predictions together. Endpoints are the 2.5th and 97.5th percentiles. These intervals describe sampling variation across publishers. They do not account for errors in the feed labels.

| Comparator | Field | Difference (pp) | 95% interval (pp) |
|---|---|---:|---:|
| v9 document | title | -0.44 | -1.68 to +0.71 |
| v9 document | author | +1.75 | -1.96 to +5.50 |
| v9 document | date | -0.49 | -1.87 to +0.79 |
| v9 document | body | -0.27 | -1.42 to +0.81 |
| v9 document | all | -2.09 | -5.55 to +1.25 |
| Defuddle | title | +10.19 | +7.17 to +13.29 |
| Defuddle | author | +9.05 | +4.11 to +13.94 |
| Defuddle | date | +8.59 | +5.50 to +11.84 |
| Defuddle | body | -1.51 | -3.17 to +0.09 |
| Defuddle | all | +12.72 | +7.52 to +17.89 |

### Paired timing check

For a separate same-process check, both Webxtract versions processed every confirmation page three times after warmup. Model order alternates, page order reverses on the second pass, and each page contributes its median. These measurements use the order statistic at floor((n − 1) × p).

| Mode and version | p50 | p90 | p95 |
|---|---:|---:|---:|
| v10.1 article | 3.05 | 8.79 | 11.87 |
| v10.3 article | 2.00 | 5.56 | 7.58 |
| v10.1 document | 5.54 | 14.75 | 20.32 |
| v10.3 document | 4.10 | 10.92 | 15.01 |

### What the numbers mean

- The reference is the recoverable v10.1 checkpoint. No v10.2 artifact was available. No model was trained. A final build was frozen before evaluating the 433 confirmation publisher groups, drawn from a reserved partition of blogroll.org.
- Each page is paired with a public RSS or Atom entry on the same host. Feed body length is at least 100 tokens and at least 85% of reference tokens occur on the page. This favors full-feed blogs. Publisher text is a proxy, and author handles, publication time zones and feed edits can differ from the page. Unlabeled fields do not measure abstention quality.
- Exclusions cover the available training and evaluation publisher lists, supplemental AEB, Mozilla, Goose and Trafilatura sources, development data, Defuddle fixtures and the entire first cohort. Checks include group, URL hash, HTML hash, normalized body and 5-token shingle Jaccard similarity of at least 0.5 where records were available. Grouping uses domain suffixes and known aliases. Missing historical snapshots prevent ruling out every syndicated copy.
- Title and body pass at Unicode-normalized token multiset F1 ≥ 0.90. Body uses visible text of the returned HTML when present and otherwise the returned plain text. Author requires normalized set equality. Date requires the same ISO calendar day. All four requires every field to pass on the same fully labeled page. Empty or failed calls stay in the denominators and timings.
- Node 24.24.0, Python 3.12 and release Rust on Linux x86-64, Intel Xeon Platinum 8573C. The shared host can introduce timing variance. Comparative percentiles use nearest rank. Individual pages are equally weighted. Test group counts do not represent independent identically distributed samples.
- Defuddle 0.19.13 used linkedom and Markdown. Readability 0.6.0 used either linkedom 0.18.13 or jsdom 26.1.0. Extractus 9.0.1, Trafilatura 2.0.0 and Newspaper4k 0.9.6.1 used local HTML. Firecrawl HTML Extractor 0.1.2 and Firecrawl Local 25528c1 are two different Rust parsers. The latter requests HTML and Markdown. Newspaper4k was rerun on all confirmation pages with NLTK, punkt_tab and jieba after seven language-related errors in the base install. The first cohort used the base install and returned no such errors. No hosted API results are mixed into local measurements.

## Size

The cap applies separately to each deployable entry, including its model and parser. Node gzip level 9 yields 92,667 bytes for Node (93,234 with the optional worker) and 94,269 for browsers. The same v10.1 entries were 96,125 and 99,065 bytes. SHA-256 for the final Node build is `ccc4f6daa666cb732ddf38a36c916a0f2616bb1d71d17676b5b0ca76c6deb647`.

For context, the prior browser build measurements at the same versions were 146,872 bytes for v9, 223,641 for Defuddle, 128,810 for Extractus and 11,706 for Readability. These exclude the browser's DOM. Native binaries and Python environments have no comparable browser bundle size.

## Defuddle development fixtures

The Markdown comparison trims outer whitespace. The second column of scores converts Markdown to text and applies the same token F1 gate. The fixture suite is a compatibility check and was available during development.

| Extractor | Exact Markdown | Rendered text pass |
|---|---:|---:|
| v10.3 | 204/250 | 237/250 |
| v10.1 | 204/250 | 237/250 |
| v9 | 238/250 | 250/250 |
| Defuddle | 250/250 | 250/250 |

The three inherited package failures involve a conversation heading, a neighboring post and its attachments, and an image from a different feed item. Output parity preserves these limitations.

## First pass on 712 pages

This earlier run used 286 other publisher groups, including technical community feeds. Each library restarted after 120 distinct pages and warmed up on 24. Three calls per page contributed their median. The first candidate missed the document p90 target. The subsequent changes accelerated delimiter scanning, compacted feature vectors and eliminated repeated ancestor traversal. The final build also matched v10.1 on all 712 pages in both modes. Compare within each table because publisher mix, warmup and timing aggregation differ.

| Extractor | p50 | p90 | p95 | Title | Author | Date | Body | All four | Empty |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| Firecrawl HTML Extractor | 1.19 | 3.84 | 5.82 | 35.96% | 43.06% | 53.43% | 84.55% | 16.83% | 0 |
| First candidate article | 2.67 | 8.39 | 11.36 | 92.28% | 72.94% | 91.43% | 90.03% | 58.41% | 0 |
| v10.1 article | 3.56 | 11.51 | 16.67 | 92.28% | 72.94% | 91.43% | 90.03% | 58.41% | 0 |
| Firecrawl Local | 4.21 | 17.53 | 28.55 | 32.02% | 29.88% | 41.90% | 85.11% | 6.49% | 0 |
| First candidate document | 5.15 | 15.68 | 20.79 | 92.70% | 72.94% | 91.90% | 91.01% | 58.17% | 0 |
| Readability + linkedom | 5.81 | 22.14 | 31.50 | 73.03% | 54.82% | 54.36% | 91.01% | 34.13% | 8 |
| v9 article | 6.00 | 17.75 | 23.78 | 93.26% | 66.59% | 90.19% | 91.99% | 56.01% | 0 |
| v10.1 document | 6.72 | 19.94 | 31.03 | 92.70% | 72.94% | 91.90% | 91.01% | 58.17% | 0 |
| v9 document | 10.13 | 29.05 | 44.12 | 93.12% | 67.76% | 90.34% | 92.56% | 55.77% | 0 |
| Trafilatura | 11.73 | 35.19 | 50.48 | 72.89% | 61.18% | 90.81% | 91.57% | 38.70% | 0 |
| Extractus | 14.95 | 62.53 | 87.22 | 51.83% | 36.71% | 57.79% | 79.07% | 17.31% | 109 |
| Readability + jsdom | 32.89 | 112.18 | 144.14 | 73.74% | 54.82% | 54.36% | 92.28% | 34.38% | 0 |
| Defuddle | 41.93 | 157.67 | 233.62 | 80.62% | 66.35% | 78.35% | 92.84% | 44.23% | 0 |
| Newspaper4k | 44.78 | 143.46 | 207.69 | 74.44% | 50.59% | 77.10% | 83.43% | 29.33% | 0 |

The first corpus SHA-256 is `bc15ac3289094abc84f0103f18ebf258850a45b31658a8b42c8ba49a1251d6a2`. The final corpus SHA-256 is `239cf47d3ad49d9afb79687cebe786244f57676a0c6e3e6107ce7ca21d1d79bb`. Only aggregate measurements are included.
