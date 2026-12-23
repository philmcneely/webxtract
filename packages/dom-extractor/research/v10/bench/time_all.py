"""Measure raw HTML through parser return. Fetching, IPC and scoring are outside the timer."""

import sys, json, subprocess, statistics, os, time
from pathlib import Path

root = Path(__file__).resolve().parent
corpus, out, rounds, *args = sys.argv[1:]
rounds = int(rounds)
out = Path(out)
out.mkdir(exist_ok=True)
pages = [json.loads(l) for l in open(corpus)]
payload = [json.dumps([x["url"], x["html"]], ensure_ascii=False) + "\n" for x in pages]
for spec in args:
    parts = spec.split("=", 1)
    lib = parts[0]
    if len(parts) == 2:
        mode, path = parts[1].split(":", 1)
        cmd = ["node", root / "runner.mjs", "wx", path, mode]
    elif lib == "local":
        cmd = [root / "rust/target/release/firecrawl-offline"]
    elif lib in ("traf", "paper"):
        cmd = [sys.executable, root / "runner.py", lib]
    else:
        cmd = ["node", root / "runner.mjs", lib]
    print(lib, time.ctime(), file=sys.stderr, flush=True)
    times = [[] for _ in pages]
    predictions = [None] * len(pages)
    env = dict(os.environ, TZ="UTC", PYTHONHASHSEED="0")
    # An optional process limit supports constrained DOM runtimes.
    limit = int(os.getenv("BATCH", len(pages)))
    warmups = int(os.getenv("WARMUP", 24))
    for start in range(0, len(pages), limit):
        ids = list(range(start, min(start + limit, len(pages))))
        with subprocess.Popen(
            cmd,
            text=True,
            encoding="utf8",
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            env=env,
        ) as child:

            def call(i):
                child.stdin.write(payload[i])
                child.stdin.flush()
                return json.loads(child.stdout.readline())

            for j in range(warmups):
                call(ids[j % len(ids)])
            for r in range(rounds):
                print(lib, start, r, time.ctime(), file=sys.stderr, flush=True)
                for i in (reversed(ids) if r % 2 else ids):
                    ms, x = call(i)
                    if x and lib == "local":
                        data, meta, md = x
                        x = [
                            meta.get("title"),
                            meta.get("author"),
                            meta.get("publishedTime"),
                            data.get("html"),
                            None,
                            md,
                        ]
                    if r == 0:
                        predictions[i] = x
                    times[i].append(ms)
            child.stdin.close()
            if child.wait():
                raise RuntimeError(lib)
    with open(out / (lib + ".jsonl"), "w") as f:
        for i, x in enumerate(predictions):
            print(
                json.dumps([pages[i].get("id", i), statistics.median(times[i]), x]),
                file=f,
            )
    print(
        lib, sum(x is None for x in predictions), "empty", file=sys.stderr, flush=True
    )
