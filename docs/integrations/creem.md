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

## Status

Ran live against `https://test-api.creem.io`:

- Created keyless test store `sto_7c6qlSBA5rIhCapfzeHUsI` (saved in `.secrets/creem-sandbox.json`).
- Registered webhook `wh_test_5iiEOX2NLpY4yi96pvbNkX` for
  `https://generative.derewah.workers.dev/api/webhooks/creem` (secret saved in `.secrets/` and `.env`).
- Created 4 live Creem test products (`prod_2ejwy6AlXZzhHQ7gGgncim`, `prod_45v9PsQ306DxZq6q1PTvJ0`,
  `prod_2ednavzmyTnKHaV1dqVJiU`, `prod_1lu7VzyDn3ILP3RRwX15Ty`) mapped in
  `db/migrations/0002_mock_competitive_pricing.sql`.
- Verified live checkout creation (`POST /v1/checkouts` returned a valid `https://creem.io/test/checkout/...` URL).
- Unit tests verify Web Crypto HMAC-SHA256 webhook verification, idempotency, and D1 `mock_purchases` writes.

Not yet run live: setting `CREEM_API_KEY` and `CREEM_WEBHOOK_SECRET` as Cloudflare Worker secrets on
`generative`, completing one hosted checkout payment in a browser, and confirming the live webhook
delivery on `https://generative.derewah.workers.dev/api/webhooks/creem`.
