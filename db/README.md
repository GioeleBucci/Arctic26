# db/: the shared D1 database

One D1 database, `arctic26`, is bound as `DB` to both Workers (`dashboard/` and `mock/`). Its SQL
migrations live in `db/migrations/`. Every deploy workflow applies them before it deploys, one run at
a time.

## Table names

Each workstream owns the tables with its prefix, and writes their migrations.

| Prefix       | Owner     | Example            |
| ------------ | --------- | ------------------ |
| `mock_`      | mock      | `mock_purchases`   |
| `swarm_`     | swarm     | `swarm_agent_runs` |
| `market_`    | market    | `market_records`   |
| `dashboard_` | dashboard | `dashboard_run`    |

The dashboard reads the other tables and owns only `dashboard_run` (single persistent run state). Columns follow the shapes in `packages/contracts`.

## Commands

- Create a migration: `cd dashboard && pnpm exec wrangler d1 migrations create arctic26 <prefix>_<what>`.
- Apply locally, per Worker: `pnpm --filter @arctic/dashboard db:migrate:local` (and the same for
  `@arctic/mock`). Each Worker keeps its own local database in `.wrangler/`.
- Never edit a migration that CI has applied. Add a new one.
