# Webxtract v10.4

This checkpoint powers the JavaScript package starting with 0.0.4. See [BENCHMARK.md](BENCHMARK.md) for the new blind comparison, compatibility results and limitations.

## What changed

- Seven new histogram gradient boosting classifiers share the original page detector. The title and date models compare evidence from metadata, headings, microdata and the URL path. The byline model also considers profile and contact links, publisher identity and visible credits. Neither hostnames nor raw class names are tree inputs.
- Two block classifiers vote on article membership. One learns from overlap with publisher text. The other learns from v9 block selections on training pages. A separate classifier learns when v9 considers a page a non-article. It acts as a signal to preserve a complete region. These are imperfect training labels, and the student can inherit mistakes.
- For an article, rich extraction confines the predicted span to a single article or main landmark when it contains selected blocks. It reuses the renderer’s existing preservation of adjacent media and note definitions. Otherwise it ranks whole regions and falls back to HTML landmarks. Inactive tabs cannot become roots. The root features and forest run only on the latter path.
- Candidate generation, HTML cleanup, formatting, and some routing decisions still use handwritten logic. The v10 build omits the old site selector list and length-ratio projection. The earlier v9 implementation kept both.

## Runtime

- The parser records nodes in preorder and closes each subtree's range in one backward pass. A skipped subtree advances the iterator to the end of that range. Detached fragments still use the stack iterator.
- During the build, Acorn identifies the text and quoted-attribute cases in htmlparser2's tokenizer. A delimiter scan skips runs that cannot trigger a state change. The tokenizer still handles each delimiter, entity, comment and special element.
- Each forest's split indices determine which features must be computed. The two block models share the union of their inputs. The build densely renumbers block and document-root slots and writes the corresponding split indices. This optimization leaves the fitted checkpoint unchanged.
- Text alone avoids ranking document roots. Rich extraction reuses the parsed tree, indexes candidate note links and stops walking ancestors already marked for retention.
- The entity table is stored by replacement string. The build checks 2,231 HTML5 names against the pinned decoder. Loading reconstructs the trie once. Node uses Brotli and modern browsers use a deflate stream. Both entries include the parser, renderer and weights.

## Build

Run from `packages/dom-extractor` with Node 24 and Python 3. The public package and runtime.test.mjs run without the private checkpoint. To build v10.4, place the private checkpoint module in `research/v10/weights.js`. Keep that source file and research outputs private. The package build copies only the specialized, compressed inference bundles into the distribution and playground.

```sh
npm install
node --test research/v10/runtime.test.mjs
npm run build
node research/v10/verify.mjs
npm test
```

```js
import { extract } from "./research/v10/build/node.mjs";
const article = await extract(html, { url });
const doc = await extract(html, { url, formats: ["text", "markdown", "html"] });
const note = await extract(html, { url, formats: ["markdown"], frontmatter: true });
```

The browser entry is `browser.mjs` and requires top-level await and DecompressionStream. The optional Node worker adapter imports the same Node entry. The release number and elapsed time are the only fields excluded from differential checks.

## Retrain locally

Use Node 24, Python 3.12, NumPy 2.3.5 and scikit-learn 1.8.0. Keep raw pages, generated labels, fitted weights and builds outside Git. The corpus and the original page detector weights are private. The public scripts describe how to train with your own labelled data. Preserve publisher groups across splits before creating any augmented examples. Treat earlier evaluation pages used for fitting as training data permanently.

Each training JSONL record has HTML in `html`, its `url`, reference `body` text and optional `title`, `author`, `date` and `source` fields. A date should be YYYY-MM-DD. The source `rss` selects publisher feed weights. Missing feed authors are unlabeled. Use `null` for confirmed absent authors in annotated Mozilla records. Supply a previous private checkpoint as `PAGE_WEIGHTS`. Use the v9 distribution as `TEACHER`, archived before rebuilding the package. The teacher is only used to generate training labels.

