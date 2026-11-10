#!/usr/bin/env bash
#
# Build the Flix_Win web bundle and stage it into the TV app's assets.
#
#   1. vite build (web renderer only) in ../Flix_Win
#   2. copy dist/ -> app/src/main/assets/www/
#   3. copy web-shim/*.js -> assets/www/shim/
#   4. inject the shim <script> tags into index.html *before* the app bundle
#
# The TV app and the desktop app therefore always ship the same UI code.
#
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
WIN_DIR="$(cd "$HERE/../Flix_Win" && pwd)"
WWW="$HERE/app/src/main/assets/www"

# Keep the TV APK version label in sync with the web bundle version.
APP_VERSION="$(node -p "require('$WIN_DIR/package.json').version")"
echo "▶ Building FantasyFlix web bundle v$APP_VERSION for TV…"

# 1) Build the web renderer. VITE_APP_VERSION feeds DeviceGuard's version label.
pushd "$WIN_DIR" >/dev/null
VITE_APP_VERSION="$APP_VERSION" npm run build:web
popd >/dev/null

# 2) Fresh copy of the renderer output
rm -rf "$WWW"
mkdir -p "$WWW"
cp -R "$WIN_DIR/dist/." "$WWW/"

# 3) Shim files
mkdir -p "$WWW/shim"
cp "$HERE/web-shim/"*.js "$WWW/shim/"

# 4) Inject shim scripts right after <head> so they run before the module bundle.
INDEX="$WWW/index.html"
if ! grep -q 'shim/tv-bridge.js' "$INDEX"; then
  node - "$INDEX" <<'NODE'
const fs = require('fs');
const file = process.argv[2];
let html = fs.readFileSync(file, 'utf8');
const tags =
  '\n    <script src="./shim/tv-bridge.js"></script>' +
  '\n    <script src="./shim/tv-downloads.js"></script>' +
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
