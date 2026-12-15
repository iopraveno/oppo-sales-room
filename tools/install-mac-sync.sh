#!/bin/bash
# Sets up the daily shop sync (Alza prices) on this Mac.
# Run from the repository folder:  bash tools/install-mac-sync.sh
# It asks for the dashboard address and passwords, saves them to ~/.oppo-sales-room/sync.env (readable only
# by you), and adds a launchd job that runs tools/shop-sync.mjs every morning at 6:40. If the Mac is asleep
# then, the job runs when it wakes up. Remove it with:  bash tools/install-mac-sync.sh --remove
set -euo pipefail

LABEL="cz.oppo.sales-room.shop-sync"
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
DIR="$HOME/.oppo-sales-room"
REPO="$(cd "$(dirname "$0")/.." && pwd)"

if [[ "${1:-}" == "--remove" ]]; then
  launchctl bootout "gui/$(id -u)" "$PLIST" 2>/dev/null || true
  rm -f "$PLIST"
  echo "Removed the daily shop sync. Your settings stay in $DIR/sync.env (delete it if you like)."
  exit 0
fi

NODE="${NODE:-$(command -v node || true)}"
if [[ -z "$NODE" ]]; then
  echo "Node.js is not installed. Install the LTS version from https://nodejs.org and run this again."
  exit 1
fi
major() { "$1" -p 'process.versions.node.split(".")[0]'; }
MAJOR="$(major "$NODE")"
if (( MAJOR < 20 )); then
  echo "Node.js $("$NODE" -v) is too old; install version 20 or newer from https://nodejs.org."
  exit 1
fi
# Node 25 and newer hang while unpacking the headless browser the Alza reader needs (Playwright 1.59 stops at
# "extracting archive"), so the shop sync runs on a Node 24 or 22 installed next to it (brew install node@24)
if (( MAJOR >= 25 )); then
  for n in /opt/homebrew/opt/node@24/bin/node /usr/local/opt/node@24/bin/node /opt/homebrew/opt/node@22/bin/node /usr/local/opt/node@22/bin/node; do
    if [[ -x "$n" ]] && (( $(major "$n") < 25 )); then echo "Node $("$NODE" -v) is too new for the Alza reader's browser; the shop sync uses Node $("$n" -v) ($n)."; NODE="$n"; break; fi
  done
  if (( $(major "$NODE") >= 25 )); then
    echo "Node $("$NODE" -v) is too new for the Alza reader: its browser download hangs while unpacking."
    echo "Install Node 24 next to it and run this again:  brew install node@24"
    echo "(without Homebrew: the Node 24 LTS installer from https://nodejs.org, or NODE=/path/to/node24 bash $0)"
    exit 1
  fi
fi
# npm, npx and the browser download below use the same Node as the daily job
export PATH="$(dirname "$NODE"):$PATH"

mkdir -p "$DIR" "$HOME/Library/LaunchAgents"
chmod 700 "$DIR"
if [[ -f "$DIR/sync.env" ]]; then
  read -r -p "Settings already exist in $DIR/sync.env. Keep them? [Y/n] " KEEP
fi
if [[ ! -f "$DIR/sync.env" || "${KEEP:-y}" =~ ^[Nn] ]]; then
  read -r -p "Dashboard address (e.g. https://oppo-sales-room.vercel.app): " SITE
  read -r -s -p "Dashboard password: " DASH; echo
  read -r -s -p "Upload password (Enter if there is none): " UPLOAD; echo
  umask 077
  printf 'SITE=%s\nDASHBOARD_PASSWORD=%s\nUPLOAD_PASSWORD=%s\n' "${SITE%/}" "$DASH" "$UPLOAD" > "$DIR/sync.env"
fi

# a run that is still going (or stuck) is stopped first, with the Alza server and browser it started:
# an older version could stay running forever, and it holds files the update below replaces
launchctl bootout "gui/$(id -u)" "$PLIST" 2>/dev/null || true
pkill -f "$DIR/alza-mcp-community" 2>/dev/null || true
pkill -f "ms-playwright/chromium_headless_shell" 2>/dev/null || true

# which shops to read (asked every time, so a shop can be added later by running this again)
setopt() { grep -v "^$1=" "$DIR/sync.env" > "$DIR/sync.env.tmp" || true; echo "$1=$2" >> "$DIR/sync.env.tmp"; mv "$DIR/sync.env.tmp" "$DIR/sync.env"; chmod 600 "$DIR/sync.env"; }
cur() { grep -q "^$1=1" "$DIR/sync.env" && echo y || echo n; }
read -r -p "Read Alza through alza-mcp-community (downloads it and a browser)? [$(cur ALZA_MCP)] " A; A="${A:-$(cur ALZA_MCP)}"
if [[ "$A" =~ ^[Yy] ]]; then
  setopt ALZA_MCP 1
  # alza-mcp-community is not on npm: download and build it from GitHub (also updates an older copy)
  if [[ "$(cat "$DIR/alza-mcp-community/.commit" 2>/dev/null)" != "$(grep -o '[0-9a-f]\{40\}' "$REPO/tools/install-alza-mcp.sh" | head -1)" ]]; then
    bash "$REPO/tools/install-alza-mcp.sh"
  fi
else
  setopt ALZA_MCP 0
fi
cat > "$PLIST" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>$LABEL</string>
  <key>ProgramArguments</key>
  <array><string>$NODE</string><string>$REPO/tools/shop-sync.mjs</string></array>
  <key>WorkingDirectory</key><string>$REPO</string>
  <key>EnvironmentVariables</key>
  <dict><key>PATH</key><string>$(dirname "$NODE"):/usr/local/bin:/opt/homebrew/bin:/usr/bin:/bin:/usr/sbin:/sbin</string></dict>
  <key>StartCalendarInterval</key>
  <dict><key>Hour</key><integer>6</integer><key>Minute</key><integer>40</integer></dict>
  <key>StandardOutPath</key><string>$DIR/sync.log</string>
  <key>StandardErrorPath</key><string>$DIR/sync.log</string>
</dict>
</plist>
PLIST

launchctl bootout "gui/$(id -u)" "$PLIST" 2>/dev/null || true
launchctl bootstrap "gui/$(id -u)" "$PLIST"
echo "Daily shop sync installed (every morning at 6:40; log: $DIR/sync.log)."
read -r -p "Run it once now? [Y/n] " NOW
if [[ ! "${NOW:-y}" =~ ^[Nn] ]]; then
  "$NODE" "$REPO/tools/shop-sync.mjs"
fi
