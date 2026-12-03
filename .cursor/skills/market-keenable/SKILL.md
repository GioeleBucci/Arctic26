---
name: market-keenable
description: Guides work in market/, the time-ordered competitor database built with Keenable (Search, Fetch, SELECT, Monitors, Time Machine), holding prices and qualitative facts as MarketRecord rows. Use when finding competitors, extracting pricing pages, reading past versions of pages, setting up monitors, choosing the database, or exposing market data to the dashboard.
---

# Market history with Keenable

Read `market/AGENTS.md` for the scope. Read `docs/integrations/keenable.md` for the links and the facts.

## Before you write Keenable code

Read the current Keenable docs, not your memory: <https://docs.keenable.ai/llms.txt>, or the
`keenable-docs` MCP server. Time Machine takes `as_of`. It is Early Access and must be turned on.

## Which Keenable tool for which job

| Job                                        | Tool                               |
| ------------------------------------------ | ---------------------------------- |
| Find the competitors of the product        | Search, or SELECT for a table      |
| Read a pricing page into plans             | Fetch with a prompt or a schema    |
| Read a page as it was in a past month      | Time Machine (`as_of`)             |
| Learn when a page or a topic changes       | Monitors, with a webhook           |
| Find launches, campaigns and viral moments | Search with date filters, Monitors |

## Rules

- One fact per `MarketRecord`. `observed_at` is when it was true, not when you stored it.
- Qualitative facts count as much as prices. A new model or a viral launch explains a lost month.
- `source` says how the fact arrived. Fixture and hand-written facts say so.
- This data never goes to the swarm. It explains results on the dashboard after a run.

## Checklist

- [ ] Each competitor has at least one `price` or `plan` record with a `source_url`.
- [ ] The months that the demo story needs have records, with their source stated.
- [ ] Every row parses with the contract schema.
- [ ] `docs/integrations/keenable.md` Status says what ran and what did not.
