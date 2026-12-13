#!/usr/bin/env bash
#
# Publish exports/webos/*.ipk as a GitHub Release on the webOS update channel
# (rao-2005/FantasyFlix-webOS-Releases). The in-app updater (service/lib/updater.js) reads
# releases/latest from this repo, so:
#   - the tag must be v<version> and match app/appinfo.json "version"
#   - the repo must be PUBLIC (the service queries the API without a login)
#   - the .ipk must be attached (the updater picks the first *.ipk asset)
#
# Usage: bash scripts/publish-release.sh [--notes "text"] [--draft]
#
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$HERE"

REPO="rao-2005/FantasyFlix-webOS-Releases"
VERSION="$(node -p "require('./app/appinfo.json').version")"
TAG="v${VERSION}"
NOTES="FantasyFlix webOS ${VERSION}"
DRAFT=""
while [ $# -gt 0 ]; do
  case "$1" in
    --notes) NOTES="$2"; shift 2 ;;
    --draft) DRAFT="--draft"; shift ;;
    *) echo "unknown option: $1"; exit 1 ;;
  esac
done

command -v gh >/dev/null || { echo "gh CLI not found"; exit 1; }
IPK="exports/webos/app.fantasyflix.webos_${VERSION}_all.ipk"
[ -f "$IPK" ] || { echo "✖ $IPK missing — run: bash scripts/build-web.sh && bash scripts/package-ipk.sh"; exit 1; }
if gh release view "$TAG" -R "$REPO" >/dev/null 2>&1; then
  echo "✖ release $TAG already exists in $REPO (bump \"version\" in app/appinfo.json)"; exit 1
fi

echo "▶ Publishing $TAG to $REPO: $IPK"
gh release create "$TAG" "$IPK" -R "$REPO" --title "FantasyFlix webOS ${VERSION}" --notes "$NOTES" $DRAFT
echo "✔ Released $TAG"
