#!/bin/bash
cd "$(dirname "$0")" || exit 1
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
if ! command -v node >/dev/null; then echo "請先安裝 Node.js：https://nodejs.org"; read -r -p "按 Enter 關閉"; exit 1; fi
node tools/serve.mjs || read -r -p "按 Enter 關閉"
