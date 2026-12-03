---
name: dashboard-demo
description: Guides work in dashboard/, the Vite and React app used for the pitch, which shows experiment findings, analytics per variant and the correlation of agent behaviour with competitor history. Use when building screens, charts, the time slider, the live swarm view, analytics, or when preparing or rehearsing the demo.
---

# Dashboard and demo

Read `dashboard/AGENTS.md` for the scope and `docs/demo.md` for the story and the script.

## The story the screens must tell

1. 70% of buyer agents choose our product.
2. A competitor launches, and we fall to 40%.
3. The time slider shows why: the competitor's launch and price in that month.
4. We change the pricing model in a new experiment.
5. We recover to 70-80%, and the new price is live on Creem.

## Rules

- Keep `/` and `/simulation` cleanly separated (`.cursor/rules/dashboard-surfaces.mdc`):
  - Wire real Boat swarm launch, mock target sessions and Creem webhook tracking in `/simulation`.
  - Keep `/` fast, real-time and fed from collected prices/saved runs. Do not force mandatory live
    Boat coupling into `/` if it slows or breaks the interactive map.
- Read data only through `@arctic/contracts` types. Start from `packages/contracts/fixtures/`.
- Each screen says which of its sources are fixtures and which are live.
- Every number has its unit, and every rate has its interval and its sample size.
- Calm design: large numbers, few colours, one idea per screen. Motion only where agents act.
- The question on screen is "what is my product worth to agents?", not "how do I sell more?".

## Checklist before a rehearsal

- [ ] The five beats of the story each have a screen.
- [ ] Every screen renders from fixtures with the network off.
- [ ] Live sources switch on without code changes in other folders.
- [ ] The live run of about 10 agents and the saved full run are both on screen and labelled.
