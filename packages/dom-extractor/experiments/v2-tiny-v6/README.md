# Tiny v6

This experiment adds a logistic classifier after v5 selects a set of names. It can suppress the entire set. It cannot split a byline, repair a name, or remove just one false candidate. Explicit structured credits bypass the veto to protect metadata-only authors. A veto returns an empty array, a null byline confidence and bylineSuppressed set to true.

## Build and test

From this directory, run npm install, supply a compatible tiny.bin and src/parameters.js locally, then run npm run build and npm test. The two deployment files are tiny.mjs and tiny.bin. The package targets Node 20 and newer. The JavaScript includes the trained classifier, so both deployment files must stay out of source control.

## Training procedure

Use the Python environment from the project root with training dependencies. Run commands here with PYTHONPATH pointing to the repository root. The local labeled article directory has a manifest.json with pages containing split, page_id, is_article, url, html_path and label_path. Label files contain an authors array. Only training articles are used.

The supplemental data and benchmark inputs come from the [Scrapinghub article extraction benchmark](https://github.com/scrapinghub/article-extraction-benchmark/tree/4a3bc97). Local train/supplement.json contains an array of id, url and binary label records. Local train/templates.json contains eight HTML fragments for unrelated byline-like elements in navigation, sidebars, footers and comments. The same distractor is inserted into both variants of a page. Keep these inputs outside Git.

```sh
python train/prepare.py "$LABELED" "$ARCHIVE" fit
python train/distractors.py fit
node train/features.mjs fit
python train/fit.py fit/features.json
npm run build
npm test
```

Generate the training directory from scratch on each run. The classifier uses host-grouped six-fold validation on pages where Tiny proposed a name. Synthetic removal can leave traces or lose context. Evaluate on unmodified pages from separate sites before relying on the results.

## Evaluation

Use locally built checkpoints in this directory and the sibling original Tiny and Tiny v5 directories. Keep benchmarks/reference.json local. Each reference includes id, url, site, sha256 of decompressed HTML, title, authors and day. The public archive supplies body text. The comparison uses five warm passes with rotating order, one per runtime. Raw predictions are local only.

```sh
npm install --no-save @mozilla/readability@0.6.0 linkedom@0.18.13 jsdom@26.1.0
node benchmarks/build-readability.mjs .work/adapters
node benchmarks/run.mjs "$ARCHIVE" .work/adapters results
python benchmarks/score.py "$ARCHIVE" results
```

Names require exact normalized set equality, dates require the publication day, and title and body require token F1 of at least 0.90. Count an article as complete only if all four pass. The comparison includes HTML parsing. Browser extensions with a DOM already available have a different cost model.
