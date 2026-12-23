# Webxtract 0.0.5 benchmark replay

The model is unchanged. We compared requested fields with the published 0.0.4 package on 3,788 input records across six sets. All matched after excluding the version, elapsed time and omitted fields. We checked all seven combinations on the 710-page holdout and 250 fixtures, and text and all three formats on the other sets.

## Previously blind holdout

We replayed the [original holdout](benchmarks.md) of 710 pages from 270 publisher groups. The checkpoint was frozen before collection. These pages have since been evaluated, so this is a regression check. Historical training records were incomplete. Feed references can omit captions or truncate articles.

Pass rates are percentages. Title and body require normalized token F1 of at least 0.90. We score the text of returned HTML when available, otherwise plain text or rendered Markdown. Author sets and dates require exact normalized matches. All four requires every field to pass on one fully labeled page.

Latency in milliseconds covers raw HTML through extraction, excluding download and scoring. Each parser ran in its own warmed process with 48 warmups and one timed call per page. Other validation work overlapped with parts of this run. Use the separate three-pass measurements below for a closer comparison between output formats.

| Parser | Title (710) | Author (602) | Date (680) | Body (710) | All four (596) | p50 | p90 | p95 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Webxtract text | 97.04 | 81.73 | 95.00 | 90.85 | 73.49 | 4.64 | 13.36 | 21.16 |
| Webxtract Markdown | 98.17 | 83.39 | 96.47 | 93.80 | 75.67 | 9.63 | 29.29 | 41.24 |
| Webxtract all three | 98.17 | 83.39 | 96.47 | 93.80 | 75.67 | 9.22 | 23.96 | 35.65 |
| Webxtract HTML | 98.17 | 83.39 | 96.47 | 93.80 | 75.67 | 7.51 | 20.50 | 32.75 |
| Firecrawl HTML | 30.42 | 30.40 | 71.03 | 78.03 | 8.05 | 2.72 | 6.48 | 8.22 |
| Firecrawl Local | 26.90 | 26.91 | 66.03 | 77.32 | 2.85 | 10.04 | 28.71 | 43.82 |
| Readability + linkedom | 80.70 | 44.02 | 71.18 | 92.25 | 31.54 | 12.91 | 37.57 | 52.91 |
| Readability + jsdom | 80.70 | 44.02 | 71.18 | 92.25 | 31.54 | 81.74 | 211.63 | 315.68 |
| Defuddle | 87.32 | 65.45 | 85.00 | 91.41 | 50.67 | 119.89 | 453.96 | 661.43 |
| Trafilatura | 78.59 | 71.43 | 93.09 | 91.97 | 48.32 | 22.28 | 77.43 | 134.40 |

## Output size and timing

We repeated each Webxtract configuration three times in a separate run with 48 warmups, reversing page order on the second pass. Percentiles use each page’s median time in milliseconds. JSON totals cover the same 710 results, including metadata and structured media, in uncompressed decimal MB. Small differences in timing can reflect system load.

| Formats | JSON (MB) | Reduction vs all | p50 | p90 | p95 |
| --- | ---: | ---: | ---: | ---: | ---: |
| text | 5.26 | 77.1% | 5.49 | 13.57 | 18.87 |
| Markdown | 10.71 | 53.3% | 6.38 | 16.58 | 24.12 |
| HTML | 11.16 | 51.4% | 6.79 | 16.61 | 22.35 |
| all three | 22.94 | 0.0% | 6.89 | 16.39 | 22.71 |

Markdown alone skips HTML rendering. HTML still uses a shared Markdown representation internally, and rich extraction computes plain text for word counts. Output savings do not translate directly to CPU savings. All formats share one bundle per runtime, 92,424 bytes for Node and 94,079 bytes for browsers at gzip level 9.

## Defuddle fixtures

These 250 [development fixtures](https://github.com/kepano/defuddle/tree/aabdc3156a69a45a14fce20b9e4d6c6f571dfb0d/tests) measure compatibility. Exact compares trimmed Markdown strings. Rendered uses the same token threshold on the text of the Markdown. A dash indicates that the adapter did not return Markdown.

| Parser | Body % | Exact % | Rendered % | p50 | p90 | p95 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Webxtract text | 78.00 | - | - | 0.70 | 4.45 | 10.59 |
| Webxtract Markdown | 97.20 | 82.80 | 97.20 | 2.01 | 8.96 | 17.67 |
| Webxtract all three | 97.20 | 82.80 | 97.20 | 2.61 | 10.18 | 20.78 |
| Webxtract HTML | 97.20 | - | - | 1.46 | 5.71 | 11.04 |
| Firecrawl HTML | 70.40 | 1.20 | 71.20 | 0.17 | 0.88 | 2.64 |
| Firecrawl Local | 76.00 | 4.80 | 74.40 | 0.76 | 4.68 | 10.52 |
| Readability + linkedom | 74.80 | - | - | 2.08 | 13.23 | 23.58 |
| Readability + jsdom | 74.80 | - | - | 14.90 | 54.73 | 76.10 |
| Defuddle | 96.00 | 100.00 | 100.00 | 14.92 | 48.21 | 66.14 |
| Trafilatura | 66.80 | - | - | 4.79 | 52.94 | 73.88 |

## Other regression sets

These previously evaluated sets are reported separately. Label coverage varies. Development scores should not be treated as independent estimates of generalization.

| Set and output | Title % | Author % | Date % | Body % | All four % |
| --- | ---: | ---: | ---: | ---: | ---: |
| Earlier holdout (746), text | 94.64 | 79.24 | 92.16 | 89.54 | 68.17 |
| Earlier holdout (746), all three | 95.98 | 80.89 | 93.61 | 91.69 | 70.33 |
| Development (712), text | 95.79 | 76.24 | 91.74 | 92.84 | 66.35 |
| Development (712), all three | 96.21 | 76.24 | 92.21 | 93.12 | 65.38 |
| Confirmation (1,129), text | 96.55 | 68.25 | 92.29 | 93.45 | 59.90 |
| Confirmation (1,129), all three | 97.25 | 68.89 | 92.87 | 93.98 | 60.39 |
| Mixed development (241), text | 100.00 | 71.15 | 100.00 | 88.80 | 64.00 |
| Mixed development (241), all three | 100.00 | 71.15 | 100.00 | 90.04 | 66.00 |

[Benchmark code](../packages/dom-extractor/research/v10/bench) · [API and migration](../README.md#choose-your-output-formats)
