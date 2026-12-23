# Webxtract v10.4 evaluation

## Blind holdout

v10.4 document mode passed all four fields on 422 of 600 fully labelled pages (70.33%), up from 387 for v9 (64.50%) and 396 for v10.3 (66.00%). Title and author have the clearest evidence of improvement over v9. The smaller date and body gains are within sampling uncertainty.

We froze the extraction code and model before running them on 746 pages from 331 publisher groups. We scored the first returned output, counting failed extractions as misses.

| Field | Labelled pages | v9 document passes | v10.4 document passes | Change |
|---|---:|---:|---:|---:|
| Title | 746 | 697 | 716 | +19 |
| Author | 607 | 453 | 491 | +38 |
| Date | 689 | 639 | 645 | +6 |
| Body | 746 | 677 | 684 | +7 |

Times in milliseconds include raw HTML parsing, DOM construction, inference and output generation. Each extractor ran in a separate long-lived process, sequentially, after 48 warmups. Each timed page was processed once per extractor. Percentiles use nearest rank. Loading the module, transferring inputs, fetching and scoring are outside the timer. The engines return different amounts of data.

| Engine | p50 | p90 | p95 | Title | Author | Date | Body | All four | Empty |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| Firecrawl HTML Extractor | 3.47 | 9.16 | 13.90 | 35.25% | 36.57% | 69.09% | 78.82% | 12.33% | 0 |
| v10.4 article | 4.04 | 11.95 | 18.68 | 94.64% | 79.24% | 92.16% | 89.54% | 68.17% | 0 |
| v10.3 article | 4.25 | 13.07 | 20.44 | 91.55% | 77.59% | 91.29% | 86.60% | 62.67% | 0 |
| v10.1 article | 6.67 | 23.05 | 33.77 | 91.55% | 77.59% | 91.29% | 86.60% | 62.67% | 0 |
| v10.4 document | 7.09 | 19.10 | 32.24 | 95.98% | 80.89% | 93.61% | 91.69% | 70.33% | 0 |
| v10.3 document | 7.69 | 20.88 | 33.74 | 92.90% | 78.75% | 92.74% | 90.35% | 66.00% | 0 |
| v9 article | 9.26 | 26.04 | 34.66 | 93.57% | 72.98% | 90.57% | 88.34% | 62.00% | 0 |
| Firecrawl Local | 10.95 | 35.13 | 47.46 | 30.03% | 29.98% | 60.09% | 75.47% | 5.83% | 0 |
| v10.1 document | 11.49 | 39.41 | 59.47 | 92.90% | 78.75% | 92.74% | 90.35% | 66.00% | 0 |
| Readability + linkedom | 12.91 | 38.87 | 68.83 | 77.35% | 51.07% | 68.51% | 90.88% | 35.50% | 4 |
| v9 document | 13.80 | 38.03 | 57.47 | 93.43% | 74.63% | 92.74% | 90.75% | 64.50% | 0 |
| Trafilatura | 22.40 | 67.95 | 125.66 | 75.60% | 71.50% | 93.32% | 86.86% | 47.33% | 0 |
| Extractus | 37.66 | 150.04 | 248.73 | 58.18% | 32.62% | 66.04% | 79.09% | 18.50% | 105 |
| Readability + jsdom | 62.58 | 140.44 | 244.96 | 77.35% | 51.07% | 68.94% | 91.55% | 35.50% | 1 |
| Newspaper4k | 88.69 | 201.79 | 292.70 | 75.07% | 61.45% | 78.96% | 79.36% | 38.00% | 0 |
| Defuddle | 92.56 | 241.70 | 358.99 | 83.65% | 64.42% | 82.29% | 91.42% | 47.17% | 0 |

v10.4 document mode had the highest observed score on each field. The body lead over Defuddle was two pages out of 746. v10.4 improved the three latency percentiles over v10.3 in both modes in the main run. It missed the earlier absolute goals of 3 ms article p50 and 6 / 15 / 25 ms document p50 / p90 / p95.

## Paired latency check

To reduce order effects, we also alternated the order of the two most recent checkpoints on each page, reversed traversal on the second pass and took the median of three calls per page after 32 warmups. The paired harness uses the lower order statistic for percentiles. Host load and page mix affect both timing studies. v10.4 was faster at all three percentiles in both modes. The 0.02 ms article p50 difference is too small to interpret as a reliable speedup.

| Engine | p50 ms | p90 ms | p95 ms |
|---|---:|---:|---:|
| v10.3 article | 3.79 | 11.60 | 16.84 |
| v10.4 article | 3.77 | 10.73 | 15.63 |
| v10.3 document | 6.43 | 17.61 | 26.11 |
| v10.4 document | 6.32 | 16.30 | 24.41 |

## Accuracy differences

Each difference is v10.4 document mode minus the named parser, in percentage points. Each of 10,000 paired bootstrap samples resamples 331 publisher groups with replacement. Intervals crossing zero leave the direction uncertain. The intervals do not account for errors in the feed labels or multiple comparisons.

