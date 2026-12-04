# Deploy

Five Cloudflare Workers. Four share one D1 database; `arctic26-realtime` uses its own Durable Objects.
Four are public and one (`arctic26-swarm`) is internal only.

| Site          | Folder       | Worker               | URL now                                                                                       | Domain later              |
| ------------- | ------------ | -------------------- | --------------------------------------------------------------------------------------------- | ------------------------- |
| Dashboard     | `dashboard/` | `arctic26-dashboard` | <https://arctic26-dashboard.derewah.workers.dev>                                              | `dashboard.<our domain>`  |
| Mock site     | `mock/`      | `generative`         | <https://generative.derewah.workers.dev>                                                      | `generative.<our domain>` |
| Market worker | `market/`    | `arctic26-market`    | <https://arctic26-market.derewah.workers.dev>                                                 | `market.<our domain>`     |
| Swarm worker  | `swarm/`     | `arctic26-swarm`     | Internal (`workers_dev: false`); served at `/simulation` and `/api/simulation/*` on Dashboard | Internal Service Binding  |
| Live rooms    | `realtime/`  | `arctic26-realtime`  | <https://arctic26-realtime.derewah.workers.dev> (`/parties/swarm-room/<experiment_id>`)       | `realtime.<our domain>`   |

Public Workers answer `GET /api/health` with `{"ok":true,"db":true}` when the Worker and D1 are up.
The swarm runner UI lives at <https://arctic26-dashboard.derewah.workers.dev/simulation> and calls
same-origin `/api/simulation/*` routes.

| Shared resource | Value                                                                     |
| --------------- | ------------------------------------------------------------------------- |
| D1 database     | `arctic26`, binding `DB`, migrations in `db/migrations/` (`db/README.md`) |
| Account         | Davide's personal Cloudflare account (`a9a5397e0e67af6cd69a9fa0e258fa6b`) |

## Service Bindings

Workers talk to same-account Workers over Cloudflare Service Bindings instead of public `*.workers.dev` URLs. This avoids Cloudflare Error 1042 and keeps `arctic26-swarm` private.

| Caller Worker        | Binding            | Target Worker       | Purpose                                                                                   |
| -------------------- | ------------------ | ------------------- | ----------------------------------------------------------------------------------------- |
| `arctic26-dashboard` | `SWARM_SERVICE`    | `arctic26-swarm`    | Proxies allowlisted `/api/simulation/*` routes with `x-forwarded-prefix: /api/simulation` |
| `arctic26-dashboard` | `MOCK_SERVICE`     | `generative`        | Checks mock product health from `GET /api/mock/health`                                    |
| `arctic26-dashboard` | `REALTIME_SERVICE` | `arctic26-realtime` | Reads the live room snapshot for the run estimate in `GET /api/run`                       |
| `arctic26-swarm`     | `MOCK_SERVICE`     | `generative`        | Registers experiments, creates sessions, and runs agent HTTP calls against LumenFrame     |
| `arctic26-swarm`     | `SELF_SERVICE`     | `arctic26-swarm`    | Fans out each buyer agent to `/api/internal/run-agent` in a fresh Worker invocation       |
| `arctic26-swarm`     | `REALTIME_SERVICE` | `arctic26-realtime` | Posts `room.init` and the final state of runs that ended without one                      |

The mock Worker is named `generative` on purpose. Its URL is public and the buyer agents read it.

## How a deploy happens

| Workflow               | Runs when                                                 | Does                          |
| ---------------------- | --------------------------------------------------------- | ----------------------------- |
| `ci.yml`               | Every push and pull request                               | `mise run check`              |
| `deploy-dashboard.yml` | Push to `main` that touches `dashboard/` or a shared file | check, migrate, build, deploy |
| `deploy-mock.yml`      | Push to `main` that touches `mock/` or a shared file      | check, migrate, deploy        |
| `deploy-market.yml`    | Push to `main` that touches `market/` or a shared file    | check, migrate, deploy, sync  |
| `deploy-swarm.yml`     | Push to `main` that touches `swarm/` or a shared file     | check, migrate, deploy, sync  |
| `deploy-realtime.yml`  | Push to `main` that touches `realtime/` or a shared file  | check, deploy, sync (no D1)   |

`deploy-realtime.yml` and `deploy-swarm.yml` both sync the GitHub secret `REALTIME_INGEST_KEY` to their
Worker. Both Workers must hold the same value, or agent writes get 401. Rotate it with
`openssl rand -hex 32 | gh secret set REALTIME_INGEST_KEY -R GioeleBucci/Arctic26`, then run both deploys.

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

## Deploy a fork for another product

A fork benchmarks its own product from its own Cloudflare account. It deploys only what Boat agents and
Creem must reach (storefront, live rooms, swarm) and runs the dashboard and market locally against the
deployed D1 through wrangler remote bindings. The steps are in
`.cursor/skills/run-on-your-product/SKILL.md`. Deploy workflows also run when `profiles/` changes.

## Local development

`mise run dev` starts both: the dashboard with Vite (Worker and a local D1 inside), and the mock site
with `wrangler dev` on port 8701. Apply migrations to each local database with
`pnpm --filter @arctic/<dashboard|mock> db:migrate:local`. On `localhost` and `127.0.0.1`,
`/api/simulation/*` falls back to `SWARM_DEV_URL` (default `http://127.0.0.1:4002`) when
`SWARM_SERVICE` is not bound.

The local runtime supports compatibility dates up to the `workerd` version that wrangler ships. If it
says the date is too new, set `compatibility_date` in that folder's `wrangler.jsonc` to an older day.
