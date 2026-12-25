#!/usr/bin/env bash
set -eu
: "${APP_BASE_URL:?Missing Ahara public origin}"
: "${DATABASE_URL:?Missing RDS connection}"
export PRESS_PDFX="${PRESS_PDFX:-$(find /usr/share/ghostscript -name PDFX_def.ps -print -quit)}"
./presswright &
api=$!
node infrastructure/gateway.mjs &
edge=$!
trap 'kill "$api" "$edge" 2>/dev/null || true' EXIT
trap 'exit 0' TERM INT
wait -n
