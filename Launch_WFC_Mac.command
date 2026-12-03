#!/bin/bash
cd "$(dirname "$0")"
if ! command -v node >/dev/null 2>&1; then
  echo "Install Node.js 20 or later from https://nodejs.org/, then run this launcher again."
  read -p "Press Enter to close..."
  exit 1
fi
echo "Keep this window open while using WFC Form Finder. Press Ctrl+C to stop."
node app/curve-studio/serve.mjs --open
