# Keenable

Keenable feeds the competitor history in `market/`. It finds competitors, reads their pricing pages,
reads the pages as they were in past months, and reports when a page changes. This data stays out of
the pricing loop. Buyer agents never get the history, Time Machine or monitors. They only have
plain web search, and the swarm owner picks its backend.

## Links

| What                               | Where                                                    |
| ---------------------------------- | -------------------------------------------------------- |
| Docs index                         | <https://docs.keenable.ai/llms.txt>                      |
| TypeScript SDK (`keenable` on npm) | <https://docs.keenable.ai/sdks/typescript.md>            |
| Keyless access                     | <https://docs.keenable.ai/guides/keyless-access.md>      |
| Fetch with a prompt                | <https://docs.keenable.ai/guides/fetch-with-prompt.md>   |
| Live fetch (`max_age_hours: 0`)    | <https://docs.keenable.ai/guides/live-fetch.md>          |
| Monitors                           | <https://docs.keenable.ai/products/monitors.md>          |
| Monitor webhooks                   | <https://docs.keenable.ai/guides/monitor-webhooks.md>    |
| Time Machine (Early Access)        | <https://docs.keenable.ai/api-reference/time-machine.md> |
| Historical research guide          | <https://docs.keenable.ai/guides/historical-research.md> |
| SELECT (SQL over search)           | <https://docs.keenable.ai/select.md>                     |
| Tool definitions for LLMs          | <https://docs.keenable.ai/tool-calling.md>               |
| MCP server (in `.cursor/mcp.json`) | <https://docs.keenable.ai/mcp-server.md>                 |

## Facts to rely on

- Search and fetch work with no key on the `/public` paths and on `https://api.keenable.ai/mcp-public`
  when accompanied by `X-Keenable-Title`. The keyless limit is 1,000 calls per hour per IP.
- Monitors need `KEENABLE_API_KEY`. A page monitor records a baseline on its first run, then sends
  `monitor.page.changed` on meaningful changes. `POST /v1/monitors` returns `webhook.secret` (`whsec_...`)
  once on creation; `market/` persists it automatically in D1 `market_monitors` (with optional override
  from `KEENABLE_WEBHOOK_SECRET`).
- Time Machine (`POST /v1/time-machine/{search,fetch,versions}`) takes RFC 3339 `as_of` with a
  timezone offset. It is Early Access and returns `403` (`time_machine_not_enabled`) until enabled
  for our organisation.
- Verify monitor webhooks on the raw body with Standard Webhooks (`webhook-id`, `webhook-timestamp`,
  `webhook-signature` `v1,<base64_hmac_sha256>`) within a 5-minute replay window, deduplicating by
  `event.id`.

## Status

- **Ran live from this repo:** Keyless `POST /v1/search/public` and `POST /v1/fetch/public` ran live
  against `https://api.keenable.ai`, returning ranked FLUX/competitor results and live pricing markdown
  for `fal.ai`.
- **Implemented and unit-tested in `market/`:** Keyed Search, typed Fetch (`content.schema`), Time
  Machine (`as_of` with `403` graceful fallback to `source: "fixture"`), SELECT over MCP, Page
  Monitors (`create`, `trigger`, `runs`), Standard Webhooks HMAC-SHA256 verification, and the
  controlled `/demo-competitor/pricing` page for the dashboard trigger button.
- **Pending live cloud run:** Push to `main` with `KEENABLE_API_KEY` set in GitHub Secrets so
  `deploy-market.yml` deploys `arctic26-market`, registers the baseline monitor, and runs `/api/sync`.
  If Time Machine is not yet enabled on the org, past months remain clearly labeled `source: "fixture"`.
