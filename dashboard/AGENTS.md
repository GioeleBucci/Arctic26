# dashboard/: the demo

Workstream 4. Owner: see `CONTRIBUTING.md`. Read the root `AGENTS.md` and `docs/demo.md` first.

## Goal

The screen we pitch from. It shows what the agents did, what it means for the price, and why: the
findings, the data, the analytics, and the correlation with the competitor history. Vite, React and
TypeScript.

## This folder owns

- The web app and its design.
- Unified single-page demo flow (`src/App.tsx`):
  - **Stage 1 (Opening Hero & Setup):** Company selector (LumenFrame live, with Keenable/custom niche preview), buyer persona selector (`BuyerSetup.tsx` synced with swarm personas), and swarm size trigger.
  - **Stage 2 (Price Map):** Fast, 60fps real-time herding topography and pull-up historical timeline driven by collected prices and market data.
  - **Stage 3 (Live Swarm Telemetry):** Below-the-fold checkout phase funnel, tried-price ledger, and direct Boat/HTTP swarm batch trigger against LumenFrame + Creem test mode.
- The analytics shown on screen: conversion, revenue and margin per variant, intervals, the best variant.
- The correlation view: agent behaviour over time next to market facts on the same time axis.

## Reads from the others

| What                  | Shape                        | From   |
| --------------------- | ---------------------------- | ------ |
| Experiments and runs  | `Experiment`, `AgentRun`     | swarm  |
| Purchases             | `Purchase`                   | mock   |
| Competitors and facts | `Competitor`, `MarketRecord` | market |

Build against `packages/contracts/fixtures/` until the real sources are up. Switch per source, and
show on screen which sources are fixtures.

## Runtime and deploy

- One Cloudflare Worker serves the Vite build and answers `/api/*` (`worker/index.ts`).
- The Worker reads the `arctic26` D1 database through the `DB` binding.
- A push to `main` deploys it to <https://arctic26-dashboard.derewah.workers.dev>. See `docs/deploy.md`.
- Keep `/api/health` working. CI and the stage checklist use it.

## Must not

- Write to another workstream's data. The dashboard reads.
- Show a number that no run produced. Fixture data carries a visible label.
- Import from `mock/`, `swarm/` or `market/`. Share only through `@arctic/contracts`.

## Done when

1. Every screen of the demo story in `docs/demo.md` renders from fixtures.
2. Each screen switches to the live source without code changes in other folders.
3. A full rehearsal of the pitch runs on live data.

Skill: `.cursor/skills/dashboard-demo/SKILL.md`.
