# Webxtract 0.0.5 benchmarks

Both calls return metadata and one body format. Text is the default.

| Label | Call | Body field |
| --- | --- | --- |
| Text | `extract(html, { url, formats: ['text'] })` | `bodyText` |
| Markdown | `extract(html, { url, formats: ['markdown'] })` | `markdown` |

Markdown also returns structured media. It can extract content from short pages and discussions that the default article filter skips. This can change both metadata and body scores.

## Previously blind holdout

We replayed the [original holdout](benchmarks.md) of 710 pages from 270 publisher groups. The model was frozen before collection. These pages have since been evaluated, so this is a regression check. We checked the available training records for overlap, but some historical records were incomplete.

### Latency

Milliseconds from raw HTML to parser return. We ran one parser at a time in separate processes, with 48 warmup calls and one timed call per page. Each percentile uses the nearest rank across the same 710 pages. Parsing and extraction are included. Download, interprocess communication and scoring are excluded. JavaScript ran on Node 24.24.0.

| Parser | p50 | p90 | p95 |
| --- | ---: | ---: | ---: |
| Firecrawl HTML (Rust) | 3.92 | 9.73 | 12.29 |
| Webxtract · Text | 4.02 | 10.80 | 14.78 |
| Webxtract · Markdown | 7.38 | 21.18 | 29.76 |
| Firecrawl Local | 10.29 | 31.24 | 41.30 |
| Readability + linkedom | 13.91 | 42.09 | 63.47 |
| Trafilatura | 21.81 | 69.31 | 101.51 |
| Readability + jsdom | 71.29 | 204.70 | 264.33 |
| Defuddle | 96.11 | 259.63 | 378.65 |

The adapters request different outputs. Defuddle returns Markdown separately alongside cleaned markup. Readability returns formatted content and text. Firecrawl HTML is the name of the native Rust parser. Interpret these as end-to-end library timings on these pages. Hardware, system load and document length affect results.

### Accuracy

Pass rates are percentages of labeled pages. Title and body require normalized token F1 of at least 0.90. We score Webxtract Text directly and convert Webxtract Markdown to visible text. Other adapters use the text of returned markup when available, otherwise plain text or rendered Markdown. Author sets and calendar dates require exact normalized matches. All four requires every field to pass on the same fully labeled page. RSS and Atom references can truncate articles or omit captions.

| Parser | Title (710) | Author (602) | Date (680) | Body (710) | All four (596) |
| --- | ---: | ---: | ---: | ---: | ---: |
| Webxtract · Markdown | 98.17 | 83.39 | 96.47 | 93.80 | 75.67 |
| Webxtract · Text | 97.04 | 81.73 | 95.00 | 90.85 | 73.49 |
| Defuddle | 87.32 | 65.45 | 85.00 | 91.41 | 50.67 |
| Trafilatura | 78.59 | 71.43 | 93.09 | 91.97 | 48.32 |
| Readability + jsdom | 80.70 | 44.02 | 71.18 | 92.25 | 31.54 |
| Readability + linkedom | 80.70 | 44.02 | 71.18 | 92.25 | 31.54 |
| Firecrawl HTML (Rust) | 30.42 | 30.40 | 71.03 | 78.03 | 8.05 |
| Firecrawl Local | 26.90 | 26.91 | 66.03 | 77.32 | 2.85 |

### Size

Across 710 pages, uncompressed JSON results totaled 5.26 MB for Text and 10.71 MB for Markdown, including metadata. Both use the same runtime bundle, 92,424 bytes for Node and 94,079 bytes for browsers at gzip level 9.

## Defuddle fixtures

These 250 [development fixtures](https://github.com/kepano/defuddle/tree/aabdc3156a69a45a14fce20b9e4d6c6f571dfb0d/tests) measure compatibility. Exact compares trimmed Markdown strings. Rendered uses the body threshold on text from the Markdown. A dash means the adapter did not return Markdown. Fixture times in milliseconds come from the earlier v0.0.5 replay. Other validation work overlapped with that run, so use the holdout above for speed comparisons.

| Parser | Body % | Exact % | Rendered % | p50 | p90 | p95 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Webxtract · Markdown | 97.20 | 82.80 | 97.20 | 2.01 | 8.96 | 17.67 |
| Webxtract · Text | 78.00 | - | - | 0.70 | 4.45 | 10.59 |
| Firecrawl HTML (Rust) | 70.40 | 1.20 | 71.20 | 0.17 | 0.88 | 2.64 |
| Firecrawl Local | 76.00 | 4.80 | 74.40 | 0.76 | 4.68 | 10.52 |
| Defuddle | 96.00 | 100.00 | 100.00 | 14.92 | 48.21 | 66.14 |
| Trafilatura | 66.80 | - | - | 4.79 | 52.94 | 73.88 |
| Readability + jsdom | 74.80 | - | - | 14.90 | 54.73 | 76.10 |
| Readability + linkedom | 74.80 | - | - | 2.08 | 13.23 | 23.58 |

## Other regression sets

We scored each format separately on previously evaluated sets. Label coverage varies. Development scores should not be treated as independent estimates of generalization.

| Set and output | Title % | Author % | Date % | Body % | All four % |
| --- | ---: | ---: | ---: | ---: | ---: |
| Earlier holdout (746), Text | 94.64 | 79.24 | 92.16 | 89.54 | 68.17 |
| Earlier holdout (746), Markdown | 95.98 | 80.89 | 93.61 | 91.69 | 70.33 |
| Development (712), Text | 95.79 | 76.24 | 91.74 | 92.84 | 66.35 |
| Development (712), Markdown | 96.21 | 76.24 | 92.21 | 93.26 | 65.63 |
| Confirmation (1,129), Text | 96.55 | 68.25 | 92.29 | 93.45 | 59.90 |
| Confirmation (1,129), Markdown | 97.25 | 68.89 | 92.87 | 94.07 | 60.39 |
| Mixed development (241), Text | 100.00 | 71.15 | 100.00 | 88.80 | 64.00 |
| Mixed development (241), Markdown | 100.00 | 71.15 | 100.00 | 90.04 | 66.00 |

## Reproduce the comparison

From `packages/dom-extractor`, build the package and install the [benchmark dependencies](../packages/dom-extractor/research/v10/README.md). Supply a local labeled corpus in the benchmark JSONL format. Use a fresh results directory.

```sh
b=research/v10/bench
TZ=UTC WARMUP=48 python3 "$b/time_all.py" locked.jsonl results 1 \
  fire text=text:dist/index.js md=markdown:dist/index.js \
  local linkedom traf jsdom defuddle
TZ=UTC node "$b/score.mjs" locked.jsonl results
```

[Benchmark code](../packages/dom-extractor/research/v10/bench) · [Interactive comparisons](https://webxtract.taekim.dev/#benchmarks)
