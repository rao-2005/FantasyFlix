#!/bin/bash
# Publish an Android release to the GitHub update feed.
#
#   scripts/publish-android-release.sh [--notes "text"] [--version X.Y.Z]
#
# Expects the release APKs to already exist (scripts/export-android-apks.sh):
#   build/FantasyFlix-arm64-v8a-release.apk
#   build/FantasyFlix-armeabi-v7a-release.apk
#
# It creates the tag/release on the releases repo, uploads the per-ABI APKs, and
# rewrites latest.json on that repo's default branch — latest.json is what the
# installed app actually polls.
set -eo pipefail

REPO="rao-2005/FantasyFlix-Android-Releases"
BRANCH="main"
PROJECT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
export PROJECT_ROOT

NOTES=""
VERSION=""
while [ $# -gt 0 ]; do
  case "$1" in
    --notes) NOTES="$2"; shift 2 ;;
    --version) VERSION="$2"; shift 2 ;;
    *) echo "unknown argument: $1" >&2; exit 1 ;;
  esac
done

# Version and versionCode come from app.json so the feed can never disagree
# with what the APK reports at runtime.
if [ -z "$VERSION" ]; then
  VERSION=$(python3 -c "import json;print(json.load(open('$PROJECT_ROOT/app.json'))['expo']['version'])")
fi
VERSION_CODE=$(python3 -c "import json;print(json.load(open('$PROJECT_ROOT/app.json'))['expo']['android']['versionCode'])")
TAG="v$VERSION"
[ -n "$NOTES" ] || NOTES="FantasyFlix $VERSION"

echo "=== Publishing FantasyFlix $VERSION (versionCode $VERSION_CODE) to $REPO ==="

declare -a UPLOADS=()
declare -a PRESENT_ABIS=()
for abi in arm64-v8a armeabi-v7a; do
  src="$PROJECT_ROOT/build/FantasyFlix-$abi-release.apk"
  [ -f "$src" ] || src="$PROJECT_ROOT/exports/android/FantasyFlix-$abi-release.apk"
  if [ ! -f "$src" ]; then
    echo "  skip $abi — no APK found"
    continue
  fi
  staged="$PROJECT_ROOT/build/FantasyFlix-$VERSION-$abi.apk"
  cp "$src" "$staged"
  UPLOADS+=("$staged")
  PRESENT_ABIS+=("$abi")
  echo "  staged $abi ($(du -h "$staged" | cut -f1))"
done

[ ${#UPLOADS[@]} -gt 0 ] || { echo "no APKs to publish" >&2; exit 1; }

if gh release view "$TAG" --repo "$REPO" >/dev/null 2>&1; then
  echo "release $TAG exists — replacing its assets"
  gh release upload "$TAG" "${UPLOADS[@]}" --repo "$REPO" --clobber
else
  gh release create "$TAG" "${UPLOADS[@]}" \
    --repo "$REPO" --title "FantasyFlix $VERSION" --notes "$NOTES"
fi

# ── latest.json: the feed the app polls ──
MANIFEST=$(python3 - "$VERSION" "$VERSION_CODE" "$NOTES" "$REPO" "$TAG" "${PRESENT_ABIS[@]}" <<'PY'
import json, os, sys
version, version_code, notes, repo, tag = sys.argv[1:6]
abis = sys.argv[6:]
root = os.environ['PROJECT_ROOT']
entries = {}
for abi in abis:
    path = f"{root}/build/FantasyFlix-{version}-{abi}.apk"
    entries[abi] = {
        "url": f"https://github.com/{repo}/releases/download/{tag}/FantasyFlix-{version}-{abi}.apk",
        "sizeBytes": os.path.getsize(path),
    }
primary = entries.get("arm64-v8a") or next(iter(entries.values()))
print(json.dumps({
    "version": version,
    "versionCode": int(version_code),
    "notes": notes,
    "apkUrl": primary["url"],
    "sizeBytes": primary["sizeBytes"],
    "abis": entries,
}, indent=2))
PY
)

echo "$MANIFEST" > "$PROJECT_ROOT/build/latest.json"

SHA=$(gh api "repos/$REPO/contents/latest.json?ref=$BRANCH" --jq .sha 2>/dev/null || true)
CONTENT=$(base64 < "$PROJECT_ROOT/build/latest.json" | tr -d '\n')

if [ -n "$SHA" ]; then
  gh api --method PUT "repos/$REPO/contents/latest.json" \
    -f message="Release $VERSION" -f content="$CONTENT" -f branch="$BRANCH" -f sha="$SHA" >/dev/null
else
  gh api --method PUT "repos/$REPO/contents/latest.json" \
    -f message="Release $VERSION" -f content="$CONTENT" -f branch="$BRANCH" >/dev/null
fi

echo "=== Published. Feed: https://raw.githubusercontent.com/$REPO/$BRANCH/latest.json ==="
cat "$PROJECT_ROOT/build/latest.json"
