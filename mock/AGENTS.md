# mock/: the target product and its Creem checkout

Workstream 1. Owner: see `CONTRIBUTING.md`. Read the root `AGENTS.md` first.

## Goal

**LumenFrame**: an AI image generation REST API (`POST /v1/images/generate`) that buyer agents can
find, buy through Creem test mode, and use.

## This folder owns

- The product itself: LumenFrame plain-HTML public pages (`/`, `/pricing`, `/docs`, `/llms.txt`,
  `/success`) and image generation API (`GET /v1/account`, `POST /v1/images/generate`,
  `GET /v1/assets/:id`).
- The Creem integration: one Creem test product per variant, checkouts (`POST /checkout`,
  `POST /api/checkout`), signed HMAC webhooks (`POST /api/webhooks/creem`), and unit/credit tracking.
- The agent-ready checkout: `POST /api/checkout` (JSON, optional `customer_email`) returns a Creem
  checkout link and an `order_status_url`; `GET /api/orders/:order_id` returns the API key once paid.
  `/llms.txt` documents the steps.
- The `Purchase` records (`packages/contracts/src/purchase.ts`), stored in D1 `mock_purchases`
  (`db/migrations/0001_mock_init.sql`) and served at `GET /api/internal/purchases`.
- Session-based variant isolation (`POST /api/internal/sessions`, `x-lf-session` header or `lf_sid`
  cookie via `/s/:token`), dynamic multi-model/multi-price experiment generation
  (`POST /api/internal/experiments/generate`), Creem test-mode product sync
  (`POST /api/internal/creem/sync`), and live active-price hooks
  (`GET /api/internal/creem/active-price`, `POST /api/internal/creem/apply-price`,
  `GET /api/internal/creem/history`) backed by `mock_active_pricing` and `mock_pricing_history`.
- `/admin` (LumenFrame only, open on purpose, `noindex`): the owner sets the live price per image by
  hand, with a checkbox to publish it as dynamic (`dynamic: true`). A price with `dynamic: true` on
  `ApplyPriceRequest` (stored in `mock_active_pricing.dynamic`) shows as the highlighted "Dynamic
  price" on `/` and `/pricing`; a plain hand-set price does not.
- Hosting on Cloudflare Workers (`generative`, <https://generative.derewah.workers.dev>).

## Product profile

The brand, unit words, currency and storefront copy come from the active product profile
(`ACTIVE_PRODUCT`, `profiles/`). `worker/storefront.ts` picks the pages: LumenFrame keeps its hand-built
`pages.ts`; any other profile gets the generic pages, which sell through the same agent-ready checkout.
The image API (`/v1/images/generate`) stays LumenFrame's.

## Runtime and deploy

- One Cloudflare Worker named `generative`. It serves `public/` as static pages (`/`, `/pricing`,
  `/docs`) and answers `/api/*` in `worker/index.ts`.
- Live at <https://generative.derewah.workers.dev>. A push to `main` that touches `mock/` redeploys
  it. Later it moves to its own domain (`docs/deploy.md`).
- Keep the pages readable as plain HTML. Buyer agents may read them without running JavaScript.
- The public name, URL and pages never say "mock", "test", "demo" or "Arctic26".
- Store purchases in D1 tables named `mock_*` (`db/README.md`). The dashboard reads them there.
- Keep `/api/health` working. Put Creem webhooks under `/api/`.

## Gives to the others

| What                        | Shape                      | To        |
| --------------------------- | -------------------------- | --------- |
| Purchases, from webhooks    | `Purchase`                 | dashboard |
| A Creem product per variant | `Variant.creem_product_id` | swarm     |

## Needs from the others

- The variants to sell, as `Variant` (from swarm).

## Must not

- Tell the agent that it is in a test. The product must look and act like a real product.
- Mark a purchase `verified` unless a signed Creem webhook confirmed it.
- Import from `swarm/`, `market/` or `dashboard/`. Share only through `@arctic/contracts`.

## Done when

1. One agent, by hand, finds the product, pays through a Creem test checkout, and uses it.
2. The webhook arrives, and the purchase is stored as `Purchase` with `verified: true`.
3. Each variant of an experiment has its own Creem product, and an agent sees only its variant's price.

Skill: `.cursor/skills/mock-creem/SKILL.md`.
