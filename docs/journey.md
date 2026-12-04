# From idea to prototype

The Verda challenge asks for a short write-up of how we went from the idea to the prototype, and why we
chose each product. Add to it as you go. One or two sentences per entry.

## Timeline

| Time (2026-12-03) | What happened                                                                                                                                                             |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Day before        | Brainstorm. We dropped a pricing lab, token arbitrage and fine-tuning on demand.                                                                                          |
| Overnight         | A coding agent built a first attempt. We kept the lessons and dropped the code and UI.                                                                                    |
| 10:38             | Team meeting fixed the four verticals and the demo story.                                                                                                                 |
| 11:00             | This repository set up: rules, toolchain, hooks, docs. No product code.                                                                                                   |
| 11:25             | New split into four workstreams: target product, swarm, competitor history, dashboard.                                                                                    |
| 12:15             | Built `swarm/`: Boat REST client, golden Ubuntu/Playwright snapshot builder, Verda multi-model buyer agent, seeded experiment scheduler, and local HTTP API on port 4002. |
| Day 2, later      | The price now comes from the backend: one deterministic estimate from Creem-verified sales per variant, so every screen agrees.                                           |
| Day 2             | Agents report live: each tool call publishes the agent's phase and leaning to a self-hosted PartyServer room; a cheap Verda model judges conviction from the trace.       |

## Why each product

| Product  | Why                                                                                         |
| -------- | ------------------------------------------------------------------------------------------- |
| Creem    | Real checkouts, credits and subscriptions in test mode, so a simulated sale is real.        |
| Keenable | Real competitor prices, their history, and change alerts.                                   |
| Boat     | One clean sandbox per buyer agent, in parallel, with a desktop we can show.                 |
| Verda    | Open-weight models at a low cost per agent, and a fast cheap model as the conviction judge. |
