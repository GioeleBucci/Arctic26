# swarm/: the buyer agents on Boat

Workstream 2. Owner: see `CONTRIBUTING.md`. Read the root `AGENTS.md` first.

## Goal

Run many buyer agents in parallel, one Boat sandbox each. Every agent gets a mission, a persona, a
budget and web search. It finds options by itself, compares them, and buys one or walks away.

## This folder owns

- Experiments and their variants (`Experiment`, `Variant`). The price of each variant is fixed before the run.
- Variant assignment: each agent lands on an variant at random. No price is personalised to an agent.
- The master prompt, its paraphrases, the personas and the missions.
- The agent loop and its tools (web search, browser, payment).
- The Boat runner: snapshot, fork, run, collect, delete.
- The `AgentRun` records (`packages/contracts/src/swarm.ts`).
- Live agent state: the agent publishes `AgentLiveState` to the `realtime/` room on every tool call, and a
  cheap Verda judge rates its leaning and conviction (`src/agent/live.ts`, `docs/live-protocol.md`).
- VM reuse: `agent_count` is the number of parallel VMs; each VM works through `runs_per_vm` runs (1 to 4)
  back to back with a fresh browser, and the sandbox is deleted after its last run.
- The `http_request` tool, so agents can buy through a documented checkout API.
- The choice of prices for the next experiment, from the results of the last one.

## Product profile

The master prompt paraphrases, personas, missions, default variants, target name and the organic search
listing come from the active product profile (`ACTIVE_PRODUCT`). Edit `profiles/<slug>/product.json`,
not `src/orchestrator/prompts.ts`. The swarm never imports the market profile. When the dashboard that
proxies to the swarm runs on localhost (a fork's setup), set `SWARM_PUBLIC_URL` so Boat VMs can call back.

## Gives to the others

| What                     | Shape        | To              |
| ------------------------ | ------------ | --------------- |
| Experiments and variants | `Experiment` | mock, dashboard |
| One record per agent     | `AgentRun`   | dashboard       |

## Needs from the others

- A Creem product per variant, and a public URL for the product (from mock).

## Must not

- Hint at the target. The prompt never names the mock product, never says "test", "simulation" or
  "experiment", and never ranks one vendor above another. Search finds the target or it does not.
- Give agents the market database, Time Machine or monitors. Agents see the web as it is today.
- Import from `mock/`, `market/` or `dashboard/`. Share only through `@arctic/contracts`.

## Done when

1. One agent in one Boat sandbox finishes a mission and writes an `AgentRun`.
2. N agents run in parallel within the Boat start limits, and every sandbox is deleted after.
3. An experiment with three or more variants finishes, and its runs are ready for the dashboard.

Skill: `.cursor/skills/swarm-boat/SKILL.md`.
