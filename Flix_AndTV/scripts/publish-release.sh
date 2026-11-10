#!/usr/bin/env bash
#
# Publish the TV APKs in ./release/ as a GitHub Release on the dedicated TV
# update channel (rao-2005/FantasyFlix-TV-Releases). The in-app updater
# (UpdateManager.kt) reads releases/latest from this repo, so:
#   - the tag must be v<version> and match Flix_Win/package.json
#   - the repo must be PUBLIC (the app queries the API without a login)
#   - the APKs must be signed with the same key as the installed app, or
#     Android will refuse the in-place update (see keystore.properties below)
#
# Usage:  bash scripts/publish-release.sh [--notes "text"] [--draft]
#
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$HERE"

REPO="rao-2005/FantasyFlix-TV-Releases"
VERSION="$(node -p "require('../Flix_Win/package.json').version")"
TAG="v${VERSION}"
NOTES="FantasyFlix TV ${VERSION}"
DRAFT=""

while [ $# -gt 0 ]; do
  case "$1" in
    --notes) NOTES="$2"; shift 2 ;;
    --draft) DRAFT="--draft"; shift ;;
    *) echo "unknown option: $1"; exit 1 ;;
  esac
done

command -v gh >/dev/null || { echo "gh CLI not found"; exit 1; }

if [ ! -f keystore.properties ]; then
  echo "✖ keystore.properties missing. A release signed with the debug key will"
  echo "  not update over a build signed with a different key. Create a release"
  echo "  keystore first (see README → Signing), then rebuild with build-apk.sh."
  exit 1
fi

shopt -s nullglob
APKS=("release/FantasyFlix-TV-${VERSION}-"*.apk)
if [ ${#APKS[@]} -eq 0 ]; then
  echo "✖ no APKs for ${VERSION} in ./release — run: bash scripts/build-apk.sh"
  exit 1
fi

if gh release view "$TAG" -R "$REPO" >/dev/null 2>&1; then
  echo "✖ release $TAG already exists in $REPO (bump the version in Flix_Win/package.json)"
  exit 1
fi

echo "▶ Publishing $TAG to $REPO:"
printf '   %s\n' "${APKS[@]}"
gh release create "$TAG" "${APKS[@]}" -R "$REPO" --title "FantasyFlix TV ${VERSION}" \
  --notes "$NOTES" $DRAFT
echo "✔ Released $TAG"
