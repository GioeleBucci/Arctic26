# dashboard/: the demo

Workstream 4. Owner: see `CONTRIBUTING.md`. Read the root `AGENTS.md` and `docs/demo.md` first.

## Goal

The screen we pitch from. It shows what the agents did, what it means for the price, and why: the
findings, the data, the analytics, and the correlation with the competitor history. Vite, React and
TypeScript.

## This folder owns

- The web app and its design. One screen at `/`, moving through phases: landing, setup, loading,
  running (see `.cursor/rules/dashboard-surfaces.mdc`). The 60fps herding map never blocks on live
  sandbox latency. The real Boat swarm starts from the same screen through the `/api/simulation/*`
  proxy to the swarm Worker.
- Product words: the product name, unit, currency, map axes, start offer and competitor logos come from
  the active product profile through `src/data/product.ts`. Never hardcode them in a component.
- "Run on your product": the split button on the landing page (`src/components/RunOnYourProduct.tsx`,
  `src/data/agents.ts`) opens the visitor's coding agent with a prompt that points at the
  `run-on-your-product` skill.
- Replays: a run saves its own replay to D1 (`dashboard_run_replays`) when it is confirmed or stopped
  (`worker/replays.ts`, one per experiment). The picker in the top right lists Live and past runs by
  date. A replay plays in the browser only (`src/data/replayPlayer.ts`) and never writes to the run.
- Calibration: when a live run is confirmed, the Worker pushes the winning variant live on Creem (test
  mode) and the storefront, then posts it to the profile's `offer.price_hook_url` when one is set
  (`runHooks` and `notifyPriceHook` in `worker/index.ts`). With "recalibrate hourly" on, the cron in
  `wrangler.jsonc` starts a new run every hour, so the price stays calibrated without anyone watching.
- Stop run: while a live swarm runs, "Stop run" calls `POST /api/run/finish`. The run is confirmed
  with the results so far, exactly like a natural finish (replay saved, price calibrated), and the
  calibration popup opens. A confirmed run's price is frozen. Every page load starts on the hero.
- The run estimate: `GET /api/run` returns the backend's price, progress, credits and tokens for a live run
  (`worker/estimate.ts`, `src/data/runEstimate.ts`). The client never computes the live price itself.
- The live view: in Market DB mode the herd and pipeline follow the live room
  (`src/data/liveRoom.ts`, `src/data/liveAggregate.ts`, `docs/live-protocol.md`). Loading shows spinners,
  never placeholder numbers. `VITE_REALTIME_URL` overrides the room server (local: port 1999).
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
- The Worker reads the `arctic26` D1 database through the `DB` binding and persists the single active/inactive run state in `dashboard_run` (`/api/run`, `/api/run/start`, `/api/run/stop`, `/api/run/purchases`).
- The Worker hosts the post-run DeepSeek-on-Verda pricing decision agent (`/api/pricing-agent/active-price`, `/api/pricing-agent/decide`, `/api/pricing-agent/apply`), calling `MOCK_SERVICE` Creem hooks without writing directly to `mock_*` tables. `.github/workflows/deploy-dashboard.yml` syncs `VERDA_API_KEY` from GitHub Secrets.
- Starting a run returns `409 run_already_active` if the persistent run is already active, so visitors never launch duplicate swarms.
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
