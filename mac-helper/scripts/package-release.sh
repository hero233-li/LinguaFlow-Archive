#!/bin/zsh
set -euo pipefail

ROOT="${0:A:h:h}"
RELEASE_DIR="$ROOT/build/release"
APP="$ROOT/build/LinguaFlowArchiveHelper.app"
ARCHIVE="$RELEASE_DIR/LinguaFlowArchiveHelper-macos.zip"

"$ROOT/scripts/build-helper.sh"
mkdir -p "$RELEASE_DIR"
rm -f "$ARCHIVE" "$ARCHIVE.sha256"
ditto -c -k --sequesterRsrc --keepParent "$APP" "$ARCHIVE"
shasum -a 256 "$ARCHIVE" > "$ARCHIVE.sha256"

echo "$ARCHIVE"
