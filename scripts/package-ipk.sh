#!/usr/bin/env bash
# Package build/app into an .ipk and move it to exports/webos/ (latest only).
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
[ -f "$HERE/build/app/appinfo.json" ] || { echo "✖ run scripts/build-web.sh first" >&2; exit 1; }
rm -rf "$HERE/build/ipk"; mkdir -p "$HERE/build/ipk"
"$HERE/node_modules/.bin/ares-package" "$HERE/build/app" -o "$HERE/build/ipk" --no-minify
IPK="$(ls "$HERE"/build/ipk/*.ipk | head -1)"
/Users/rakshakrao/Documents/scripts/export-clean.sh "$HERE" webos "$IPK" app.fantasyflix.webos
rm -rf "$HERE/build/ipk"