| Comparator | Field | Difference (pp) | 95% interval (pp) |
|---|---|---:|---:|
| v9 document | title | +2.55 | +0.27 to +4.91 |
| v9 document | author | +6.26 | +2.09 to +10.55 |
| v9 document | date | +0.87 | -1.11 to +2.99 |
| v9 document | body | +0.94 | -0.97 to +2.91 |
| v9 document | all | +5.83 | +1.20 to +10.53 |
| Defuddle | title | +12.33 | +8.65 to +16.22 |
| Defuddle | author | +16.47 | +11.30 to +21.75 |
| Defuddle | date | +11.32 | +7.83 to +15.04 |
| Defuddle | body | +0.27 | -2.06 to +2.63 |
| Defuddle | all | +23.17 | +17.40 to +29.00 |

## Bundle size

The release limit applies to each complete entry including the parser, renderer and inlined model. The table uses gzip level 9, in bytes.

| Version | Node | Browser |
|---|---:|---:|
| v10.4 | 92,203 | 93,783 |
| v10.3 | 92,667 | 94,269 |
| v10.1 | 96,125 | 99,065 |
| v9 | 145,204 | 146,872 |

The optional Node worker adds 567 bytes. The v9 Node size sums its separately compressed code and tiny.bin weights. Earlier browser measurements at the same versions were 223,641 bytes for Defuddle, 128,810 for Extractus and 11,706 for Readability. These exclude the browser DOM. Python installations and native binaries do not have comparable browser bundles.

## Defuddle compatibility

These 250 development fixtures were available during iteration and excluded from training. We found no matching URLs, identical HTML or near-duplicate reference bodies between these fixtures and the 2,630 real training pages. Exact Markdown trims outer whitespace. Rendered text converts Markdown to plain text and applies the 0.90 token F1 test. The HTML column uses visible text extracted from returned HTML. Both approximate scores can miss differences in ordering, links, formatting or media.

| Engine | Exact Markdown | Rendered text | HTML text |
|---|---:|---:|---:|
| v10.4 | 207/250 | 243/250 | 243/250 |
| v10.3 | 204/250 | 237/250 | 237/250 |
| v9 | 238/250 | 250/250 | 250/250 |
| Defuddle | 250/250 | 250/250 | 240/250 |

Compared with v10.3, v10.4 recovered six rendered-text passes and three exact matches on net. It still trails v9 by seven rendered-text passes and 31 exact matches. Both v9 and the experimental checkpoint passed all 82 package assertions. The five independent runtime tests passed.

## Data and limitations

- The training split had 2,630 real articles from 998 publisher groups. These include 2,334 publisher feed records from earlier studies and supplemental collection, 181 Article Extraction Benchmark pages, 71 Mozilla pages and 44 Goose pages. We generated 2,608 short documents, 7,749 region examples and 654 credit examples from that split. The eight classifiers use 293 trees in 10,434 packed bytes before compression and build-time feature remapping. The retained 20-tree page detector came from v10.3. The new block models used 186,976 overlap labels and 181,426 training-only v9 block labels.
- We used 392 separate pages during development. The chosen model led v9 on that split across title (95.92% vs 93.11%), author (64.49% vs 57.48%), date (94.35% vs 94.07%) and body (94.90% vs 94.13%). These were selection results. Only the new cohort above was blind.
- We sampled public RSS and Atom feeds from ooh.directory, processing up to three entries per publisher. Collection stopped early. We retained all eligible pages from the available pool of 750 records, removing three duplicates and one untitled record. The feed body had to contain at least 100 tokens with at least 85% token coverage on the page. This favors blogs that publish full feeds. The benchmark does not represent the entire web.
- We excluded known training, development and past test publishers. Checks included domain groups and known aliases, URL hashes, HTML hashes, normalized bodies and 5-token shingle Jaccard similarity of at least 0.50 where text was available. Grouping is approximate. Some historical snapshots from the inherited model are unavailable, so unknown publisher relationships or syndicated copies could remain.
- Title and body pass at Unicode-normalized token multiset F1 of at least 0.90. We use visible HTML text when available and plain text otherwise. Author uses exact normalized sets and date uses the calendar day. Missing feed fields are excluded. The measurements cannot establish author abstention quality, and feed handles or dates can differ from visible bylines and local timestamps.
- The benchmark used Node 24.24.0, Python 3.12 and release Rust on Linux x86-64. The shared host used an Intel Xeon Platinum 8573C. Defuddle 0.19.13 used linkedom with Markdown. Readability 0.6.0 used linkedom 0.18.13 or jsdom 26.1.0. The other comparators were Extractus 9.0.1, Trafilatura 2.0.0, Newspaper4k 0.9.6.1, Firecrawl HTML Extractor 0.1.2 and Firecrawl Local 25528c1. The two Firecrawl parsers use local inputs. No hosted APIs were timed.

## Reproduction

See [README.md](README.md) for commands. The code is public. The following SHA-256 digests identify the private artifacts.

| Artifact | SHA-256 |
|---|---|
| Node | `09a27ebabddbb0b26c4b36d1114841ab81e491796ce14b0b914f92d94c648646` |
| Browser | `759ddc0a3bcb63ee9414e78d54ea9824582885fa5f3aaa140f70aa0996b8df6b` |
| Checkpoint | `82446323d9ed5f79a6e37338ffc5d874f62bb84038ab5b094333c4853880b275` |
| Holdout | `7d44501bd549ea509d79da1cc2542723fd42472227b304a1028a71f216cff903` |
