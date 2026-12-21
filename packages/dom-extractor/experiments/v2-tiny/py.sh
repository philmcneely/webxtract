#!/bin/sh
set -eu
export OMP_NUM_THREADS=2 OPENBLAS_NUM_THREADS=1 VECLIB_MAXIMUM_THREADS=1
exec uv run --no-project --python "${PY:-python3}" python -B "$@"
