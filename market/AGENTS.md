# market/: the competitor history database

Workstream 3. Owner: see `CONTRIBUTING.md`. Read the root `AGENTS.md` first.

## Goal

A database of the competitors and of what happened to them over time. It holds prices and plans, and
also qualitative facts: launches, new models, campaigns, viral moments, outages. Each fact has a date,
so the dashboard can scroll through months and line facts up with agent behaviour.

This database is not in the pricing loop. Agents never read it. It explains results after a run:
"we lost 30% of agents in November, and that month a competitor launched a new model".

## This folder owns

- The Keenable integration: Search, Fetch, SELECT, Monitors and Time Machine.
- The database and its storage choice (relational or document, the owner decides).
- The `Competitor` and `MarketRecord` records (`packages/contracts/src/market.ts`).

## Storage option: the shared D1

The dashboard Worker is bound to the D1 database `arctic26`. Market can store its data there, so the
dashboard reads it with no extra service. If you use it:

- Name your tables `market_*` and add their migrations to `db/migrations/` (`db/README.md`).
- Write with the D1-only token (`CLOUDFLARE_D1_TOKEN` in `.env`, see `docs/deploy.md`), through
  `wrangler d1 execute arctic26 --remote` or the D1 HTTP API.

## Gives to the others

| What                     | Shape          | To        |
| ------------------------ | -------------- | --------- |
| Competitors              | `Competitor`   | dashboard |
| Facts over time, by date | `MarketRecord` | dashboard |

## Must not

- Feed data into the swarm or into an agent prompt.
- Store a fact without `observed_at`, `source` and, when there is one, `source_url`.
- Label fixture or hand-written data as Keenable data. Use `source: "fixture"` or `"manual"`.
- Import from `mock/`, `swarm/` or `dashboard/`. Share only through `@arctic/contracts`.

## Done when

1. The competitors of the chosen product are in the database, with current prices from Keenable.
2. Past months come from Time Machine, or from a fixture that says so.
3. A monitor on one pricing page adds a new `MarketRecord` when the page changes.

Skill: `.cursor/skills/market-keenable/SKILL.md`.
