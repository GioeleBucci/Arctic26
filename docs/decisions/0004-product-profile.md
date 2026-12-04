# 0004: One product profile per product under test

Date: 2026-12-04

## Context

Calibre was built for one made-up product, LumenFrame. Its name, the word "image", the euro, the
competitors, the buyer prompts and the dashboard's axes were hardcoded in all five workstreams. We
want a coding agent to set the same system up for anyone's product, without touching code, and without
changing the LumenFrame demo.

## Decision

- Everything product-specific moves into `profiles/<slug>/`: `product.json` (`ProductProfile`) and
  `market.json` (`MarketProfile`). Both are zod schemas in `@arctic/contracts`, validated at import.
- `profiles/active.ts` and `profiles/active-market.ts` select the folder with a static JSON import, so
  Cloudflare Workers bundle it. The market profile has its own entry point, and the boundary check keeps
  the swarm from importing it: competitor data never reaches the agents.
- LumenFrame keeps its hand-built storefront pages (`storefront.template: "lumenframe"`). Any other
  product gets a generic storefront rendered from the profile.
- The dashboard's herd simulation stays as tuned. Its constants scale by the profile's axes; for
  LumenFrame the factors are exactly 1, and a test pins the demo's numbers.
- A fork runs the dashboard and market locally and deploys only what Boat agents and Creem must reach:
  the storefront, the live rooms and the swarm (`.cursor/skills/run-on-your-product/SKILL.md`).

## Why not the alternatives

| Option                                     | Why not                                                                            |
| ------------------------------------------ | ---------------------------------------------------------------------------------- |
| Environment variables per Worker           | Dozens of values in five places, no validation, and prompts do not fit in env vars |
| A managed multi-tenant service             | Out of scope; the brief is a repo an agent adapts, not a hosted product            |
| Point agents at the product's real website | No per-agent price and no verified Creem purchase, so no experiment                |
| Run every Worker locally behind a tunnel   | Extra moving parts (tunnel, relay sandbox) for what three free Worker deploys give |

## Consequences

- A new product is a new profile folder plus a deploy to the user's Cloudflare account.
- Internal names still say image (`pricePerImg`, `pack_images` columns). They are not shown to anyone.
- The LumenFrame fixtures, the controlled NovaPulse competitor and the hand-written October to December
  timeline stay LumenFrame-only; another profile starts with no fixture history.