```sh
d=research/v10
work=$(mktemp -d)
python3 "$d/synth.py" "$TRAIN" > "$work/short.jsonl"
python3 "$d/augment.py" "$TRAIN" > "$work/regions.jsonl"
python3 "$d/credits.py" "$TRAIN" > "$work/credits.jsonl"
cat "$TRAIN" "$work/short.jsonl" > "$work/mixed.jsonl"
node "$d/rows.mjs" "$work/regions.jsonl" > "$work/regions.rows"
node "$d/rows.mjs" "$work/mixed.jsonl" "$TEACHER" > "$work/mixed.rows"
node "$d/rows.mjs" "$work/credits.jsonl" > "$work/credits.rows"
CHECK_EXPORT="$work/export.jsonl" OMP_NUM_THREADS=3 OPENBLAS_NUM_THREADS=1 \
  python3 "$d/train.py" "$PAGE_WEIGHTS" "$work/regions.rows" "$work/mixed.rows" "$work/credits.rows"
node "$d/check-export.mjs" "$work/export.jsonl"
node "$d/build.mjs"
node "$d/bench/parity.mjs" --source "$d/build/node.mjs" "$d/build/browser.mjs" dev.jsonl
```

The generated `data-label` attribute identifies ground truth for synthetic regions only. No feature reads it. The exporter rounds split thresholds and leaf values. The export check compares sampled predictions to unquantized Python probabilities. The parity check separately compares the quantized, full-feature source with the optimized builds. A v10.3 checkpoint has a different layout and cannot be loaded as a v10.4 runtime.

## Benchmark

Use a local corpus with one JSON object per line. Provide `id`, `url`, `html`, `title`, `author`, `date` and `body`. Dates are YYYY-MM-DD. Missing labels are empty strings. The benchmark never downloads article pages.

For a new split, pair each full-feed record in `<id>.json` with its raw `<id>.html`. Use the SHA-256 of the URL as the ID. Collect publisher entries with at least 100 reference tokens and at least 85% multiset reference-token coverage in the page before running the split. Supply an exclusion list of known publisher groups and comparison corpora. The URL grouping function is an approximation and does not resolve publisher ownership.

```sh
d=research/v10
b=$d/bench
python3 "$b/freeze.py" locked.jsonl incoming --deny known-hosts.txt --exclude prior.jsonl
```

Set `BASELINE` to the private v10.3 Node entry. Set `OLDER` to the optional v10.1 entry or leave it empty. Use a Python 3.12 virtual environment. The Rust setup downloads a pinned Firecrawl source archive, extracts the standalone Local parsing path, and builds it with Cargo. Firecrawl is an external benchmark dependency. Its source and binary are excluded from this repository. The benchmark also runs the separate native Firecrawl npm extractor.

```sh
npm ci --prefix "$b"
python3 -m pip install -r "$b/requirements.txt"
python3 -m nltk.downloader punkt_tab
sh "$b/rust/setup.sh"
WARMUP=48 ROUNDS=1 sh "$b/run.sh" locked.jsonl results "$BASELINE" "$OLDER" > summary.json
node "$b/dev.mjs" locked.jsonl 3 "$BASELINE" "$d/build/node.mjs"
```

For historical v9 comparisons, provide a separate archived v9 distribution. Use the unchanged distribution at 910e70f before running npm run build. Keep per-page results local. The paired command alternates model order and input direction and counts errors per engine. Add `--parity` before the corpus argument for comparisons that also require field equality. It also reports per-page medians using a lower order statistic. The main comparison uses nearest-rank percentiles.

To score the development fixtures, point `DEFUDDLE` to a checkout of kepano/defuddle at aabdc3156a69a45a14fce20b9e4d6c6f571dfb0d.

```sh
node "$b/fixtures.mjs" "$DEFUDDLE" > fixtures.jsonl
WARMUP=12 python3 "$b/time_all.py" fixtures.jsonl fixture-results 1 \
  "final=text,markdown,html:$d/build/node.mjs" "previous=document:$BASELINE" \
  defuddle
node "$b/score.mjs" fixtures.jsonl fixture-results
```

To reproduce the optional paired confidence intervals, install NumPy in the virtual environment and keep the group counts private.

```sh
TZ=UTC node "$b/score.mjs" locked.jsonl results groups.json > summary.json
python3 "$b/intervals.py" groups.json
```

