#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"

echo "Starting ATunerMasterProByAWAT on http://127.0.0.1:25340/ ..."

if [ ! -f "dist/index.html" ]; then
  if command -v npm >/dev/null 2>&1; then
    [ -d "node_modules" ] || npm install
    npm run build
  else
    echo "ERROR: dist/index.html is missing and npm is not installed."
    exit 1
  fi
fi

if command -v node >/dev/null 2>&1; then
  exec node ./server-local.mjs
fi

if command -v python3 >/dev/null 2>&1; then
  exec python3 ./server-local.py
fi

echo "ERROR: Please install Node.js (https://nodejs.org/) or Python 3."
exit 1
