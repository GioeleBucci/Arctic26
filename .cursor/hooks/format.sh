#!/usr/bin/env bash
# Formats each file an agent edits, so diffs stay free of style noise.
input=$(cat)
file=$(printf '%s' "$input" | jq -r '.file_path // empty')
[ -n "$file" ] && [ -f "$file" ] || exit 0

root=$(git -C "$(dirname "$file")" rev-parse --show-toplevel 2>/dev/null) || exit 0

case "$file" in
  *.ts | *.tsx | *.js | *.jsx | *.mjs | *.json | *.css)
    [ -x "$root/node_modules/.bin/biome" ] &&
      "$root/node_modules/.bin/biome" format --write --no-errors-on-unmatched "$file" >/dev/null 2>&1
    ;;
  *.py)
    command -v uvx >/dev/null && uvx --quiet ruff format "$file" >/dev/null 2>&1
    ;;
esac
exit 0
