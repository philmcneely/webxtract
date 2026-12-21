# Tiny v8

This experimental Node extractor takes an HTML string and an optional URL for context. It never fetches the page. The URL helps disambiguate dates and titles. Use index.mjs and the two locally built files together.

```js
import { extract } from './index.mjs'
const article = await extract(html, { url })
const { title, authors, publishedAt, bodyText, authorPresence } = article
```

The source repository excludes HTML, labels, trained parameters, generated bundles and benchmark outputs. A checkout alone cannot run inference. For a local build with an existing v8 checkpoint, put tiny.bin in this directory, install development dependencies with npm install, run npm run build and then npm test. The budget test sums the size of tiny.mjs and tiny.bin compressed separately with gzip level 9 and requires fewer than 100,000 bytes.

## What changed

- The article, title and date forests come from the v7 checkpoint. Additional article recovery checks look for a headline and several strong prose paragraphs.
- A new body classifier uses neighboring paragraphs and 29 additional features about the DOM containers. Those features include prose concentration and link density. Body labels use known block IDs where available and align reference phrases elsewhere. Training emphasizes high-impact paragraphs and v7 errors.
- The author classifier ranks names twice. The second pass learns from predictions on sites excluded from the first pass's fit. It checks competition from other names, including names in the same or nearby elements. Earlier false positives and high-scoring incorrect candidates receive extra weight.
- The byline presence model gets one training row per page, including pages without candidates. It sees the top candidate, feature maxima and aggregate scores. When presence is below 0.20, a name needs 0.70 instead of 0.50. A name can still pass on strong local evidence. These scores are uncalibrated.
- The v7 name filters and logistic refinement are removed. A smaller selection function handles distant suggestions, biographies, linked teasers and single-block stories. Title and date fallbacks remain. A structured body fallback can return text without DOM IDs.

## Private inputs and training

Run from this directory, with an absolute DATA directory outside Git. Set PYTHONPATH to the repository root. The training environment needs Python 3.12, NumPy, scikit-learn 1.8 and the root project dependencies. The binary exporter uses scikit-learn's private predictor layout. Use a compatible sibling v7 source tree with its private parameters.js and tiny.bin.

The original inputs include private legacy examples and URLs. For a fresh split, provide legacy.json as an array of training records with id, src, path, url, type, title, author, date, body and optional keep (body block IDs) or authorOnly. Include prior-domains.json with every previously seen registrable domain. Keep the WCXB file index in meta.json, paired files under wc/dev and wc/test as ID.json and ID.html.gz, and the second benchmark under andy/labels.json and andy/ID.html. Keep the archive inventory fixed. Changing it creates a different experiment.

- [WCXB by Murrough Foley](https://github.com/Murrough-Foley/web-content-extraction-benchmark/tree/c039d5ee9f5a3a984a0e167e63aacd04e76e78a9) supplied extraction targets and archived HTML. The adapter normalizes field names, selects article and documentation pages and aligns article text to DOM blocks. [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Original site content retains its own rights.
- [AndyTheFactory article extraction dataset](https://github.com/AndyTheFactory/article-extraction-dataset/tree/cf3e2959ffc4fde13e0714d2b6d50c2bd220ed3b) supplied evaluation pages only. See the upstream terms before using the archives.

```sh
here=$PWD
(
  cd "$DATA" || exit 1
  node "$here/train/plan.cjs" && shasum -a 256 plan.json > plan.sha
  node "$here/train/assemble.cjs" lock && shasum -a 256 train.json valid.json blind.json > partitions.sha
)
python3 train/mask.py "$DATA"
sh train/retrain.sh "$DATA"
node train/ablate.mjs "$DATA"
python3 train/valid.py "$DATA" fit/second.pred.json fit/oldAuthors.json fit/oldBlocks.json fit/noGate.json
```

Use a clean output directory for retraining. The training script instruments v7 on development inputs, fits a body model, then collects the new first-stage features and refits the author models. To compare real-only data or remove hard-negative weighting, use RETRACE=1 with train/auth.py and the --real-only or --no-mining switches. Use a separate build directory for each variant. Synthetic pages come exclusively from training examples with their author references removed. Their body text is never used to train or evaluate the body model.

## Blind evaluation

Reserve evaluation domains before fitting. Choose one archive per site, skipping prior sites and exact duplicates. This split permits no site, HTML hash or normalized body hash overlap among the three partitions. The benchmark includes only articles, so its results do not measure rejection of homepages or other non-articles. Do not tune on these results or call another pass on the same sites blind.

Set LARGE_JS to an absolute path to the built full extractor if available. Set TRAF_PY and NEWS_PY to Python executables with Trafilatura 2.2.0 and Newspaper4k 0.9.6 respectively. Run in an offline environment. Use original HTML bytes for hash verification, decode as UTF-8 and pass the original URL to every adapter. Keep the same corpus and scoring rules across all runs.

```sh
python3 bench/lock.py "$DATA"
for model in v8 v7 large readability extractus; do node bench/run.mjs "$DATA" "$model"; done
"$TRAF_PY" bench/run.py "$DATA" trafilatura
"$NEWS_PY" bench/run.py "$DATA" newspaper
shasum -a 256 -c results/frozen.sha256
python3 bench/score.py "$DATA" v8 v7 large readability extractus trafilatura newspaper
python3 bench/audit.py "$DATA"
python3 bench/review.py "$DATA"
```

Title and body require token-multiset F1 of at least 0.90 per page. The metric ignores word order and formatting. The author score requires exact normalized name sets. Splitting on commas can conflate credentials and names. Dates compare calendar days. Empty labels count as absent, including missing dates marked NaT. Partial dates cannot establish an exact day. Errors and rejected articles fail all four fields. The scorer prints paired bootstrap intervals for percentage-point differences.

The offline reviewer displays original labels, predictions, HTML credit evidence and body precision and recall. Missing source labels can disagree with visible credits and structured metadata. Review these separately and preserve the locked scores. The reviewer embeds article text and should stay private.
