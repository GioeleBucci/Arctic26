# Boat

Boat runs the buyer agents. Each agent gets its own Ubuntu sandbox, forked from one saved snapshot,
so every agent starts from the same clean state. A sandbox has a desktop that we can stream, so the
audience can watch an agent pay a Creem checkout. Boat public URLs can also receive webhooks.

## Links

| What                             | Where                                              |
| -------------------------------- | -------------------------------------------------- |
| Docs index                       | <https://docs.boat.dev/llms.txt>                   |
| Quickstart                       | <https://docs.boat.dev/quickstart.md>              |
| Use from a coding agent          | <https://docs.boat.dev/ai-tools.md>                |
| Many agents in parallel          | <https://docs.boat.dev/recipes/parallel-agents.md> |
| Evals: one sandbox per episode   | <https://docs.boat.dev/evals.md>                   |
| Desktop streaming                | <https://docs.boat.dev/desktop-streaming.md>       |
| Public URLs                      | <https://docs.boat.dev/hosting.md>                 |
| Environments and secrets         | <https://docs.boat.dev/environments.md>            |
| Pricing and limits               | <https://docs.boat.dev/pricing.md>                 |
| Docs MCP (in `.cursor/mcp.json`) | `https://docs.boat.dev/mcp`                        |

## Rules for agents that drive Boat

Adapted from the snippet on the Boat "Use from a coding agent" page.

- Install the CLI with `curl -fsSL https://boat.dev/install | sh`. Sign in with
  `echo "$BOAT_API_KEY" | boat login --key-stdin`.
- Prices and limits change. Run `boat limits`. Never quote them from memory.
- Always pass the sandbox id. `current` does not work in a non-interactive shell.
- Delete every buyer sandbox when its run ends, also when the run fails.
- Keep concurrency under the start limit per minute of our plan.
- Send keys as per-command env. Never write a secret into a saved snapshot.

## Status

Implemented `swarm/src/boat/client.ts` (native `fetch` client), `swarm/src/boat/snapshot.ts`, and
the parallel scheduler in `swarm/src/orchestrator/scheduler.ts`. Sandboxes default to `small`
(2 vCPU, 4 GB RAM), `noEnv: true`, atomic `count` batching, per-command secret env, and
unconditional `DELETE` with `X-Ascii-Confirm-Delete`.

Local `boat` CLI is installed (`~/.local/bin/boat`), but nothing has run against the live Boat API yet.
**Next steps:** run `boat login`, save `BOAT_API_KEY` to `.env`, run `boat limits --all --json`, and
build the golden snapshot with `pnpm --filter @arctic/swarm snapshot:build`.
