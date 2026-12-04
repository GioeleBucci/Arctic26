#!/usr/bin/env bash
# Fails when a workstream imports from another workstream. They share data only through
# @arctic/contracts.
set -u
cd "$(dirname "$0")/.."
RG=$(command -v rg || echo /Applications/Cursor.app/Contents/Resources/app/node_modules/@vscode/ripgrep/bin/rg)
WORKSTREAMS=(mock swarm market dashboard realtime)
found=0
for ws in "${WORKSTREAMS[@]}"; do
  [ -d "$ws" ] || continue
  for other in "${WORKSTREAMS[@]}"; do
    [ "$ws" = "$other" ] && continue
    pattern="(from|import|require\\()\\s*['\"](@arctic/${other}|(\\.\\./)+${other}/)"
    out=$("$RG" -n --glob '!node_modules' --glob '*.{ts,tsx,js,jsx,mjs}' -e "$pattern" "$ws" 2>/dev/null || true)
    if [ -n "$out" ]; then
      echo "$ws imports from $other:"
      echo "$out"
      found=1
    fi
    if [ -f "$ws/package.json" ] && grep -q "\"@arctic/${other}\"" "$ws/package.json"; then
      echo "$ws/package.json depends on @arctic/${other}"
      found=1
    fi
  done
done
# Competitor data never reaches the buyer agents, so the swarm never imports the market profile.
out=$("$RG" -n --glob '!node_modules' --glob '*.{ts,tsx,js,jsx,mjs}' \
  -e "@arctic/contracts/market-profile|profiles/active-market|market\\.json" swarm 2>/dev/null || true)
if [ -n "$out" ]; then
  echo "swarm imports the market profile:"
  echo "$out"
  found=1
fi
if [ "$found" -eq 0 ]; then echo "boundary check: clean"; else echo "boundary check: share data through @arctic/contracts instead."; exit 1; fi
