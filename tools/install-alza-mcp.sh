#!/bin/bash
# Installs alza-mcp-community (the Alza MCP server the shop sync reads Alza with) into ~/.oppo-sales-room.
# It is not on npm (npx answers 404), so it is downloaded from GitHub at a fixed commit, built and set up here.
# Run it again to update: ALZA_MCP_COMMIT=<commit> bash tools/install-alza-mcp.sh
set -euo pipefail

COMMIT="${ALZA_MCP_COMMIT:-8291a8965d6d5bda0055ce46f996bca193aa620c}" # 0.6.1 with fixes, 3 Dec 2026
DIR="$HOME/.oppo-sales-room/alza-mcp-community"
for c in node npm curl tar; do command -v "$c" >/dev/null || { echo "$c is missing; install Node.js from https://nodejs.org and run this again."; exit 1; }; done

rm -rf "$DIR.new"; mkdir -p "$DIR.new"
trap 'rm -rf "$DIR.new"' EXIT
echo "Downloading alza-mcp-community (${COMMIT:0:7}) ..."
curl -fsSL "https://github.com/lukabudik/alza-mcp-community/archive/$COMMIT.tar.gz" | tar -xz -C "$DIR.new" --strip-components 1
echo "Installing and building it (a minute or two) ..."
(cd "$DIR.new" && npm ci --no-audit --no-fund --loglevel=error && npm run build --silent)
rm -rf "$DIR.old"; [[ -d "$DIR" ]] && mv "$DIR" "$DIR.old"
mv "$DIR.new" "$DIR"; rm -rf "$DIR.old"
trap - EXIT
# what an install from npm would set up by itself: the Chrome-fingerprint transport (Python) and headless Chromium
(cd "$DIR" && bash scripts/ensure-cf-venv.sh) || echo "The Python helper was not set up; alza-mcp-community uses its browser instead."
echo "Downloading its headless Chromium (~90 MB, once) ..."
# a download that was stopped halfway leaves Playwright's lock behind, and every later install then fails with
# "An active lockfile is found"; with no Playwright install running, that lock is stale and goes
PW_DIR="${PLAYWRIGHT_BROWSERS_PATH:-$([[ "$(uname)" == Darwin ]] && echo "$HOME/Library/Caches/ms-playwright" || echo "$HOME/.cache/ms-playwright")}"
if [[ -e "$PW_DIR/__dirlock" ]] && ! pgrep -f "playwright[^ ]* install" >/dev/null; then
  echo "Removing a stale lock left by an earlier browser download ($PW_DIR/__dirlock)."
  rm -rf "$PW_DIR/__dirlock"
fi
(cd "$DIR" && ./node_modules/.bin/playwright install chromium --only-shell)
echo "$COMMIT" > "$DIR/.commit"
echo "alza-mcp-community is ready: node $DIR/dist/index.js"
