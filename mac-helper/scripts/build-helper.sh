#!/bin/zsh
set -euo pipefail

ROOT="${0:A:h:h}"
BUILD_DIR="$ROOT/build"
APP="$BUILD_DIR/LinguaFlowArchiveHelper.app"
MACOS_DIR="$APP/Contents/MacOS"
RESOURCES_DIR="$APP/Contents/Resources"

mkdir -p "$MACOS_DIR" "$RESOURCES_DIR" "$BUILD_DIR/ModuleCache"
if xcodebuild -version >/dev/null 2>&1; then
  xcodebuild \
    -project "$ROOT/LinguaFlowArchiveHelper.xcodeproj" \
    -scheme LinguaFlowArchiveHelper \
    -configuration Release \
    CONFIGURATION_BUILD_DIR="$BUILD_DIR/XcodeProducts" \
    CODE_SIGNING_ALLOWED=NO \
    build
  rm -rf "$APP"
  cp -R "$BUILD_DIR/XcodeProducts/LinguaFlowArchiveHelper.app" "$APP"
else
  SDK_PATH="$(xcrun --sdk macosx --show-sdk-path)"
  if ! swiftc -O \
      -sdk "$SDK_PATH" \
      -target "$(uname -m)-apple-macos13.0" \
      -module-cache-path "$BUILD_DIR/ModuleCache" \
      -framework AppKit \
      -framework Photos \
      -framework CryptoKit \
      "$ROOT"/NativeHost/*.swift \
      "$ROOT"/PhotoImporter/*.swift \
      -o "$MACOS_DIR/LinguaFlowArchiveHelper"; then
    echo "Helper 编译失败。请安装完整 Xcode，并执行 sudo xcode-select -s /Applications/Xcode.app/Contents/Developer 后重试。" >&2
    exit 1
  fi
  cp "$ROOT/LinguaFlowArchiveHelper/Info.plist" "$APP/Contents/Info.plist"
fi

if [[ -n "${HELPER_VERSION:-}" ]]; then
  VERSION="${HELPER_VERSION#helper-v}"
  /usr/libexec/PlistBuddy -c "Set :CFBundleShortVersionString $VERSION" "$APP/Contents/Info.plist"
fi
if [[ -n "${HELPER_BUILD_NUMBER:-}" ]]; then
  /usr/libexec/PlistBuddy -c "Set :CFBundleVersion $HELPER_BUILD_NUMBER" "$APP/Contents/Info.plist"
fi
codesign --force --deep --sign - "$APP"
echo "$APP"
