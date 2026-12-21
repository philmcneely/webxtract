# Webxtract

Extract an article's title, byline, publication date and body from a raw HTML string. Fetching the page and running client-side JavaScript are up to the caller.

This repository contains source code only. Weights, corpora, labels, generated bundles and local evaluations stay outside Git. Webxtract is private and no npm release has been made from this repository.

## V2

The JavaScript runtime is in `packages/dom-extractor`. The Python reference implementation lives in `eng_universe/extraction/v2` to preserve existing imports. Model preparation, training and evaluation are under `modeling/dom_extractor/v2`. No search engine services are required.

With an existing local V2 checkpoint, use Node 20+ and Python 3.12 from the repository root.

```sh
uv sync
uv run python packages/dom-extractor/scripts/export_v2_bundle.py \
  --bundle eng_universe/extraction/checkpoints/v2_semantic_bundle.npz \
  --output packages/dom-extractor/src/v2-model.generated.js
cd packages/dom-extractor
npm install
npm run build
npm test
```

```js
import { extractV2 } from './dist/index.js'
const result = await extractV2(html, {url})
console.log(result.title, result.authors, result.publishedAt, result.bodyText)
```

For training, install the optional Python dependencies with `uv sync --extra train`. Supply your own labeled data and keep evaluation sites separate from the fit split.

## Tiny

Under `packages/dom-extractor/experiments/`, `v2-tiny` contains the original distillation and size search. `v2-tiny-v5` adds structural filtering, metadata recovery and faster tree evaluation. The standalone playground sources in `v2-playground` require local runtime exports, a sample pack and reference outputs. They are preserved for development.

From `v2-tiny-v5`, supply a matching local `tiny.bin`, then run `npm install`, `npm run build` and `npm test`. The two runtime files are `tiny.mjs` and `tiny.bin`. Keep them together. The size limit is 100,000 bytes total after compressing each file with gzip level 9. The Node API accepts raw HTML and an optional URL.

```js
import { extractV2 } from './tiny.mjs'
const article = await extractV2(html, { url })
```

## Experimental author presence classifier

[Tiny v6](packages/dom-extractor/experiments/v2-tiny-v6) tests whether a whole byline should be discarded. Keep v5 as the baseline. The new classifier cannot remove an unrelated link while preserving a valid author in the same prediction. Compare it against v5 using the benchmark scripts before deploying.

To run the Python suite from the root, use `uv run --extra train --extra test python -m pytest tests/extraction`. The checkpoint integration test is skipped without the local model. All package manifests are private to guard against accidental npm publication.
