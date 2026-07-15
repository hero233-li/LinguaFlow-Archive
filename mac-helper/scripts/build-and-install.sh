#!/bin/zsh
set -euo pipefail

if [[ $# -ne 1 ]]; then
  echo "Usage: $0 <chrome-extension-id>" >&2
  exit 2
fi

ROOT="${0:A:h:h}"
"$ROOT/scripts/build-helper.sh"
"$ROOT/build/LinguaFlowArchiveHelper.app/Contents/MacOS/LinguaFlowArchiveHelper" --install "$1"
echo "安装完成。请回到扩展图片页面点击“检查”。"
