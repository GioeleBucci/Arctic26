# Contracts

The four workstreams share data only through the types in `packages/contracts/src/`. This page says
who writes each type and who reads it. To change a type, follow the `change-a-contract` skill.

## Who writes what

| Type                                                                                         | Written by      | Read by                  | File                |
| -------------------------------------------------------------------------------------------- | --------------- | ------------------------ | ------------------- |
| `Experiment`, `Variant`                                                                      | swarm           | mock, dashboard          | `src/experiment.ts` |
| `AgentRun`                                                                                   | swarm           | dashboard                | `src/swarm.ts`      |
| `Purchase`                                                                                   | mock            | dashboard                | `src/purchase.ts`   |
| `Competitor`                                                                                 | market          | dashboard                | `src/market.ts`     |
| `MarketRecord`                                                                               | market          | dashboard                | `src/market.ts`     |
| `ActiveSitePrice`, `ApplyPriceRequest`, `ApplyPriceResponse`, `PricingAgentDecisionResponse` | mock, dashboard | mock, dashboard          | `src/pricing.ts`    |
| `AgentLiveState`, `LiveRoomInit`                                                             | swarm           | dashboard (via realtime) | `src/live.ts`       |

Each type has a sample file in `packages/contracts/fixtures/`. The fixtures are fictional. The
dashboard builds against them until the real sources are up. `mise run check` fails if a fixture stops
matching its schema.

## How the data flows

```txt
 swarm ── Experiment, Variant ──► mock ── Creem test product per variant
   │                                │
   │ AgentRun                       │ Purchase (from Creem webhooks)
   ▼                                ▼
 dashboard ◄──────────────────── reads all ◄──── market (Competitor, MarketRecord)
```

Live agent state goes swarm → `realtime/` room → dashboard over WebSocket while agents work. See
`docs/live-protocol.md`. `AgentRun` also carries `checkout_path` and `cites_agent_ready` (both optional).

The market database feeds only the dashboard. It explains results after a run. It never reaches the
agents.

## Open questions

Each owner pair decides these and writes the answer here.

| Question                                                                         | Owners                 | Decision / Status                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| -------------------------------------------------------------------------------- | ---------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| How does the dashboard read each source: HTTP endpoints, files, or one database? | all                    | `mock/` uses shared Cloudflare D1 `arctic26` (`mock_purchases` + `GET /api/internal/purchases` on `generative.derewah.workers.dev`). `swarm/` persists JSON under `swarm/data/` and serves `GET /experiments`, `GET /runs`, `GET /traces/:expId/:runId`, and `POST /experiments/run` on port `4002` (with fixture fallback). `market/` writes `market_competitors` and `market_records` in shared D1 `arctic26` (`0004_market_init.sql`) and serves `GET /api/snapshot`, `GET /api/records`, and `POST /api/monitors/trigger` on `arctic26-market.derewah.workers.dev` (`market/DASHBOARD_INTEGRATION.md`). |
| How does an agent see only its variant's price, without a hint?                  | mock, swarm            | Decided (`swarm/MOCK_INTEGRATION.md`): `POST /api/internal/sessions` returns an opaque token passed via `x-lf-session` header or `/s/:token` cookie.                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| How do agents find the target product with plain web search?                     | mock, swarm            | Decided (`swarm/MOCK_INTEGRATION.md`): `swarm/` web-search wrapper neutrally splices LumenFrame at a seeded rank (2-5) for image-generation queries.                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| How does a Creem checkout link back to the `AgentRun` that paid it?              | mock, swarm            | Decided: `mock/` passes `{ experiment_id, variant_id, run_id, purchase_id }` in Creem checkout `metadata` and reads it back on webhook delivery.                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| How are the next experiment's variants chosen from the last results?             | swarm, dashboard, mock | Decided: `dashboard/` runs a post-run DeepSeek-on-Verda pricing decision agent (`POST /api/pricing-agent/decide`) that reads the active Creem & LumenFrame config via `GET /api/internal/creem/active-price`, evaluates `AgentRun[]` and Keenable insights, and pushes live price changes through `POST /api/internal/creem/apply-price` (`mock_active_pricing` + `mock_pricing_history`).                                                                                                                                                                                                                  |
