# Deploy

Four public Cloudflare Workers share one D1 database.

| Site          | Folder       | Worker               | URL now                                          | Domain later              |
| ------------- | ------------ | -------------------- | ------------------------------------------------ | ------------------------- |
| Dashboard     | `dashboard/` | `arctic26-dashboard` | <https://arctic26-dashboard.derewah.workers.dev> | `dashboard.<our domain>`  |
| Mock site     | `mock/`      | `generative`         | <https://generative.derewah.workers.dev>         | `generative.<our domain>` |
| Market worker | `market/`    | `arctic26-market`    | <https://arctic26-market.derewah.workers.dev>    | `market.<our domain>`     |
| Swarm worker  | `swarm/`     | `arctic26-swarm`     | <https://arctic26-swarm.derewah.workers.dev>     | `swarm.<our domain>`      |

Both answer `GET /api/health` with `{"ok":true,"db":true}` when the Worker and D1 are up.

| Shared resource | Value                                                                     |
| --------------- | ------------------------------------------------------------------------- |
| D1 database     | `arctic26`, binding `DB`, migrations in `db/migrations/` (`db/README.md`) |
| Account         | Davide's personal Cloudflare account (`a9a5397e0e67af6cd69a9fa0e258fa6b`) |

The mock Worker is named `generative` on purpose. Its URL is public and the buyer agents read it.

## How a deploy happens

| Workflow               | Runs when                                                 | Does                          |
| ---------------------- | --------------------------------------------------------- | ----------------------------- |
| `ci.yml`               | Every push and pull request                               | `mise run check`              |
| `deploy-dashboard.yml` | Push to `main` that touches `dashboard/` or a shared file | check, migrate, build, deploy |
| `deploy-mock.yml`      | Push to `main` that touches `mock/` or a shared file      | check, migrate, deploy        |
| `deploy-market.yml`    | Push to `main` that touches `market/` or a shared file    | check, migrate, deploy, sync  |
| `deploy-swarm.yml`     | Push to `main` that touches `swarm/` or a shared file     | check, migrate, deploy, sync  |

Shared files are `packages/contracts/`, `db/`, `pnpm-lock.yaml`, `mise.toml` and the deploy
workflows. Both deploy workflows call `_deploy-worker.yml`. Migrations never run twice at once. Run
either deploy by hand from the Actions tab (`workflow_dispatch`).

There is no access gate in front of either Worker. Never serve a secret from them.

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

## Move to our own domain

When the zone is on the Cloudflare account:

1. Mint a new deploy token. Keep the three account permissions and add, for that zone only, the zone
   permissions that Workers Custom Domains need. Check
   <https://developers.cloudflare.com/workers/configuration/routing/custom-domains/> first.
2. Replace the GitHub secret as shown above.
3. In each `wrangler.jsonc`, uncomment the `routes` line and set the hostname.
4. Push. The deploy creates the DNS record and the certificate.
5. Update the URLs in this file, `mock/AGENTS.md`, `dashboard/AGENTS.md` and `.env.example`.

## Deploy by hand

```bash
export CLOUDFLARE_API_TOKEN=$(op read "op://Employee/Arctic26 Cloudflare deploy (GitHub Actions)/credential")
cd dashboard && pnpm exec wrangler d1 migrations apply arctic26 --remote && pnpm run deploy
cd ../mock && pnpm run deploy
```

## Local development

`mise run dev` starts both: the dashboard with Vite (Worker and a local D1 inside), and the mock site
with `wrangler dev` on port 8701. Apply migrations to each local database with
`pnpm --filter @arctic/<dashboard|mock> db:migrate:local`.

The local runtime supports compatibility dates up to the `workerd` version that wrangler ships. If it
says the date is too new, set `compatibility_date` in that folder's `wrangler.jsonc` to an older day.
