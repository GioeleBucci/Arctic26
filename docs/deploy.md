# Deploy

The dashboard runs as one Cloudflare Worker. The Worker serves the Vite build as static assets and
answers `/api/*` itself. It is bound to one D1 database.

| What         | Value                                                                     |
| ------------ | ------------------------------------------------------------------------- |
| Live URL     | <https://arctic26-dashboard.derewah.workers.dev>                          |
| Health check | <https://arctic26-dashboard.derewah.workers.dev/api/health>               |
| Worker       | `arctic26-dashboard` (config: `dashboard/wrangler.jsonc`)                 |
| D1 database  | `arctic26`, binding `DB`, migrations in `dashboard/migrations/`           |
| Account      | Davide's personal Cloudflare account (`a9a5397e0e67af6cd69a9fa0e258fa6b`) |

## How a deploy happens

Every push and pull request runs `mise run check` (`.github/workflows/ci.yml`). A push to `main` then:

1. applies new D1 migrations (`wrangler d1 migrations apply arctic26 --remote`),
2. builds the dashboard (`vite build`),
3. deploys the Worker (`wrangler deploy`).

There is no access gate in front of the Worker. The URL is public, so never serve a secret from it.

## Tokens

Each token is scoped to the one account and expires on 2027-01-02. They live in Davide's 1Password
(vault "Employee"). Never paste them in chat or commit them.

| 1Password item                                | Permissions                                            | Used by                                     |
| --------------------------------------------- | ------------------------------------------------------ | ------------------------------------------- |
| `Arctic26 Cloudflare deploy (GitHub Actions)` | Workers Scripts Write, D1 Write, Account Settings Read | GitHub secret `CLOUDFLARE_API_TOKEN`        |
| `Arctic26 Cloudflare D1 (market workstream)`  | D1 Write                                               | `market/`, to write competitor data into D1 |

Both were minted from the account's global API key, which no deploy uses. To rotate the deploy token,
mint a new one with the same permissions, store it in 1Password, then run:

```bash
op read "op://Employee/Arctic26 Cloudflare deploy (GitHub Actions)/credential" \
  | gh secret set CLOUDFLARE_API_TOKEN -R GioeleBucci/Arctic26
```

## Deploy by hand

```bash
cd dashboard
export CLOUDFLARE_API_TOKEN=$(op read "op://Employee/Arctic26 Cloudflare deploy (GitHub Actions)/credential")
pnpm run db:migrate:remote && pnpm run deploy
```

## Local development

`mise run dev` starts Vite with the Worker and a local D1 (Miniflare). Apply migrations to the local
database with `pnpm --filter @arctic/dashboard db:migrate:local`.

The local runtime supports compatibility dates up to the `workerd` version that wrangler ships. If
Vite says the date is too new, set `compatibility_date` in `dashboard/wrangler.jsonc` to an older
day.
