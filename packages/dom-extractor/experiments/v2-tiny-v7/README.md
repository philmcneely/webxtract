# Tiny v7 candidate

Experimental Node.js extractor. This version keeps the Tiny v5 tree models. It replaces the v6 all-or-nothing author veto with a logistic score for each selected name plus structural rules. The selector checks which names share a byline, whether structured metadata corroborates them, and whether they came from navigation or comments. The body selector recovers short stories and filters out related cards, overlays, and end matter. Publication dates can prefer explicit publication metadata over a visible update.

This is a development checkpoint. Tuning on observed failures can overfit page templates. The 90% per-field development result does not establish 90% accuracy on unseen sites. The date can differ from the local calendar day. A structured body fallback has no DOM IDs. Scores on the returned fields come from the underlying models and are uncalibrated after overrides. Some fallback paths use a confidence of zero.

## Use locally

From this directory, install the pinned development dependencies with npm install. Supply a compatible Tiny v5 tiny.bin and a local src/parameters.js from the training procedure. Run npm run build and npm test. Deploy index.mjs alongside tiny.mjs and tiny.bin. The runtime reads HTML strings and accepts an optional URL for context. It never fetches an input URL.

```js
import { extract } from './index.mjs'
const result = await extract(html, { url })
```

The build prints combined raw, gzip level 9 and Brotli sizes. The gzip test uses a strict 100,000 byte limit on the two files compressed separately. Both deployment files contain learned parameters. They stay out of Git.

## Refit the candidate scorer

Use the root project's Python environment with training dependencies. Set PYTHONPATH to the repository root. Run these commands from this directory. The feature builder instruments a temporary copy of the sibling v5 selector. It uses the original, unfiltered v5 decisions during training.

```sh
node train/features.mjs /path/to/private/training-manifest.json
python train/fit.py fit/features.json
npm run build
npm test
```

The manifest is an array. Each row needs split set to train, an HTML path relative to the manifest in path, a url, an authors array, and a group. The original group named train receives a lower positive-example weight than supplemental data. Empty arrays denote known uncredited pages. Keep unknown credits out of training. Fit on a separate corpus and reserve domains before collecting evaluation results.

## Evaluate

Run node benchmark.mjs results/manifest.json followed by python score.py. Each local manifest row contains path, url, sha256 of raw HTML, split, title, target (the author array), day (ISO date or null), body and tech (boolean). A null target marks an unresolved reference and excludes the page from the four-field table. Empty arrays still count. Repeated HTML is rejected. An exact author match requires the complete normalized set, with no extra names. Title and body each require token F1 of at least 0.90. Date equality uses the calendar day. Joint accuracy requires all four fields on one page.

Evaluation sources include [Scrapinghub](https://github.com/scrapinghub/article-extraction-benchmark/tree/4a3bc97), [Trafilatura](https://github.com/adbar/trafilatura/tree/a127766501e450eafaccfffdd8561ba577428d0c/tests), and locally collected non-engineering articles. Scrapinghub provides article text. Its bylines and dates were reviewed separately. Trafilatura samples use independently selected body containers. Hidden duplicate code examples and incorrect container boundaries required corrections. The evaluation contains ambiguous credits and has not received independent human review.

This repository contains source only. Datasets, labels, predictions, the offline reviewer, fitted parameters, and built runtime are private local artifacts. This package is not published to npm.
