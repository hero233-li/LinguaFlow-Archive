#!/bin/zsh
set -euo pipefail

APP="$HOME/Applications/LinguaFlowArchiveHelper.app"
if [[ -x "$APP/Contents/MacOS/LinguaFlowArchiveHelper" ]]; then
  "$APP/Contents/MacOS/LinguaFlowArchiveHelper" --uninstall
else
  for base in \
    "$HOME/Library/Application Support/Google/Chrome/NativeMessagingHosts" \
    "$HOME/Library/Application Support/Chromium/NativeMessagingHosts" \
    "$HOME/Library/Application Support/Microsoft Edge/NativeMessagingHosts"; do
    rm -f "$base/com.linguaflow.archive.helper.json"
  done
fi
echo "LinguaFlow Archive Helper 已卸载。"
