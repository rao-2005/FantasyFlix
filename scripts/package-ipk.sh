#!/usr/bin/env bash
# Package build/app + service/ into an .ipk and move it to exports/webos/ (latest only).
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
[ -f "$HERE/build/app/appinfo.json" ] || { echo "✖ run scripts/build-web.sh first" >&2; exit 1; }
rm -rf "$HERE/build/ipk" "$HERE/build/svc"; mkdir -p "$HERE/build/ipk"
# ship only what the service needs (no dev runner)
mkdir -p "$HERE/build/svc/lib"
cp "$HERE/service/"{services.json,package.json,service.js} "$HERE/build/svc/"
cp "$HERE/service/lib/"*.js "$HERE/build/svc/lib/"; rm -f "$HERE/build/svc/lib/main.js"
"$HERE/node_modules/.bin/ares-package" "$HERE/build/app" "$HERE/build/svc" -o "$HERE/build/ipk" --no-minify
IPK="$(ls "$HERE"/build/ipk/*.ipk | head -1)"

# exports/webos/ keeps the newest .ipk only, with one line per export in EXPORTS.md.
APP_ID="app.fantasyflix.webos"
DEST="$HERE/exports/webos"; LOG="$DEST/EXPORTS.md"; NAME="$(basename "$IPK")"
mkdir -p "$DEST"
REPLACED=""
for old in "$DEST/${APP_ID}"_*.ipk; do
  [ -e "$old" ] || continue
  REPLACED="${REPLACED:+$REPLACED, }$(basename "$old")"
  rm -f "$old" || { mkdir -p "$HOME/Documents/delete" && mv -f "$old" "$HOME/Documents/delete/"; }
done
mv "$IPK" "$DEST/$NAME"
REV="$(cat "$HERE/build/app/desktop-rev.txt" 2>/dev/null || echo unknown)"
touch "$LOG"
{ grep -vF -- "- ${APP_ID}_" "$LOG" || true
  echo "- $NAME | $(date +%F) | LG webOS TV app + Node service (desktop@$REV) | replaced: ${REPLACED:-none}"
} > "$LOG.tmp"
mv "$LOG.tmp" "$LOG"
echo "✔ exports/webos/$NAME"
rm -rf "$HERE/build/ipk" "$HERE/build/svc"
