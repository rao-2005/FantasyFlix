#!/bin/bash
set -eo pipefail

PROJECT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
IOS_DIR="$PROJECT_ROOT/ios"
OUTPUT_DIR="$PROJECT_ROOT/build"
IPA_NAME="FantasyFlix-unsigned.ipa"

export PATH="/opt/homebrew/bin:$PATH"
export NODE_BINARY="/opt/homebrew/bin/node"

echo "=== Starting Unsigned IPA Build for FantasyFlix ==="
echo "Node: $($NODE_BINARY --version)"
echo "Xcode: $(xcodebuild -version | tr '\n' ' ')"

cd "$IOS_DIR"

echo "Cleaning up previous build artifacts..."
rm -rf build_clean

echo "Running xcodebuild (Release, unsigned)..."
xcodebuild \
  -workspace FantasyFlix.xcworkspace \
  -scheme FantasyFlix \
  -configuration Release \
  -destination "generic/platform=iOS" \
  ONLY_ACTIVE_ARCH=NO \
  CODE_SIGN_IDENTITY="" \
  CODE_SIGNING_REQUIRED=NO \
  CODE_SIGNING_ALLOWED=NO \
  -derivedDataPath build_clean \
  build

APP_PATH="$IOS_DIR/build_clean/Build/Products/Release-iphoneos/FantasyFlix.app"

if [ ! -d "$APP_PATH" ]; then
  echo "Error: Build finished but $APP_PATH was not found."
  exit 1
fi

echo "Packaging $APP_PATH into unsigned IPA..."
cd "$IOS_DIR/build_clean"
rm -rf Payload
mkdir -p Payload
cp -R "$APP_PATH" Payload/
zip -qr -y "$IPA_NAME" Payload

mkdir -p "$OUTPUT_DIR"
cp "$IPA_NAME" "$OUTPUT_DIR/$IPA_NAME"
cp "$IPA_NAME" "$PROJECT_ROOT/$IPA_NAME"

echo "=== Successfully built $IPA_NAME ==="
echo "Artifact location: $PROJECT_ROOT/$IPA_NAME"
echo "Artifact location: $OUTPUT_DIR/$IPA_NAME"

