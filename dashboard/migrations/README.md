# D1 migrations

SQL migrations for the `arctic26` D1 database. CI applies them before each deploy
(`wrangler d1 migrations apply arctic26 --remote`).

- Create one with `pnpm --filter @arctic/dashboard exec wrangler d1 migrations create arctic26 <name>`.
- Apply locally with `pnpm --filter @arctic/dashboard db:migrate:local`.
- Never edit a migration that CI has applied. Add a new one.
- Tables that `market/` writes start with `market_`. The market owner writes their migrations here.
