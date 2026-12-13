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
/Users/rakshakrao/Documents/scripts/export-clean.sh "$HERE" webos "$IPK" app.fantasyflix.webos
rm -rf "$HERE/build/ipk" "$HERE/build/svc"
