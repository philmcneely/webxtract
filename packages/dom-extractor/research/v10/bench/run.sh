#!/bin/sh
# Run from the package directory. Provide a frozen corpus, empty output folder,
# and the private v10.1 runtime to compare to the newly built candidate.
set -eu
d=research/v10
b=$d/bench
mkdir "$2"
python3 "$b/time_all.py" "$1" "$2" "${ROUNDS:-3}" \
    "candidate=article:$d/build/node.mjs" "document=document:$d/build/node.mjs" \
    "baseline=article:$3" "previous=document:$3" \
    "v9=document:dist/index.js" "v9article=article:dist/index.js" \
    fire local linkedom defuddle extractus traf paper jsdom
TZ=UTC node "$b/score.mjs" "$1" "$2"
