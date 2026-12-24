# Webxtract v10.4 and the passage model

The base checkpoint shipped in the JavaScript package starting with 0.0.4. This branch adds a [passage model](#passage-model) to that checkpoint. See [BENCHMARK.md](BENCHMARK.md) for the new blind comparison, compatibility results and limitations.

## Base checkpoint

- Seven new histogram gradient boosting classifiers share the original page detector. The title and date models compare evidence from metadata, headings, microdata and the URL path. The byline model also considers profile and contact links, publisher identity and visible credits. Neither hostnames nor raw class names are tree inputs.
- Two block classifiers vote on article membership. One learns from overlap with publisher text. The other learns from v9 block selections on training pages. A separate classifier learns when v9 considers a page a non-article. It acts as a signal to preserve a complete region. These are imperfect training labels, and the student can inherit mistakes.
- For an article, rich extraction confines the predicted span to a single article or main landmark when it contains selected blocks. It reuses the renderer’s existing preservation of adjacent media and note definitions. Otherwise it ranks whole regions and falls back to HTML landmarks. Inactive tabs cannot become roots. The root features and forest run only on the latter path.
- Candidate generation, HTML cleanup, formatting, and some routing decisions still use handwritten logic. The v10 build omits the old site selector list and length-ratio projection. The earlier v9 implementation kept both.

## Runtime

- The parser records nodes in preorder and closes each subtree's range in one backward pass. A skipped subtree advances the iterator to the end of that range. Detached fragments still use the stack iterator.
- During the build, Acorn identifies the text and quoted-attribute cases in htmlparser2's tokenizer. A delimiter scan skips runs that cannot trigger a state change. The tokenizer still handles each delimiter, entity, comment and special element.
- Each forest's split indices determine which features must be computed. The three block models share the union of their inputs. The build densely renumbers block and document-root slots and writes the corresponding split indices. This optimization leaves the fitted checkpoint unchanged.
- Text alone avoids ranking document roots. Rich extraction reuses the parsed tree, indexes candidate note links and stops walking ancestors already marked for retention.
- The entity table is stored by replacement string. The build checks 2,231 HTML5 names against the pinned decoder. Loading reconstructs the trie once. Node uses Brotli and modern browsers use a deflate stream. Both entries include the parser, renderer and weights.

## Build

Run from `packages/dom-extractor` with Node 24 and Python 3. The public package and runtime.test.mjs run without the private checkpoint. To build this branch, place the private nine-head checkpoint module in `research/v10/weights.js`. Keep that source file and research outputs private. The package build copies only the specialized, compressed inference bundles into the distribution and playground.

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

Each training JSONL record has HTML in `html`, its `url`, reference `body` text and optional `title`, `author`, `date` and `source` fields. A date should be YYYY-MM-DD. The source `rss` selects publisher feed weights. Missing feed authors are unlabeled. Use `null` for confirmed absent authors in annotated Mozilla records. Supply a previous private checkpoint as `PAGE_WEIGHTS`. Use the v9 distribution as `TEACHER`, archived before rebuilding the package. The teacher is only used to generate training labels for the base model.

Set `PASSAGE_TRAIN` to a separate training JSONL with `html`, reference `body` and optional `url`. To keep the base model frozen, skip the steps through `train.py` and pass the archived eight-head module as the first argument to `train_passage.py`. In that case use a fresh export file and pass `--passage-only` to `check-export.mjs`. The training scripts write to `research/v10/weights.js`, so keep an independent copy of the base module.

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
node "$d/passages.mjs" "$PASSAGE_TRAIN" > "$work/passages.rows"
CHECK_EXPORT="$work/export.jsonl" OMP_NUM_THREADS=3 \
  python3 "$d/train_passage.py" "$d/weights.js" "$work/passages.rows"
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
git show d36223f0ce1a75ba93f9a2eb30f6441e06b8690d:packages/dom-extractor/dist/index.js > baseline.mjs
python3 "$b/webmain.py" en "$inputs/WebMainBench_545.jsonl" "$inputs/lid.176.ftz" > en.jsonl
python3 "$b/webmain.py" zh "$inputs/webmainbench.jsonl" "$inputs/lid.176.ftz" > zh.jsonl
node "$b/body.mjs" en.jsonl baseline.mjs dist/index.js
node "$b/body.mjs" zh.jsonl baseline.mjs dist/index.js --pairs
```

The calibrated subset supplies English Markdown references. For Chinese, use visible text from the annotated subtree and exclude the ten news publisher domains above. Language identification runs on reference content. The extractor receives only the URL and page HTML with annotation markers removed. English uses normalized word overlap and Chinese uses character bigrams. These are Webxtract regression metrics. They differ from the official WebMainBench scoring protocol.

### Earlier comparison from `4f15e21` to `d36223f`

| Simple text | Pages | Mean F1 before | Mean F1 after | Passes before | Passes after | Empty before | Empty after |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| WebMainBench English | 453 | 83.50% | 84.16% | 320 | 323 | 23 | 19 |
| WebMainBench Chinese | 674 | 77.38% | 78.36% | 432 | 434 | 50 | 41 |
| Chinese financial news | 1,024 | 94.06% | 94.63% | 922 | 924 | 16 | 9 |

Compared with `4f15e21`, all 20 recovered text results improved F1 and seven crossed the pass threshold. Rendered Markdown scores were unchanged on all 2,151 pages. These inputs have body labels only. They cannot establish whether metadata on newly recovered pages is correct. The corpora were used for regression checks during development and should not be described as a blind evaluation.

## Passage model

A long paragraph can look like an isolated fragment when menus and sidebars dominate the page. Following Readability's approach to scoring ancestors, we accumulate unlinked prose in nearby containers, discount distant ancestors and reduce the weight of link-heavy regions. The passage classifier sees how each block relates to the strongest region on its own page. It can recover substantial text the original two classifiers missed.

Trafilatura's comparison of alternative extractions motivated a selective second opinion. We first score substantial, previously omitted passages. If the original selection is empty or the models disagree about enough text, we reconsider the full selection. The routing thresholds, short-story recovery and handling of layout tables and trailing navigation are handwritten. Neither competitor supplies training predictions or runs inside Webxtract. The bundle uses only the synchronous Markdown lexer, parser and renderer to make room for the new trees.

### Training and isolation

We kept the original eight classifiers frozen. The new classifier has 40 boosted trees with up to nine leaves each. Its 281,345 block examples came from 2,070 pages in the [HTML boilerplate training split](https://huggingface.co/datasets/williambrach/html-boilerplate-labeled/tree/d1c7c61140e9c6461c7db34efacbcb93fc13ecf3). Of 3,153 available training pages, we set aside 1,050 and excluded 33 possible overlaps with evaluation data using HTML hashes, normalized reference hashes and sampled seven-word sequences. This screen can miss duplicates. The labels estimate block membership by matching tokens to reference text. Repeated text can produce noisy labels.

The three main datasets were regression checks throughout development. We reserved the WCXB test articles for scoring after selecting the candidate. We checked for overlap with the new training set, but the inherited page detector lacks a complete historical training manifest. These results cannot establish complete historical isolation.

### Body results

Each cell shows Simple / rendered Markdown mean F1 in percent. The pooled row weights every page equally. Empty results and extraction errors count as zero. The previous bundle is `d36223f`. Markdown scores measure text coverage only.

| Dataset | Pages | Previous | Passage model | Readability | Trafilatura |
| --- | ---: | ---: | ---: | ---: | ---: |
| WebMainBench English | 453 | 84.16 / 86.35 | 86.97 / 87.75 | 86.62 / 86.73 | 85.29 / 84.85 |
| WebMainBench Chinese | 674 | 78.36 / 80.59 | 83.86 / 84.12 | 83.77 / 83.57 | 81.06 / 80.56 |
| Chinese financial news | 1,024 | 94.63 / 93.35 | 95.42 / 94.64 | 93.64 / 93.63 | 88.27 / 88.21 |
| Three datasets pooled | 2,151 | 87.33 / 87.88 | 90.02 / 89.89 | 89.07 / 89.02 | 85.38 / 85.11 |
| WCXB test articles | 256 | 93.48 / 95.15 | 95.32 / 95.21 | 93.87 / 94.28 | 94.61 / 94.45 |
| Newspaper | 141 | 74.68 / 75.41 | 77.73 / 77.21 | 79.85 / 79.83 | 78.86 / 78.54 |

We used Readability 0.6.0 with linkedom 0.18.13, taking textContent or passing content to Turndown 7.2.5. Trafilatura 2.0.0 ran offline with comments disabled, links enabled only for Markdown, and no metadata. These are local reruns. Results can differ with parser, conversion settings and dataset subsets. For [WCXB](https://github.com/Murrough-Foley/web-content-extraction-benchmark) we selected the primary article type and main_content reference. For [Newspaper](https://github.com/codelucas/newspaper) we paired the available HTML and text files by stem. We excluded empty or oversized inputs and duplicate HTML or references within each set.

On the 2,151 pages, the paired mean difference versus Readability was +0.95 percentage points for Simple and +0.87 for Markdown. Approximate 95% intervals from 3,000 paired page bootstrap draws were +0.29 to +1.60 and +0.23 to +1.51. These intervals ignore publisher clustering and development selection. The small differences on each WebMainBench language alone are inconclusive.

### Costs and failure cases

- On the three main sets, empty Simple results fell from 69 to 28. At F1 ≥ 0.90, 42 pages crossed upward and six downward in Simple. Markdown gained 69 and lost four.
- Across 13 checks (6,468 page evaluations including development fixtures), mean F1 held or improved against the previous bundle on every set. Readability still led on Newspaper in both formats and on two multilingual WebMainBench samples in Simple (477 and 49 pages). The 13 checks include overlapping sources and are not a single blind test.
- On 320 WCXB development product, collection and listing pages, positive article decisions rose from 262 to 272 (12 new, two reversed). The page classifier weights stayed fixed, but prose recovery can override a rejection. Article detection on these pages remains weak.
- The 250 Defuddle development fixtures retained 236 exact Markdown matches and 249 rendered Markdown passes. Title, author and date pass counts held at 244/250, 59/61 and 47/50 on the available labels.
- The Node bundle is 99,003 bytes gzipped and the browser bundle is 99,693. On a sample of 2,048 training blocks the mean absolute probability change after quantization was 0.00090, with one decision crossing 0.5.

Three timed passes ran on the same shuffled 2,151 pages with 42 warmups per format, alternating bundle order and reversing traversal on the second pass. Times are nearest-rank percentiles of per-page medians in milliseconds. They include HTML parsing and extraction, excluding input reads and scoring.

| Format | Bundle | p50 | p90 | p95 |
| --- | --- | ---: | ---: | ---: |
| Simple | Previous | 2.094 | 6.223 | 7.143 |
| Simple | Passage model | 2.165 | 6.354 | 7.529 |
| Markdown | Previous | 3.746 | 9.989 | 12.778 |
| Markdown | Passage model | 3.857 | 10.054 | 12.914 |
