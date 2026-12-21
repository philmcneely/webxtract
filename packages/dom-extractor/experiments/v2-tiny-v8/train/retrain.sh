#!/bin/sh
# In a clean experiment directory with a private v7 checkpoint, run from v8.
set -eu
root=${1:?Specify a directory with locked private training inputs}
python=${PYTHON:-python3}
test ! -e tiny.bin || { echo 'Use a clean build directory to preserve existing checkpoints.' >&2;exit 1; }
unset RETRACE
node train/collect.mjs "$root" valid train augment
"$python" train/body.py "$root" prepare
"$python" train/body.py "$root" bodyA
"$python" train/auth.py "$root" full
"$python" train/pack.py bodyA full .49 .45
RETRACE=1 node train/collect.mjs "$root" valid train augment
RETRACE=1 "$python" train/auth.py "$root" second
"$python" train/pack.py bodyA second
node build.mjs
node --test test.mjs
node train/run.mjs "$root" valid fit/second.pred.json
"$python" train/valid.py "$root" fit/second.pred.json
