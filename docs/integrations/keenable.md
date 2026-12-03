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

- Search and fetch work with no key on the `/public` paths and on `https://api.keenable.ai/mcp-public`.
  The keyless limit is 1,000 calls per hour per IP.
- Monitors need a key. A page monitor records a baseline on its first run, then reports changes.
- Time Machine takes `as_of` (the Notion brief says `query_time`, which is out of date). It is Early
  Access and must be turned on for our organisation.
- Verify monitor webhooks with the Standard Webhooks signature.

## Status

Nothing has run from this repo yet. **Action:** email Keenable to turn on Time Machine. Without it,
the competitor history for past months must come from a fixture, and the UI must say so.
