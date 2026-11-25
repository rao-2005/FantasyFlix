#!/bin/bash
set -eo pipefail

PROJECT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ANDROID_DIR="$PROJECT_ROOT/android"
OUTPUT_DIR="$PROJECT_ROOT/build"

export JAVA_HOME="/Library/Java/JavaVirtualMachines/jdk-17.jdk/Contents/Home"
export ANDROID_HOME="$HOME/Library/Android/sdk"
export PATH="$JAVA_HOME/bin:$ANDROID_HOME/platform-tools:/opt/homebrew/bin:$PATH"

echo "=== Building Separate Android APKs (armeabi-v7a, arm64-v8a) ==="
echo "Java: $($JAVA_HOME/bin/java -version 2>&1 | head -n 1)"
echo "Android SDK: $ANDROID_HOME"

cd "$ANDROID_DIR"

./gradlew assembleRelease -PreactNativeArchitectures=armeabi-v7a,arm64-v8a

APK_DIR="$ANDROID_DIR/app/build/outputs/apk/release"

mkdir -p "$OUTPUT_DIR"

echo "=== Copying generated APKs ==="
for abi in armeabi-v7a arm64-v8a; do
  SRC_APK=$(find "$APK_DIR" -name "*$abi*.apk" | head -n 1)
  if [ -n "$SRC_APK" ] && [ -f "$SRC_APK" ]; then
    TARGET_NAME="FantasyFlix-$abi-release.apk"
    cp "$SRC_APK" "$OUTPUT_DIR/$TARGET_NAME"
    cp "$SRC_APK" "$PROJECT_ROOT/$TARGET_NAME"
    echo "Generated: $PROJECT_ROOT/$TARGET_NAME"
    echo "Generated: $OUTPUT_DIR/$TARGET_NAME"
  else
    echo "Warning: APK for $abi not found in $APK_DIR"
  fi
done

echo "=== Android APK Build Complete ==="

