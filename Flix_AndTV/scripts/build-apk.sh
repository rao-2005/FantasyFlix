#!/usr/bin/env bash
#
# Full TV release build: stage the web bundle, then assemble release APKs and
# copy the per-ABI + universal APKs into ./release/ with versioned names ready
# to upload to the GitHub Releases repo (FantasyFlix-TV-Releases).
#
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$HERE"

# 1) Stage the web UI
bash scripts/build-web.sh

# 2) Assemble release APKs (per-ABI splits + universal, per app/build.gradle.kts)
if [ -x ./gradlew ]; then GRADLE=./gradlew; else GRADLE=gradle; fi
echo "▶ Assembling release APKs with ${GRADLE}..."
$GRADLE :app:assembleRelease

VERSION="$(node -p "require('../Flix_Win/package.json').version")"
OUT="$HERE/release"
mkdir -p "$OUT"
rm -f "$OUT"/*.apk 2>/dev/null || true

# 3) Collect + rename APKs. electron-updater-style: include ABI + universal so
#    the in-app updater can pick the file matching the device.
APK_DIR="app/build/outputs/apk/release"
for apk in "$APK_DIR"/*.apk; do
  [ -e "$apk" ] || continue
  base="$(basename "$apk")"
  abi="universal"
  case "$base" in
    *armeabi-v7a*) abi="armeabi-v7a" ;;
    *arm64-v8a*)   abi="arm64-v8a" ;;
    *x86_64*)      abi="x86_64" ;;
    *universal*)   abi="universal" ;;
  esac
  cp "$apk" "$OUT/FantasyFlix-TV-${VERSION}-${abi}.apk"
done

echo "✔ Release APKs in $OUT:"
ls -1 "$OUT"/*.apk
echo
echo "Next: create a GitHub release tagged v${VERSION} in FantasyFlix-TV-Releases"
echo "and upload these APKs. The in-app updater picks the ABI-matched file."
