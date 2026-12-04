# Creem

Creem is the merchant of record for every variant under test. Each variant and each shadow offer is
a real Creem test product. A buyer agent that buys gets a real customer, checkout and credits balance.

## Links

| What                               | Where                                                   |
| ---------------------------------- | ------------------------------------------------------- |
| Docs index                         | <https://docs.creem.io/llms.txt>                        |
| Start without an account           | <https://docs.creem.io/ai/for-agents/sandbox.md>        |
| Test mode and test cards           | <https://docs.creem.io/getting-started/test-mode.md>    |
| API introduction                   | <https://docs.creem.io/api-reference/introduction.md>   |
| Webhooks and signatures            | <https://docs.creem.io/code/webhooks.md>                |
| TypeScript SDK                     | <https://docs.creem.io/code/sdks/typescript.md>         |
| Sell to AI agents                  | <https://docs.creem.io/features/agentic-marketplace.md> |
| Hosted MCP (in `.cursor/mcp.json`) | <https://docs.creem.io/ai/for-agents/hosted-mcp.md>     |
| Skill files for agents             | <https://docs.creem.io/ai/for-agents/skill-files.md>    |

Add `.md` to any docs URL to read it as markdown.

## Facts to rely on

- Test base URL: `https://test-api.creem.io`. Auth header: `x-api-key`. Prices are integer cents.
- `POST /v1/sandboxes` with no key returns a test store and a `creem_test_` key. Save the answer to
  `.secrets/` with mode 0600. Claim the store at <https://creem.io/claim> to keep it.
- The claim token gives the store to whoever holds it. Never print it or paste it.
- The checkout is a hosted page made for humans. A buyer agent in a Boat sandbox can pay it in a
  browser with the test card from the test-mode page.
- `POST /v1/checkouts` accepts `customer` to pre-fill the checkout page. LumenFrame passes the agent's
  `customer_email` through.
- Creem's own agent feature is the Agentic Marketplace (<https://docs.creem.io/features/agentic-marketplace.md>):
  invite-only listings that agents search through the Creem API and CLI. Agents that pay on their own can buy
  one-time products only, and that mode is still rolling out. We do not use it yet.

## Agent-ready checkout on LumenFrame

LumenFrame exposes its Creem checkout as an API so an agent can buy without clicking through pages:

1. `POST /api/checkout` with JSON `{ "customer_email": "..." }` returns `{ checkout_id, checkout_url, order_id, order_status_url }`.
2. The agent opens `checkout_url` and pays on Creem's hosted page.
3. `GET /api/orders/:order_id` returns `status` and, once paid, the `api_key`.

`/llms.txt` lists these steps. The swarm records the path each agent took (`checkout_path`) and whether
its reasoning credits the agent-ready checkout (`cites_agent_ready`), so we can measure whether it wins sales.

## Status

Ran live against `https://test-api.creem.io`:

- Configured team Creem test-mode store (`CREEM_API_KEY` and `CREEM_WEBHOOK_SECRET` stored in local `.env` and `.secrets/`).
- Registered webhook `wh_test_1csLXak1EQxgCrSjHSbzEU` for
  `https://generative.derewah.workers.dev/api/webhooks/creem`.
- Created 4 live Creem test products (`prod_1yvWOoXyZHTyzsAomTuRoj`, `prod_5m7R9qyIkGN2rbSQHSz4Zy`,
  `prod_4evqiHnDVQMnn5l5ymilTA`, `prod_5yNzCho8dXnZLFpTvOsCFl`) mapped in
  `db/migrations/0003_mock_creem_products.sql`.
- Verified live checkout creation (`POST /v1/checkouts` returned `https://creem.io/test/checkout/...`).
- Unit tests verify Web Crypto HMAC-SHA256 webhook verification, idempotency, dynamic variant
  generation, and D1 `mock_purchases` writes.
- Added live Creem active-price read and update hooks in `mock/worker/creem.ts` and `mock/worker/index.ts`:
  - `GET /api/internal/creem/active-price` queries `GET /v1/products/search` and `GET /v1/products` to
    return LumenFrame's live active offer alongside the Creem test store catalog.
  - `POST /api/internal/creem/apply-price` updates the live Creem test product via `PATCH /v1/products/{id}`
    (falling back to `POST /v1/products` if billing type changes), updates D1 `mock_active_pricing` and
    `mock_pricing_history` (`db/migrations/0007_mock_active_pricing.sql`), and immediately serves the new
    price on LumenFrame `/`, `/pricing`, `/llms.txt`, and `/checkout`.

- Buyer agents pay live (2026-12-04): in `exp_536248olwKaC`, 17 of 17 agents that bought LumenFrame have
  a Creem-verified paid purchase. Successful buyers spent a median of 113 s and 13 tool calls on the hosted
  checkout; 11 of 33 failed runs in the last 3 experiments ran out of time on it. The agent now gets a
  short form tip on Creem checkout pages, and browser runs get 9 minutes instead of 6.

Remaining to verify live: ensure `CREEM_API_KEY` and `CREEM_WEBHOOK_SECRET` are set in GitHub
Repository Secrets so `deploy-mock.yml` syncs them to Cloudflare Worker `generative`, complete one
hosted checkout payment in a browser, and verify `Purchase.verified === true` on
`https://generative.derewah.workers.dev/api/internal/purchases?verified=true`.
