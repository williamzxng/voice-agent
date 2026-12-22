#!/bin/zsh
set -eu
cd "${0:A:h}"
export PATH="/usr/local/bin:/opt/homebrew/bin:$PATH"

port=3000
if /usr/sbin/lsof -nP -iTCP:3000 -sTCP:LISTEN >/dev/null; then
  port=3001
fi
if /usr/sbin/lsof -nP -iTCP:$port -sTCP:LISTEN >/dev/null; then
  echo "Both ports are in use. Check the open Voice Agent terminal for its URL."
  exit 1
fi

[[ -x node_modules/.bin/next ]] || npm ci
echo "Voice Agent runs at http://127.0.0.1:$port/ while this window stays open."
echo "Press Control-C to stop it."
exec npm run dev -- --port "$port"
