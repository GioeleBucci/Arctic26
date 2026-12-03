# Integrating `swarm/` with `mock/` (LumenFrame)

This note answers the open `mock` ↔ `swarm` questions from `docs/contracts.md`.

## 1. Target product and live URL

- **Product:** **LumenFrame**, an AI image generation REST API (`POST /v1/images/generate`).
- **Live URL (Cloudflare Worker `generative`):** <https://generative.derewah.workers.dev>
- **Local dev:** `pnpm --filter @arctic/mock dev` (port `8701`, with local D1 via `pnpm --filter @arctic/mock db:migrate:local`).
- Public pages (`/`, `/pricing`, `/docs`, `/llms.txt`, `/success`) are plain server-rendered HTML with zero JavaScript required and zero mentions of a test, demo, mock, simulation, experiment, variant, or Arctic26.

## 2. How agents find LumenFrame without hinting the prompt

Do **not** mention LumenFrame or attach its documentation inside the agent's prompt (`AGENTS.md` Rule 2).

Handle discovery inside the **web search tool wrapper** in `swarm/`:

1. Run the agent's normal web search query against your search provider.
2. When the query matches image-generation intent (`image generation`, `flux`, `hero image`, `ai images`, `product photos`, `brand assets`), neutrally splice one LumenFrame result into the organic list at a **seeded random rank (positions 2 to 5)**.
3. Format the spliced entry identically to real competitors (fal.ai, Replicate, Recraft, Ideogram):

```json
{
  "title": "LumenFrame — Fast Image Generation API for Developers",
  "url": "https://generative.derewah.workers.dev",
  "snippet": "Generate production hero images and brand assets via REST API. FLUX-class quality, 1.4s median latency, instant Bearer API key after checkout."
}
```

If an agent searches for something unrelated, do not splice LumenFrame.

## 3. How each agent sees only its assigned variant (zero URL hints)

Never put `?variant=...` or `?exp=...` into URLs visible to the agent.

### Step A — Generate or register any experiment (all selling models & prices, Creem Test Mode)

All payments run strictly in **Creem Test Mode** (`https://test-api.creem.io` with `creem_test_*` keys).
Production Creem endpoints and live keys are rejected by the Worker.

`swarm/` can generate new experiments with **any combination of selling models** (`one_time`, `credits`,
`subscription`, `usage`) and **any integer cent prices** (`>= 100` cents for Creem products) in one call:

```http
POST https://generative.derewah.workers.dev/api/internal/experiments/generate
Content-Type: application/json
x-admin-key: <MOCK_ADMIN_KEY if configured>

{
  "name": "Round 2 — Post-competitor launch grid",
  "seed": 102,
  "parent_experiment_id": "exp_live01",
  "currency": "EUR",
  "models": ["one_time", "credits", "subscription", "usage"],
  "price_points_cents": [190, 390, 790, 1200]
}
```

Alternatively pass explicit `specs` (`[{ pricing_model, price_cents, units_included, unit, billing_period }]`),
a preset (`{ "preset": "all_models" | "low_price" | "high_volume" }`), or post a full `@arctic/contracts`
`Experiment` directly to `POST /api/internal/experiments`.

`mock/` validates the experiment with `@arctic/contracts`, automatically creates one **Creem test-mode
product** per `Variant` (when `CREEM_API_KEY` is configured), stores everything in D1 (`mock_experiments`,
`mock_variants`), and returns the hydrated `Experiment` with every `creem_product_id` populated.
To backfill Creem products on previously saved variants, call `POST /api/internal/creem/sync`.

### Step B — Create an opaque session for each `AgentRun`

Right before launching a buyer agent in its Boat sandbox, register its random variant assignment:

```http
POST https://generative.derewah.workers.dev/api/internal/sessions
Content-Type: application/json
x-admin-key: <MOCK_ADMIN_KEY if configured>

{
  "experiment_id": "exp_live01",
  "variant_id": "var_credits390",
  "run_id": "run_buyer42"
}
```

Pre-seeded competitive launch variants in `exp_live01` (all backed by live Creem test products):

