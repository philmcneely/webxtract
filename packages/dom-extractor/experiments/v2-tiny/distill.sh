#!/bin/sh
set -eu
cp .work/refit-title0.bin .work/human-title.bin
cp .work/choice.json .work/selection-direct.json
sh py.sh distill.py
cp .work/refit-title0.bin .work/teacher-title.bin
node validate.mjs refit
cp .work/refit-authors.jsonl .work/tune-authors.jsonl
for k in article title date body; do cp .work/refit-${k}0.bin .work/tune-${k}0.bin; done
node search.mjs
winner=$(node -p "require('./.work/choice.json').author")
sh py.sh authors.py refit 0 "$winner"
node validate.mjs finish
cp tiny.bin .work/distilled.bin
node finalize.mjs
node validate.mjs finish
