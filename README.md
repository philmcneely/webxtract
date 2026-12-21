# Webxtract

Extract the title, authors, publication date and body from an HTML string. Both JavaScript and Python run locally. Pass the page URL for context. Webxtract does not fetch it or run scripts on the page.

## JavaScript

With the Node package built locally, run `node examples/extract.mjs` from the repository root. The [sample HTML](examples/article.html) includes navigation, a byline and a sharing link.

```js
import { readFile } from 'node:fs/promises'
import { extract } from 'webxtract'

const html = await readFile('examples/article.html', 'utf8')
const url = 'https://example.org/blog/batched-writes'
const { title, authors, publishedAt, bodyText } = await extract(html, { url })

console.log(JSON.stringify({ title, authors, publishedAt, bodyText }, null, 2))
```

The [runnable example](examples/extract.mjs) imports the local build directly, so it works before publication. Its output is shown below.

```json
{
  "title": "Why we batched our writes",
  "authors": [
    "Tae Kim"
  ],
  "publishedAt": "2026-05-04",
  "bodyText": "Our crawler used to write one row per request. Most of its time went into waiting for the database to reply.\n\nWe grouped the rows into batches of 100. The same worker could now save a hundred articles in a single round trip."
}
```

![Terminal output from the JavaScript example](docs/extract.png)

## Python

Run this from the repository root with the Python dependencies and a local checkpoint installed.

```python
from pathlib import Path
from webxtract import extract

html = Path("examples/article.html").read_text(encoding="utf-8")
article = extract(html, url="https://example.org/blog/batched-writes")
print(article.title, article.authors, article.published_at, article.body_text)
```

Authors are returned as a list. A missing byline yields an empty list. Missing dates yield `null` in JavaScript and `None` in Python. Dates use the calendar format YYYY-MM-DD.

## Local setup

The source repository excludes model weights, datasets and built runtimes. No npm or PyPI package has been published from this repository. You need an existing compatible checkpoint to run extraction.

1. Use Node.js 20+ and Python 3.12+. From the repository root, run `uv sync`.
2. Set `WEBXTRACT_CHECKPOINT` to the absolute path of your semantic model archive. Python accepts this path through `extract(html, bundle_path=...)` or uses the default local checkpoint.
3. Build the Node package with the commands below. Install the resulting local package in a consumer app with `npm install /path/to/webxtract/packages/dom-extractor`.

```sh
cd packages/dom-extractor
uv run python scripts/export_bundle.py --bundle "$WEBXTRACT_CHECKPOINT"
npm install
npm run build
npm test
cd ../..
node examples/extract.mjs
```

For a smaller JavaScript runtime, the Tiny experiments under `packages/dom-extractor/experiments` have their own checkpoints. The current Tiny package entry point also exposes `extract(html, { url })`. Keep the entry point, built JavaScript and binary weights together.

For training, run `uv sync --extra train`. Keep evaluation domains separate from training. Run the Python tests with `uv run --extra test python -m pytest tests/extraction`.
