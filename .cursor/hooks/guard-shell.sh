#!/usr/bin/env bash
# Enforces the toolchain rules in AGENTS.md: pnpm for Node, uv for Python, mise for runtimes,
# a clean supply-chain scan before any install, and no force push.
input=$(cat)
cmd=$(printf '%s' "$input" | jq -r '.command // empty')

deny() {
  jq -n --arg m "$1" '{permission: "deny", user_message: $m, agent_message: $m}'
  exit 0
}

if printf '%s' "$cmd" | grep -qE '(^|[;&|[:space:]])(npm|npx|yarn|bun)[[:space:]]+(i|install|add|ci)([[:space:]]|$)'; then
  deny "Use pnpm through mise (mise run install, or pnpm add --filter <pkg> <dep>). npm, yarn and bun installs are not allowed here."
fi

if printf '%s' "$cmd" | grep -qE '(^|[;&|[:space:]])(pip3?|python3?[[:space:]]+-m[[:space:]]+pip|poetry|pipenv|conda)[[:space:]]+(install|add)'; then
  deny "Use uv for Python (uv add <dep>, uv run <cmd>, uvx <tool>). pip, poetry, pipenv and conda are not allowed here."
fi

if printf '%s' "$cmd" | grep -qE '(brew[[:space:]]+install[[:space:]]+(node|python|pnpm|uv))|(^|[;&|[:space:]])(nvm|pyenv|volta)[[:space:]]'; then
  deny "Runtimes come from mise.toml. Add the tool there and run mise install."
fi

if printf '%s' "$cmd" | grep -qE 'git[[:space:]]+push.*(--force|-f([[:space:]]|$)|--force-with-lease)'; then
  deny "Force push is not allowed. Rebase or merge, then push normally."
fi

if printf '%s' "$cmd" | grep -qE '(^|[;&|[:space:]])pnpm[[:space:]]+(i|install|add|up|update)([[:space:]]|$)|uv[[:space:]]+(add|sync|pip[[:space:]]+install)'; then
  root=$(git rev-parse --show-toplevel 2>/dev/null || pwd)
  if ! out=$(bash "$root/scripts/supply-chain-scan.sh" 2>&1); then
    deny "Supply-chain scan found a match. Stop and tell the team. $out"
  fi
fi

echo '{ "permission": "allow" }'