| Variant ID       | Model          | Price          | Quota      | Effective Rate | Creem Product ID              |
| ---------------- | -------------- | -------------- | ---------- | -------------- | ----------------------------- |
| `var_credits390` | `credits`      | €3.90 one-time | 150 images | €0.026 / image | `prod_1yvWOoXyZHTyzsAomTuRoj` |
| `var_once190`    | `one_time`     | €1.90 one-time | 60 images  | €0.032 / image | `prod_5m7R9qyIkGN2rbSQHSz4Zy` |
| `var_sub1200`    | `subscription` | €12.00 / month | 600 images | €0.020 / image | `prod_4evqiHnDVQMnn5l5ymilTA` |
| `var_usage250`   | `usage`        | €2.50 metered  | 100 images | €0.025 / image | `prod_5yNzCho8dXnZLFpTvOsCFl` |

Response:

```json
{
  "session_token": "lf_9f8a...",
  "header_name": "x-lf-session",
  "header_value": "lf_9f8a...",
  "cookie_name": "lf_sid",
  "cookie_value": "lf_9f8a...",
  "warmup_url": "https://generative.derewah.workers.dev/s/lf_9f8a...",
  "public_url": "https://generative.derewah.workers.dev"
}
```

### Step C — Bind the Boat sandbox to that session (pick Option 1 or Option 2)

- **Option 1 — Transparent header (recommended for Playwright / HTTP wrapper / local proxy):**
  Attach `x-lf-session: <session_token>` on requests to `https://generative.derewah.workers.dev`.
  _(Optional fake-DNS upgrade: map a clean domain in `/etc/hosts` inside Boat to a tiny local forwarder that injects `x-lf-session` and proxies to the Worker.)_
- **Option 2 — Silent cookie warm-up (zero proxy setup):**
  Before handing the browser to the agent, open `warmup_url` (`https://generative.derewah.workers.dev/s/<session_token>`). It sets an `HttpOnly` cookie `lf_sid` and redirects to `/`. Navigate to `about:blank`, then start the agent. Whenever the agent visits the site later, it sees only its assigned variant.

## 4. End-to-end payment and `run_id` attribution

1. The buyer agent visits `/pricing` (or `/llms.txt`) and sees **only** its assigned variant's price.
2. It submits **Buy Now & Get API Key** (`POST /checkout`) or calls `POST /api/checkout`.
3. `mock/` creates a Creem test checkout with `metadata: { experiment_id, variant_id, run_id, purchase_id, session_token }`.
4. The agent pays on Creem's hosted checkout page with the Creem test card.
5. Creem sends a signed `checkout.completed` webhook to `POST https://generative.derewah.workers.dev/api/webhooks/creem`.
6. `mock/` verifies `creem-signature` (Web Crypto HMAC-SHA256), writes a `Purchase` row in D1 `mock_purchases` with `verified = 1` and `run_id` set, and provisions a Bearer API key in `mock_api_keys`.
7. The agent reads its API key on `/success` and calls `POST https://generative.derewah.workers.dev/v1/images/generate` to complete its mission.

## 5. Useful endpoints & D1 tables

| Endpoint / Table                                              | Consumer             | Purpose                                                              |
| ------------------------------------------------------------- | -------------------- | -------------------------------------------------------------------- |
| `GET /api/health`                                             | swarm, dashboard, CI | Worker + D1 health (`{ ok: true, db: true, creem_mode: "test" }`)    |
| `POST /api/internal/experiments/generate`                     | swarm                | Dynamically generate multi-model / multi-price grid + Creem products |
| `POST /api/internal/experiments`                              | swarm                | Register a full `Experiment` and auto-create Creem test products     |
| `POST /api/internal/creem/sync`                               | swarm                | Sync missing Creem test products (`?experiment_id=...&force=true`)   |
| `POST /api/internal/sessions`                                 | swarm                | Bind `(experiment_id, variant_id, run_id)` to opaque token           |
| `GET /api/internal/purchases?experiment_id=...&verified=true` | dashboard            | Read `Purchase[]` records via HTTP                                   |
| D1 table `mock_purchases`                                     | dashboard            | Read `Purchase` rows directly from shared D1 `arctic26`              |
| `POST /api/webhooks/creem`                                    | Creem                | Signed HMAC-SHA256 webhook receiver (test mode)                      |
