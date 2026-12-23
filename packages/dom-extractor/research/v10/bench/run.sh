#!/bin/sh
# From the package directory, pass corpus, output folder, v10.3 Node entry
# and an optional fourth argument for the older v10.1 entry.
set -eu
d=research/v10
b=$d/bench
corpus=$1
out=$2
baseline=$3
mkdir "$out"
if [ -n "${4:-}" ]; then
    set -- "oldarticle=article:$4" "olddoc=document:$4"
else
    set --
fi
python3 "$b/time_all.py" "$corpus" "$out" "${ROUNDS:-3}" \
    "candidate=text:$d/build/node.mjs" "document=text,markdown,html:$d/build/node.mjs" \
    "baseline=article:$baseline" "previous=document:$baseline" \
    "$@" fire local linkedom defuddle extractus traf paper jsdom
TZ=UTC node "$b/score.mjs" "$corpus" "$out"
