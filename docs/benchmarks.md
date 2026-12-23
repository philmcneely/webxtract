# Webxtract 0.0.4 benchmarks

The v10.4 checkpoint was frozen before collecting 710 pages from 270 publisher groups in the ooh.directory blog list. We checked available training, development, fixture and prior benchmark records for shared publishers, URLs, HTML hashes and near duplicates. Some historical training records were unavailable. This sample favors blogs with substantial public feeds. It does not measure the entire web.

## Accuracy

Percent of labeled pages passing each check. Title and body use normalized token multiset F1 of at least 0.90. Rich HTML is converted to text for scoring. Authors require an exact normalized name set and dates an exact calendar day. Missing references are excluded field by field. All four means every check passed on the same page.

| Parser | Title (710) | Author (602) | Date (680) | Body (710) | All four (596) |
| --- | ---: | ---: | ---: | ---: | ---: |
| Webxtract rich | 98.17 | 83.39 | 96.47 | 93.80 | 75.67 |
| Webxtract text | 97.04 | 81.73 | 95.00 | 90.85 | 73.49 |
| Defuddle | 87.32 | 65.45 | 85.00 | 91.41 | 50.67 |
| Trafilatura | 78.59 | 71.43 | 93.09 | 91.97 | 48.32 |
| Readability (jsdom or linkedom) | 80.70 | 44.02 | 71.18 | 92.25 | 31.54 |
| Firecrawl HTML | 30.42 | 30.40 | 71.03 | 78.03 | 8.05 |
| Firecrawl Local | 26.90 | 26.91 | 66.03 | 77.32 | 2.85 |

RSS and Atom references can be truncated or omit image descriptions. Body rankings are sensitive to scoring. Excluding captions generated from alt text raised Defuddle to 92.96%. At a stricter 0.95 F1 threshold, Readability passed seven more pages than Webxtract rich. Text and rich can each miss link lists or select a related post.

## Latency

Milliseconds per page, from raw HTML through extraction. Each parser ran offline in a separate warm process with 48 warmups and one timed call per page. Fetching and scoring were excluded. The release builds matched checkpoint outputs in both modes across the holdout, apart from the API renames, version and timing. The times below are from the original checkpoint run.

| Parser | p50 | p90 | p95 |
| --- | ---: | ---: | ---: |
| Firecrawl HTML | 2.97 | 7.64 | 10.38 |
| Webxtract text | 4.23 | 10.99 | 14.67 |
| Webxtract rich | 7.19 | 18.96 | 27.13 |
| Firecrawl Local | 10.77 | 28.43 | 38.05 |
| Readability + linkedom | 11.73 | 33.23 | 52.06 |
| Trafilatura | 18.48 | 44.88 | 64.26 |
| Readability + jsdom | 71.82 | 171.09 | 229.41 |
| Defuddle | 120.07 | 334.65 | 424.52 |

## Markdown compatibility

On 250 [Defuddle regression fixtures](https://github.com/kepano/defuddle/tree/aabdc3156a69a45a14fce20b9e4d6c6f571dfb0d/tests), rich mode matched 207 Markdown strings exactly after trimming and passed the rendered text threshold on 243. These are development fixtures, separate from the blind benchmark. Token overlap cannot establish equivalent formatting or link destinations.

[Benchmark harness](../packages/dom-extractor/research/v10/bench) · [Interactive comparisons](https://webxtract.taekim.dev/#benchmarks)
