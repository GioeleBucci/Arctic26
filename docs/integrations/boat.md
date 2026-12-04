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

Verified live against `https://boat.dev/api/v1`:

- Live `GET /limits` confirmed active `box_100` plan (`maxActiveSandboxes: 300`, `startsPerMinute: 30`,
  `hourLimit: 210`, `dayLimit: 840`, `2777.78` VM hours included).
- Built and verified golden snapshot `shadow-market-buyer-v1` (`small` Ubuntu 24.04 VM, `noEnv: true`,
  Node 24, Playwright Chromium, verified outbound HTTPS, and builder sandbox deleted cleanly in `finally`).
- Implemented `swarm/src/boat/client.ts`, `swarm/src/boat/snapshot.ts`, `swarm/src/orchestrator/scheduler.ts`,
  and the local test workbench (`http://127.0.0.1:4002`).

- VM reuse (2026-12-04): one sandbox works through `runs_per_vm` runs (1 to 4) in order. Each run reports
  by signed callback; only the last asks the swarm to delete the sandbox. The sandbox TTL is
  `min(3600 s, 720 s × runs)` as the last-resort cleanup. Verified live on 2026-12-04: `exp_536248olwKaC` ran 50 runs on 25 VMs (2 per VM).

**Next step:** run live multi-model buyer agents from `shadow-market-buyer-v1` against LumenFrame and
verify Creem test-mode checkouts end-to-end.
