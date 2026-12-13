#!/usr/bin/env bash
#
# Build the desktop web renderer and stage it as a webOS app in build/app/ (+ the Node service in service/).
#   1. vite build (renderer only, scripts/vite.webos.config.mjs) from a desktop-branch checkout
#   2. copy app/ (appinfo.json, icons), web-shim/*.js and service/lib/policy.js (shared header policy)
#   3. make index.html file://-safe and boot through shim/webos-boot.js, which starts the service,
#      then loads the shims and the app bundle in order.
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
# keep the service's reported version in step with the app
node -e "
const fs=require('fs');const f='$HERE/service/package.json';const j=JSON.parse(fs.readFileSync(f));
if(j.version!=='$VERSION'){j.version='$VERSION';fs.writeFileSync(f,JSON.stringify(j,null,2)+'\n');}"
REV="$(git -C "$DESKTOP_DIR" rev-parse --short HEAD 2>/dev/null || echo unknown)"
echo "▶ Building FantasyFlix webOS v$VERSION from desktop@$REV (target ${WEBOS_TARGET:-chrome79})…"

rm -rf "$OUT"; mkdir -p "$OUT"
FLIX_DESKTOP_DIR="$DESKTOP_DIR" FLIX_WEBOS_OUT="$OUT" FLIX_WEBOS_CACHE="$HERE/build/vite-cache" \
VITE_APP_VERSION="$VERSION" \
  "$HERE/node_modules/.bin/vite" build --config "$HERE/scripts/vite.webos.config.mjs" --logLevel warn

cp "$HERE/app/appinfo.json" "$HERE/app/icon.png" "$HERE/app/largeIcon.png" "$OUT/"
mkdir -p "$OUT/shim"; cp "$HERE/web-shim/"*.js "$OUT/shim/"
cp "$HERE/service/lib/policy.js" "$OUT/shim/flix-policy.js"
echo "$REV" > "$OUT/desktop-rev.txt"

node - "$OUT/index.html" <<'NODE'
const fs = require('fs');
const f = process.argv[2];
let h = fs.readFileSync(f, 'utf8');
// Pull the bundle out of the page: webos-boot.js loads it after the service is up.
const m = /<script (?:type="module"[^>]*?|defer[^>]*?)src="([^"]+)"[^>]*><\/script>/.exec(h);
if (!m) throw new Error('app bundle <script> not found in index.html');
const bundle = m[1];
h = h.replace(m[0], '');
h = h.replace(/\scrossorigin(="[^"]*")?/g, '');
if (/type="module"/.test(h)) throw new Error('module script left in index.html');
const scripts = ['flix-policy', 'webos-native', 'tv-bridge', 'tv-downloads', 'tv-extract', 'tv-calls',
  'spatial-nav', 'tv-media-keys', 'tv-theme', 'webos-keys'].map(n => `./shim/${n}.js`);
const boot = `\n    <script>window.__FLIX_BOOT=${JSON.stringify({ scripts, bundle })};</script>` +
             `\n    <script src="./shim/webos-boot.js"></script>`;
h = h.replace(/<head[^>]*>/i, m2 => m2 + boot);
fs.writeFileSync(f, h);
NODE
echo "✔ staged at build/app"
