# mock/: the target product and its Creem checkout

Workstream 1. Owner: see `CONTRIBUTING.md`. Read the root `AGENTS.md` first.

## Goal

A product that buyer agents can find, buy through Creem test mode, and use. The product is not
decided yet. A generative AI service (images, video or audio) is the favourite. The owner decides.

## This folder owns

- The product itself: what it does, its public pages, its API.
- The Creem integration: one Creem test product per variant, checkouts, webhooks, credits.
- The `Purchase` records (`packages/contracts/src/purchase.ts`).
- Hosting at a public URL, so that agents in Boat sandboxes can reach it.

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
