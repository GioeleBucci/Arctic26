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

`mock/worker/` implements the Creem test-mode client (`mock/worker/creem.ts`), checkout creation
(`POST /checkout`, `POST /api/checkout`), and Web Crypto HMAC-SHA256 idempotent webhook handling
(`POST /api/webhooks/creem`) backed by D1 (`mock_purchases`, `mock_webhook_events`). Unit tests pass
locally.

Not yet run against live `https://test-api.creem.io` from this repo: setting Worker secrets
(`CREEM_API_KEY`, `CREEM_WEBHOOK_SECRET`), creating live test products, paying a hosted checkout in
a browser, and receiving a live Creem webhook on <https://generative.derewah.workers.dev/api/webhooks/creem>.
