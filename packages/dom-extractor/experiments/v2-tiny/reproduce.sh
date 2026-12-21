#!/bin/sh
# Run in a scratch copy to keep the released checkpoint unchanged.
set -eu
cd "$(dirname "$0")"
node build.mjs
node prepare.mjs
sh py.sh fit.py first tune
node validate.mjs select
node validate.mjs columns
node search.mjs
sh py.sh fit.py first refit
node validate.mjs refit
sh py.sh authors.py refit "$(node -p "require('./.work/choice.json').author")"
node validate.mjs finish
cp tiny.bin .work/supervised.bin
cp selection.json .work/supervised.json
node teacher.mjs
sh distill.sh
node compare.mjs
