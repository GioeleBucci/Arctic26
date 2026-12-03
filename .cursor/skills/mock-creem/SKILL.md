---
name: mock-creem
description: Guides work in mock/, the target product that buyer agents buy, and its Creem test-mode integration (products per variant, checkouts, webhooks, credits, Purchase records). Use when building or changing the mock product, wiring Creem, handling Creem webhooks, or checking that one agent can buy and use the product.
---

# Mock product and Creem

Read `mock/AGENTS.md` for the scope. Read `docs/integrations/creem.md` for the links and the facts.

## Before you write Creem code

Read the current Creem docs, not your memory. Start from <https://docs.creem.io/llms.txt>, or use the
`creem` MCP server in `.cursor/mcp.json`. Use the test API (`https://test-api.creem.io`) only.

## Workflow

1. Decide the product with the team. It must be something agents buy today, with real competitors.
2. Get a test store and key. A keyless store comes from `POST /v1/sandboxes`. Keep the answer in
   `.secrets/`. Never print the claim token.
3. Create one Creem test product per `Variant`. Write its id back to `Variant.creem_product_id`.
4. Check the full path with one agent before any scale: find, pay, receive the webhook, use.
5. Store each purchase as a `Purchase`. Set `verified: true` only after the webhook signature checks.
6. Expose the product at a public URL that Boat sandboxes can reach. Record the URL in `.env.example`.

## Checklist before you hand off to the swarm

- [ ] One manual agent purchase has `verified: true`.
- [ ] Each variant shows only its own price to the agent that lands on it.
- [ ] Nothing on the product pages says "test", "demo" or "simulation".
- [ ] Webhook handling is idempotent by event id.
- [ ] `docs/integrations/creem.md` Status says what ran and what did not.
