# market/: the competitor history database

Workstream 3. Owner: see `CONTRIBUTING.md`. Read the root `AGENTS.md` first.

## Goal

A time-ordered database of LumenFrame's AI image generation competitors (`fal.ai`, `Replicate`,
`Recraft`, `Ideogram`, `Black Forest Labs`, plus one controlled demo vendor `NovaPulse AI`) holding
both structured prices/plans and qualitative events (launches, new models, promotions, viral moments)
over time.

This database stays strictly out of the pricing loop. Buyer agents never read it. It explains agent
share shifts on the dashboard after a run (70% baseline in October -> 40% after November competitor
launches and price cuts -> recovery in December).

The competitors, Keenable search queries, keyless pricing prompt, discovery query and target tokens
come from the active market profile (`@arctic/contracts/market-profile`, `profiles/<slug>/market.json`).
Reads skip competitors stored under another category. The fixture timeline and NovaPulse stay
LumenFrame-only.

## This folder owns

- The Keenable integration (`worker/keenable.ts`, `worker/sync.ts`, `worker/monitors.ts`):
  - **Search** (`/v1/search` keyed, `/v1/search/public` keyless) for competitor launches and news.
  - **Fetch** (`/v1/fetch` with `content.schema` / `content.prompt`, `/v1/fetch/public` keyless) for
    current competitor pricing in integer minor units (`price_cents`).
  - **Time Machine** (`/v1/time-machine/fetch`, `/v1/time-machine/search`, `/v1/time-machine/versions`
    with RFC 3339 `as_of`), with automatic `fixture` fallback when Early Access returns `403`.
  - **SELECT** (`https://select.keenable.ai/mcp`) for multi-page table extraction when keyed.
  - **Monitors & Standard Webhooks** (`POST /v1/monitors`, `POST /v1/monitors/{id}/trigger`, and
    `POST /api/webhooks/keenable` verified with HMAC-SHA256 on raw body + 5-minute replay window +
    `event.id` idempotency).
- Shared Cloudflare D1 tables (`db/migrations/0004_market_init.sql`):
  `market_competitors`, `market_records`, `market_monitors`, `market_webhook_events`, and
  `market_demo_competitor_state`.
- Cloudflare Worker `arctic26-market` (`https://arctic26-market.derewah.workers.dev`), deployed by
  `.github/workflows/deploy-market.yml`, serving `/api/*` and the controlled public competitor page
  at `/demo-competitor/pricing` (`market/DASHBOARD_INTEGRATION.md`).
- The `Competitor` and `MarketRecord` records (`packages/contracts/src/market.ts`).

## Gives to the others

| What                        | Shape          | To        |
| --------------------------- | -------------- | --------- |
| Competitors                 | `Competitor`   | dashboard |
| Facts over time, by date    | `MarketRecord` | dashboard |
| Live monitor trigger button | HTTP POST JSON | dashboard |

## Must not

- Feed data into `swarm/` or into any buyer agent prompt.
- Store a fact without `observed_at`, `source` and, when there is one, `source_url`.
- Label fixture or hand-written data as Keenable data. Use `source: "fixture"` or `"manual"`.
- Expose `webhook_secret` in any public HTTP response.
- Import from `mock/`, `swarm/` or `dashboard/`. Share only through `@arctic/contracts`.

## Done when

1. The competitors of LumenFrame are in D1, with live pricing fetched through Keenable.
2. Past months come from Time Machine when enabled, or from clearly labeled `fixture` records.
3. Clicking the dashboard trigger updates `/demo-competitor/pricing`, runs Keenable `trigger()`, and
   lands a verified `MarketRecord` via `POST /api/webhooks/keenable`.

Skill: `.cursor/skills/market-keenable/SKILL.md`.
