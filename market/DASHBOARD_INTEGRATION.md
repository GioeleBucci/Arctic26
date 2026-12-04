# Integrating `dashboard/` with `market/`

This guide shows how `dashboard/` reads competitor history and fires the live Keenable Page Monitor
trigger on stage without importing code from `market/`.

## 1. Deployed Worker & Shared D1

- **Market Worker URL:** `https://arctic26-market.derewah.workers.dev` (local dev: `http://localhost:8703`)
- **Shared D1 database (`arctic26`, binding `DB`):**
  - `market_competitors` (`id`, `name`, `homepage`, `pricing_url`, `category`)
  - `market_records` (`id`, `competitor_id`, `observed_at`, `captured_at`, `kind`, `title`, `summary`, `data_json`, `source`, `source_url`)
  - Note: parse `data_json` with `JSON.parse(row.data_json)` and validate with `MarketRecord.parse(...)` from `@arctic/contracts`.

Every `/api/*` endpoint on `arctic26-market` sets `Access-Control-Allow-Origin: *`, so the dashboard
can either query D1 through its own Worker or fetch straight from `arctic26-market`.

## 2. Reading Competitors & Timeline Records

### Full snapshot in one request

```http
GET https://arctic26-market.derewah.workers.dev/api/snapshot
```

Returns:

- `competitors`: `Competitor[]`
- `records`: `MarketRecord[]` sorted newest-first by `observed_at`
- `monitors`: active monitor status (`webhook_secret` is never exposed)
- `demo_competitor`: current price and version on `/demo-competitor/pricing`
- `meta`: `{ total_records, live_keenable_count, fixture_count, has_fixture_data, db_fallback }`
  — show a visible badge when `meta.has_fixture_data` or `record.source === "fixture"` is true.

### Time-slider filtered records

```http
GET https://arctic26-market.derewah.workers.dev/api/records?from=2026-11-01T00:00:00Z&to=2026-11-30T23:59:59Z
```

Optional query parameters: `competitor_id`, `from`, `to`, `kind`, `source`, `exclude_fixtures=true`.

## 3. Dashboard Button: Trigger Live Competitor Change + Keenable Webhook

For the final pitch beat (`docs/demo.md`), wire a button on the dashboard to:

```http
POST https://arctic26-market.derewah.workers.dev/api/monitors/trigger
Content-Type: application/json

{
  "price_cents": 220,
  "plan_name": "Turbo Flash Credit Pack",
  "headline": "NovaPulse V2 Turbo cuts 100-image API pack from 4.50 EUR to 2.20 EUR."
}
```

_(Sending an empty `{}` body automatically toggles the controlled page between `450` cents and `220`
cents; sending `{"reset": true}` restores the `450`-cent baseline.)_

What happens when called:

1. Updates the public controlled competitor page at
   `https://arctic26-market.derewah.workers.dev/demo-competitor/pricing` (which openly states that
   Shadow Market operates it for live demo testing).
2. Ensures an active Keenable Page Monitor watches that URL (persisting Keenable's one-time
   `webhook.secret` in D1 `market_monitors`) and calls `POST https://api.keenable.ai/v1/monitors/{id}/trigger`.
3. Within a few seconds, Keenable crawls the updated page and delivers a signed Standard Webhook
   (`monitor.page.changed`) to `POST https://arctic26-market.derewah.workers.dev/api/webhooks/keenable`.
4. The webhook handler verifies HMAC-SHA256 (`webhook-id`, `webhook-timestamp`, `webhook-signature`),
   deduplicates by `event.id`, and writes a new `MarketRecord` (`source: "keenable_monitor"`) into
   `market_records`.
5. Poll `GET /api/snapshot` (or `GET /api/monitors/poll?monitor_id=...&run_id=...`) every 2–3 seconds
   after clicking Trigger to render the newly arrived `keenable_monitor` record live on screen.
6. If `KEENABLE_API_KEY` is missing or the network fails on stage, the endpoint returns
   `mode: "fixture_fallback"` and writes a clearly labeled `source: "fixture"` record so the demo
   never stalls.

## 4. Refreshing Live Keenable Competitor Data

```http
POST https://arctic26-market.derewah.workers.dev/api/sync
Content-Type: application/json

{ "include_time_machine": true, "include_search": true, "include_select": false }
```

## 5. Post-Simulation Vendor Discovery & Causal Insights

After a buyer-swarm experiment finishes, send its `AgentRun[]` records to `market/` (strictly **after**
the run, never inside the agent loop):

```http
POST https://arctic26-market.derewah.workers.dev/api/enrich-from-runs
Content-Type: application/json

{
  "runs": [ /* AgentRun[] from swarm/ */ ],
  "max_new_vendors": 4,
  "include_time_machine": true
}
```

What this does:

1. Tallies which real competitors agents saw and bought (`chosen_vendor`, `vendors_seen`, verbatim `reason` quotes) while filtering out the target product (`LumenFrame`).
2. For any **new** competitor surfaced by the swarm that is not yet in `market_competitors`, runs live **Keenable Search + Fetch (+ Time Machine)** to discover its pricing page, extract integer `price_cents`, and save validated `Competitor` + `MarketRecord` rows in D1 (`discovered_by_swarm: true`).
3. Returns `summary` + `insights[]` explaining _why_ agents chose each competitor, backed by Keenable's live market records.

To read the current overview of tracked & swarm-discovered competitors at any time:

```http
GET https://arctic26-market.derewah.workers.dev/api/insights
```
