#!/usr/bin/env bash
# Scan the working tree for known npm supply-chain worm fingerprints.
# Run it before and after every install, and before every commit. Any output means STOP.
set -u
cd "$(dirname "$0")/.."
RG=$(command -v rg || echo /Applications/Cursor.app/Contents/Resources/app/node_modules/@vscode/ripgrep/bin/rg)
CONFIGS=(--glob 'postcss.config.*' --glob 'tailwind.config.*' --glob 'next.config.*' --glob 'vite.config.*' --glob 'webpack.config.*' --glob 'rollup.config.*')
found=0
check() {
  local name="$1"; shift
  local out
  out=$("$RG" -n "$@" 2>/dev/null || true)
  if [ -n "$out" ]; then
    echo "FOUND ($name):"
    echo "$out"
    found=1
  fi
}
check "DEL-byte separator" 'fromCharCode\(127\)' --glob '!node_modules' --glob '!.git' .
check "Function-constructor loader" 'var _\$_[a-fA-F0-9]{3,}\s*=\s*\(function' --glob '!node_modules' --glob '!.git' .
check "campaign tag" "global\.i\s*=\s*['\"][0-9]+-[0-9]+['\"]" --glob '!node_modules' --glob '!.git' .
check "createRequire in build config" 'createRequire\(import\.meta\.url\)' "${CONFIGS[@]}" .
check "very long line in build config" '.{1000,}' "${CONFIGS[@]}" .
if [ "$found" -eq 0 ]; then echo "supply-chain scan: clean"; else echo "supply-chain scan: STOP. Do not install, commit or push."; exit 1; fi