## Chinese article benchmark

Run from `packages/dom-extractor` after installing the development dependencies.
Use [the Chinese news corpus](https://github.com/wwwxmu/Dataset-for-web-main-content-extraction/tree/3ee3b06afbf0ccccf02114fcc1ce84651fe4425e)
at the linked revision. The benchmark reads the raw HTML and manually labeled bodies locally.
It skips empty labels, forbidden responses and duplicate HTML, leaving 1,024 pages from ten publishers.

```sh
node research/v10/bench/chinese.mjs /path/to/corpus
# Optional comparison tools, installed only in the benchmark directory
npm install --prefix research/v10/bench --no-save --package-lock=false --ignore-scripts @mozilla/readability@0.6.0 linkedom@0.18.15 turndown@7.2.5 defuddle@0.19.13
node research/v10/bench/chinese.mjs /path/to/corpus readability
node research/v10/bench/chinese.mjs /path/to/corpus defuddle
```

A pass requires multiset F1 of at least 0.90 on normalized character bigrams.
The Markdown score measures rendered text coverage. It cannot assess heading levels, links,
images or formatting fidelity. The timer includes HTML parsing and requested output conversion
after 32 warmups. File reads, Markdown rendering for scoring, and scoring itself are excluded.
Use this corpus for regression testing. Its examples informed development and are concentrated in financial news.

## Paired body regression check

Run from `packages/dom-extractor`. The comparison takes two compiled bundles and a UTF-8 JSONL file. Each row needs `html`, an optional `url`, and either a plain `body` reference or a `markdown` reference. Markdown references and predictions are rendered to text. The script counts each page once per format and reports gains and losses separately at F1 ≥ 0.90. Empty predictions receive zero. `lower` counts any decrease in F1, even if the page still passes. `changedMetadata` counts changes to title, authors or publication day, regardless of correctness.

To reproduce the public WebMainBench checks, download [the two JSONL files](https://huggingface.co/datasets/opendatalab/WebMainBench/tree/5da0972e9b58d0c7891ae75053ced97c268f52e3) and [lid.176.ftz](https://dl.fbaipublicfiles.com/fasttext/supervised-models/lid.176.ftz). Use a Python environment with `fasttext-wheel` and `lxml`. Set `inputs` to the directory containing those files.

```sh
b=research/v10/bench
git show 4f15e2151e48e41b10e586a532bed498c56507b9:packages/dom-extractor/dist/index.js > baseline.mjs
python3 "$b/webmain.py" en "$inputs/WebMainBench_545.jsonl" "$inputs/lid.176.ftz" > en.jsonl
python3 "$b/webmain.py" zh "$inputs/webmainbench.jsonl" "$inputs/lid.176.ftz" > zh.jsonl
node "$b/body.mjs" en.jsonl baseline.mjs dist/index.js
node "$b/body.mjs" zh.jsonl baseline.mjs dist/index.js --pairs
```

The calibrated subset supplies English Markdown references. For Chinese, use visible text from the annotated subtree and exclude the ten news publisher domains above. Language identification runs on reference content. The extractor receives only the URL and page HTML with annotation markers removed. English uses normalized word overlap and Chinese uses character bigrams. These are Webxtract regression metrics. They differ from the official WebMainBench scoring protocol.

| Simple text | Pages | Mean F1 before | Mean F1 after | Passes before | Passes after | Empty before | Empty after |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| WebMainBench English | 453 | 83.50% | 84.16% | 320 | 323 | 23 | 19 |
| WebMainBench Chinese | 674 | 77.38% | 78.36% | 432 | 434 | 50 | 41 |
| Chinese financial news | 1,024 | 94.06% | 94.63% | 922 | 924 | 16 | 9 |

Compared with `4f15e21`, all 20 recovered text results improved F1 and seven crossed the pass threshold. Rendered Markdown scores were unchanged on all 2,151 pages. These inputs have body labels only. They cannot establish whether metadata on newly recovered pages is correct. The corpora were used for regression checks during development and should not be described as a blind evaluation.
