#!/usr/bin/env bash
#
# Build the desktop web renderer and stage it as a webOS app in build/app/.
#   1. vite build (renderer only, scripts/vite.webos.config.mjs) from a desktop-branch checkout
#   2. copy app/ (appinfo.json, icons) and web-shim/*.js
#   3. make index.html file://-safe (classic deferred script, no crossorigin) and inject the shims
#
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
DESKTOP_DIR="${FLIX_DESKTOP_DIR:-$HERE/../FantasyFlix-desktop}"
[ -f "$DESKTOP_DIR/src/main.tsx" ] || { echo "✖ desktop sources not found at $DESKTOP_DIR (set FLIX_DESKTOP_DIR)" >&2; exit 1; }
DESKTOP_DIR="$(cd "$DESKTOP_DIR" && pwd)"
[ -d "$DESKTOP_DIR/node_modules" ] || { echo "✖ run 'pnpm install' in $DESKTOP_DIR first" >&2; exit 1; }
[ -x "$HERE/node_modules/.bin/vite" ] || { echo "✖ run 'pnpm install' in $HERE first" >&2; exit 1; }

OUT="$HERE/build/app"
VERSION="$(node -p "require('$HERE/app/appinfo.json').version")"
REV="$(git -C "$DESKTOP_DIR" rev-parse --short HEAD 2>/dev/null || echo unknown)"
echo "▶ Building FantasyFlix webOS v$VERSION from desktop@$REV (target ${WEBOS_TARGET:-chrome79})…"

rm -rf "$OUT"; mkdir -p "$OUT"
FLIX_DESKTOP_DIR="$DESKTOP_DIR" FLIX_WEBOS_OUT="$OUT" FLIX_WEBOS_CACHE="$HERE/build/vite-cache" \
VITE_APP_VERSION="$VERSION" \
  "$HERE/node_modules/.bin/vite" build --config "$HERE/scripts/vite.webos.config.mjs" --logLevel warn

cp "$HERE/app/appinfo.json" "$HERE/app/icon.png" "$HERE/app/largeIcon.png" "$OUT/"
mkdir -p "$OUT/shim"; cp "$HERE/web-shim/"*.js "$OUT/shim/"
echo "$REV" > "$OUT/desktop-rev.txt"

node - "$OUT/index.html" <<'NODE'
const fs = require('fs');
const f = process.argv[2];
let h = fs.readFileSync(f, 'utf8');
// file:// cannot load module scripts: emit classic deferred scripts instead.
h = h.replace(/<script type="module"[^>]*?src="([^"]+)"[^>]*><\/script>/g, '<script defer src="$1"></script>');
h = h.replace(/\scrossorigin(="[^"]*")?/g, '');
if (/type="module"/.test(h)) throw new Error('module script left in index.html');
const pre = ['webos-bridge'].map(n => `\n    <script src="./shim/${n}.js"></script>`).join('');
const post = ['spatial-nav', 'tv-media-keys', 'tv-theme', 'webos-keys'].map(n => `\n    <script src="./shim/${n}.js"></script>`).join('');
h = h.replace(/<head[^>]*>/i, m => m + pre + post);
fs.writeFileSync(f, h);
NODE
echo "✔ staged at build/app"
