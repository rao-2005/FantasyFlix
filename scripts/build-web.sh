#!/usr/bin/env bash
#
# Build the desktop web renderer and stage it into the TV app's assets.
#
#   1. vite build (renderer only, scripts/vite.tv.config.mjs) from a desktop-branch checkout
#      -> app/src/main/assets/www/   (nothing is written into the desktop checkout)
#   2. copy web-shim/*.js -> assets/www/shim/
#   3. inject the shim <script> tags into index.html *before* the app bundle
#
# The TV app and the desktop app therefore always ship the same UI code.
#
# Desktop sources: since the 2026-11-25 branch split they live on the `desktop` branch. Point
# FLIX_DESKTOP_DIR at a checkout of it (default: the sibling worktree ../FantasyFlix-desktop,
# created with `git worktree add FantasyFlix-desktop desktop` from the main checkout), with
# `pnpm install` done there.
#
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
DESKTOP_DIR="${FLIX_DESKTOP_DIR:-$HERE/../FantasyFlix-desktop}"
if [ ! -f "$DESKTOP_DIR/src/main.tsx" ]; then
  echo "✖ Desktop sources not found at $DESKTOP_DIR" >&2
  echo "  Set FLIX_DESKTOP_DIR to a checkout of the 'desktop' branch." >&2
  exit 1
fi
DESKTOP_DIR="$(cd "$DESKTOP_DIR" && pwd)"
if [ ! -x "$DESKTOP_DIR/node_modules/.bin/vite" ]; then
  echo "✖ $DESKTOP_DIR has no node_modules — run 'pnpm install' there first." >&2
  exit 1
fi
WWW="$HERE/app/src/main/assets/www"

# Keep the TV APK version label in sync with the web bundle version.
APP_VERSION="$(tr -d '[:space:]' < "$HERE/version.txt")"
DESKTOP_REV="$(git -C "$DESKTOP_DIR" rev-parse --short HEAD 2>/dev/null || echo unknown)"
echo "▶ Building FantasyFlix web bundle v$APP_VERSION for TV from desktop@${DESKTOP_REV}…"
if [ -n "$(git -C "$DESKTOP_DIR" status --porcelain -- src index.html public 2>/dev/null)" ]; then
  echo "  ⚠ desktop checkout has uncommitted renderer changes; they will be included." >&2
fi

# 1) Build the renderer straight into the TV assets. VITE_APP_VERSION feeds DeviceGuard's label.
rm -rf "$WWW"
mkdir -p "$WWW"
(
  cd "$DESKTOP_DIR"
  FLIX_DESKTOP_DIR="$DESKTOP_DIR" FLIX_TV_OUT="$WWW" FLIX_TV_CACHE="$HERE/build/vite-cache" \
  VITE_APP_VERSION="$APP_VERSION" \
    ./node_modules/.bin/vite build --config "$HERE/scripts/vite.tv.config.mjs" --logLevel warn
)
echo "$DESKTOP_REV" > "$WWW/desktop-rev.txt"

# 2) Shim files
mkdir -p "$WWW/shim"
cp "$HERE/web-shim/"*.js "$WWW/shim/"
# VidZee's extractor is plain fetch code: the desktop's own file is compiled, not ported by hand.
(cd "$DESKTOP_DIR" && node -e '
require("esbuild").buildSync({ entryPoints: ["electron/ipc/vidzeeExtractor.ts"], bundle: true,
  format: "iife", globalName: "FlixVidzee", target: "chrome80", outfile: process.argv[1] });
' "$WWW/shim/vidzee.js")
# Track names: the desktop's own function, so the list built here reads exactly like the player's.
(cd "$DESKTOP_DIR" && node -e '
require("esbuild").buildSync({ entryPoints: ["src/utils/audioTrackLabel.ts"], bundle: true,
  format: "iife", globalName: "FlixAudioLabel", target: "chrome80", outfile: process.argv[1] });
' "$WWW/shim/audiolabel.js")

# 3) Inject shim scripts right after <head> so they run before the module bundle.
INDEX="$WWW/index.html"
if ! grep -q 'shim/tv-bridge.js' "$INDEX"; then
  node - "$INDEX" <<'NODE'
const fs = require('fs');
const file = process.argv[2];
let html = fs.readFileSync(file, 'utf8');
const tags =
  '\n    <script src="./shim/tv-bridge.js"></script>' +
  '\n    <script src="./shim/tv-downloads.js"></script>' +
  '\n    <script src="./shim/vidzee.js"></script>' +
  '\n    <script src="./shim/audiolabel.js"></script>' +
  '\n    <script src="./shim/tv-extract.js"></script>' +
  '\n    <script src="./shim/tv-calls.js"></script>' +
  '\n    <script src="./shim/spatial-nav.js"></script>' +
  '\n    <script src="./shim/tv-media-keys.js"></script>' +
  '\n    <script src="./shim/tv-theme.js"></script>';
// Place immediately after the opening <head ...> tag.
html = html.replace(/<head[^>]*>/i, (m) => m + tags);
fs.writeFileSync(file, html);
console.log('  injected shim <script> tags into index.html');
NODE
fi

echo "✔ Web bundle staged at app/src/main/assets/www (v$APP_VERSION)"
