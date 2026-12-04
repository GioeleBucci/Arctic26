---
name: local-dev
description: Runs the whole stack on this machine with one real buyer agent: realtime rooms, the swarm server in local-only mode, and the dashboard, wired to each other. Use when the user wants to run things locally, test the live protocol end to end, demo without Boat, or set up a new machine.
---

# Local development

## Once

1. `mise install`, then `mise run setup` (installs, git hooks, creates `.env`).
2. Put `VERDA_API_KEY` in `.env`. The local agent and its judge run on Verda. Nothing else is required.

## Every time

```bash
mise run local
```

It starts three processes and prefixes their logs:

| Process | Port | Notes |
| --- | --- | --- |
| realtime | 1999 | `wrangler dev`; key from `realtime/.dev.vars` (written for you) |
| swarm | 4002 | `SWARM_LOCAL_ONLY=1`: runs agents in this process, never on Boat; at most 1 agent |
| dashboard | 5173 | `VITE_REALTIME_URL=http://127.0.0.1:1999`; local D1 migrations applied first |

Open <http://localhost:5173>, choose **1 agent**, set your cost, release. The dashboard follows the agent
live: phase, leaning, conviction, the marker and the pipeline.

Without the dashboard, run one agent and print its live states:

```bash
mise run local:agent            # HTTP mode: reads pages, can call the checkout API, cannot type a card
mise run local:agent -- --browser   # Playwright Chromium, if installed: can pay the Creem test checkout
```

## Limits

- Local agents use HTTP mode by default. They can read pages and call `POST /api/checkout`, but they
  cannot fill Creem's card form. Boat VMs (and `--browser`) can.
- The target is the deployed LumenFrame site, so Creem webhooks and purchases are real test-mode events.
- Each local run costs Verda tokens: about 16 turns for the buyer plus 8 short judge calls.

## Keep it working

- `scripts/local-dev.mjs` is the only place that wires ports and env. Change it, not the services.
- New env a service needs locally goes into that script, and into `.env.example` if it is a secret.
