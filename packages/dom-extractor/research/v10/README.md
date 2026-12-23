# Webxtract v10.3

This experimental runtime uses the frozen v10.1 decision forests. The v9 package entry point stays the default. See [BENCHMARK.md](BENCHMARK.md) for end-to-end latency, extraction scores and limitations.

## What changed

- The parser records nodes in preorder and closes each subtree's range in one backward pass. A skipped subtree advances the iterator to the end of that range. Detached fragments still use the stack iterator.
- During the build, Acorn identifies the text and quoted-attribute cases in htmlparser2's tokenizer. A delimiter scan skips runs that cannot trigger a state change. The tokenizer still handles each delimiter, entity, comment and special element.
- Each forest's split indices determine which features must be computed. The two block models share the union of their inputs. The build densely renumbers block and document-root slots and writes the corresponding split indices. Thresholds, leaf values, tree order and model decisions stay the same.
- Article mode avoids ranking document roots. Document mode reuses the parsed tree, indexes candidate note links and stops walking ancestors already marked for retention.
- The entity table is stored by replacement string. The build checks 2,231 HTML5 names against the pinned decoder. Loading reconstructs the trie once. Node uses Brotli and modern browsers use a deflate stream. Both entries include the parser, renderer and weights.

## Build

Run from `packages/dom-extractor` with Node 24 and Python 3. The public package and runtime.test.mjs run without the private checkpoint. To build v10.3, place the private checkpoint module in `research/v10/weights.js`. This file and the build output are ignored by Git. Keep both private.

```sh
npm install
node --test research/v10/runtime.test.mjs
node research/v10/build.mjs
node research/v10/verify.mjs
npm test
node research/v10/regression.mjs
```

The last command redirects the package's extraction imports to the experimental build. It runs the existing assertions unchanged. Both v10.1 and v10.3 fail the same three cases involving a conversation heading and note attachments. The v9 package passes all 82 checks.

```js
import { extract } from "./research/v10/build/node.mjs";
const article = await extract(html, { url });
const doc = await extract(html, { url, mode: "document" });
```

The browser entry is `browser.mjs` and requires top-level await and DecompressionStream. The optional Node worker adapter imports the same Node entry. The release number and elapsed time are the only fields excluded from differential checks.

## Benchmark

Use a local corpus with one JSON object per line. Provide `id`, `url`, `html`, `title`, `author`, `date` and `body`. Dates are YYYY-MM-DD. Missing labels are empty strings. The benchmark never downloads article pages.

For a new split, pair each full-feed record in `<id>.json` with its raw `<id>.html`. Use the SHA-256 of the URL as the ID. Collect publisher entries with at least 100 reference tokens and at least 85% multiset reference-token coverage in the page before running the split. Supply an exclusion list of known publisher groups and comparison corpora. The URL grouping function is an approximation and does not resolve publisher ownership.

```sh
d=research/v10
b=$d/bench
python3 "$b/freeze.py" locked.jsonl incoming --deny known-hosts.txt --exclude prior.jsonl
node "$b/parity.mjs" "$BASELINE" "$d/build/node.mjs" "$d/build/browser.mjs" locked.jsonl
```

Set `BASELINE` to the private v10.1 Node entry. Use a Python 3.12 virtual environment. The Rust setup downloads a pinned Firecrawl source archive, extracts the standalone Local parsing path, and builds it with Cargo. Firecrawl is an external benchmark dependency. Its source and binary are excluded from this repository. The benchmark also runs the separate native Firecrawl npm extractor.

```sh
npm ci --prefix "$b"
python3 -m pip install -r "$b/requirements.txt"
python3 -m nltk.downloader punkt_tab
sh "$b/rust/setup.sh"
WARMUP=48 ROUNDS=1 sh "$b/run.sh" locked.jsonl results "$BASELINE" > summary.json
node "$b/dev.mjs" locked.jsonl 3 "$BASELINE" "$d/build/node.mjs"
```

The comparative command uses the checked-in v9 distribution. Use the unchanged distribution at d633230 for exact reproduction. Keep per-page results local. The paired command alternates model order and input direction and checks field equality. It also reports per-page medians using a lower order statistic. The main comparison uses nearest-rank percentiles.

To score the development fixtures, point `DEFUDDLE` to a checkout of kepano/defuddle at aabdc3156a69a45a14fce20b9e4d6c6f571dfb0d.

```sh
node "$b/fixtures.mjs" "$DEFUDDLE" > fixtures.jsonl
WARMUP=12 python3 "$b/time_all.py" fixtures.jsonl fixture-results 1 \
  "final=document:$d/build/node.mjs" "previous=document:$BASELINE" \
  v9=document:dist/index.js defuddle
node "$b/score.mjs" fixtures.jsonl fixture-results
```

To reproduce the optional paired confidence intervals, install NumPy in the virtual environment and keep the group counts private.

```sh
TZ=UTC node "$b/score.mjs" locked.jsonl results groups.json > summary.json
python3 "$b/intervals.py" groups.json
```
