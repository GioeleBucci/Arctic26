<p align="center">
  <img src="docs/assets/calibre-logo.png" alt="CALIBRE" height="44" />
</p>

<h1 align="center">CALIBRE</h1>

<p align="center">
  <strong>Find your clearing price before AI agents arrive.</strong><br />
  Sim2Real pricing experiments for autonomous buyer agents — built with Creem, Keenable, Boat, and Verda.
</p>

<p align="center">
  <a href="https://arctic26-dashboard.derewah.workers.dev/"><strong>Live Demo →</strong></a>
  &nbsp;·&nbsp;
  <a href="https://generative.derewah.workers.dev/"><strong>Target Product (LumenFrame)</strong></a>
  &nbsp;·&nbsp;
  <a href="docs/pitch/slides.html"><strong>Pitch Slides</strong></a>
  &nbsp;·&nbsp;
  <a href="docs/product.md"><strong>Product Spec</strong></a>
</p>

<p align="center">
  <a href="https://arctic26-dashboard.derewah.workers.dev/">
    <img src="docs/assets/calibre-hero.png" alt="CALIBRE hero landing screen" width="100%" />
  </a>
</p>

---

## The Idea

Your next customers are AI agents. They search the web, compare pricing pages, check their budget cap, and complete checkout in seconds. You get one guess at a price — and you never learn which price or billing model would have won the agents that walked away.

**CALIBRE** sends a blind swarm of autonomous buyer agents at your product before real customers arrive:

- **Zero-gap Sim2Real:** Our test buyers are the same kind of LLM agents as your real customers, paying through the same **Creem** checkout. Every confirmed order on screen comes from a verified Creem webhook.
- **Blind, unbiased A/B tests:** Each experiment tests fixed-price variants (credits, usage, one-time, or monthly subscription). Agents receive a mission, a persona, a spending cap, and plain web search — never the target product's name and never a hint that they are in a test.
- **Competitor memory out of the loop:** **Keenable** tracks real rival pricing pages, launches, and price cuts over time so you can see _why_ agent market share shifted without leaking competitor history into buyer prompts.

Built at **Arctic 26** for the **Keenable × Creem** track, powered by **Boat** sandboxes and **Verda** open-weight inference.

---

## Product Tour

### 1. Live Price Topography & Herding Map

Watch your offer explore price-per-image and pack-size space while autonomous buyer agents herd toward the best value across live competitors (`Black Forest Labs`, `fal.ai`, `Ideogram`, `NovaPulse AI`, `Recraft`, `Replicate`). Switch billing models (`Credits`, `Usage`, `One-Time`, `Monthly`), pan and zoom the map, hover overlapping rivals to inspect them, or drag **LumenFrame** directly to test counterfactual prices.

<img src="docs/assets/calibre-map.png" alt="CALIBRE live herding topography map" width="100%" />

### 2. Historical Timeline & Competitor Price Shocks

Pull up the **History** drawer to scrub across months of competitor pricing moves captured by Keenable, visualize dashed rival movement trails, and trigger live competitor price-cut events to watch the swarm re-optimize in response.

<img src="docs/assets/calibre-history.png" alt="CALIBRE historical timeline and competitor price trails" width="100%" />

### 3. Live Swarm Telemetry & Real Creem Checkouts

Scroll to `#telemetry` to inspect the 6-stage agent checkout funnel (`Searching → Comparing → Considering → Buying → Confirmed → Re-buying`), the tried-price ledger, verified D1 Creem orders, and streaming decision traces from real Verda-powered buyer runs.

<img src="docs/assets/calibre-telemetry.png" alt="CALIBRE live swarm telemetry and checkout funnel" width="100%" />

---

## Architecture

Four Cloudflare Workers share a single D1 database (`arctic26`) and communicate over Cloudflare Service Bindings (avoiding public Worker-to-Worker hops and keeping `arctic26-swarm` private):

```mermaid
flowchart LR
  User["Founder / Browser"] --> Dash["arctic26-dashboard<br/>Vite + React + Worker"]
  Dash -- "SWARM_SERVICE<br/>/api/simulation/*" --> Swarm["arctic26-swarm<br/>Internal Worker"]
  Dash -- "MOCK_SERVICE" --> Mock["generative (LumenFrame)<br/>Target Product"]
  Dash --> D1[("Cloudflare D1<br/>arctic26")]
  Swarm -- "SELF_SERVICE fan-out" --> Swarm
  Swarm -- "OpenAI-compat API" --> Verda["Verda Inference<br/>DeepSeek / GLM / Kimi"]
  Swarm -- "Ubuntu VMs (optional)" --> Boat["Boat Sandboxes<br/>Playwright Chromium"]
  Swarm -- "MOCK_SERVICE" --> Mock
  Swarm --> D1
  Mock -- "Test-mode checkouts &<br/>signed webhooks" --> Creem["Creem API"]
  Mock --> D1
  Market["arctic26-market<br/>Competitor History"] -- "Search, Fetch, Monitors" --> Keenable["Keenable API"]
  Market --> D1
```

---

## Sponsor Stack

| Sponsor      | Role in CALIBRE                                 | Live Integration                                                                                                                                |
| ------------ | ----------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| **Creem**    | Merchant of record for every pricing variant    | Real `test-api.creem.io` products (`credits`, `one_time`, `subscription`, `usage`), hosted checkouts, and HMAC-verified webhooks stored in D1.  |
| **Keenable** | Competitor history & live price-change monitors | Searches and parses rival pricing pages, stores dated `MarketRecord` history in D1, and delivers Standard Webhooks monitor alerts to `market/`. |
| **Boat**     | Isolated per-agent Ubuntu sandboxes             | Forks clean `small` Ubuntu 24.04 VMs from a golden Playwright snapshot (`shadow-market-buyer-v1`) for browser-based checkout runs.              |
| **Verda**    | Low-cost open-weight model inference            | Runs multi-model buyer swarms (`deepseek-4-1-flash-1017`, `glm-5-4`, `kimi-k3-1-pro`) with per-agent token and integer-cent cost tracking.      |

---

## Live Deployments

| Surface                         | Workstream   | Worker               | URL                                                              |
| ------------------------------- | ------------ | -------------------- | ---------------------------------------------------------------- |
| **CALIBRE Dashboard**           | `dashboard/` | `arctic26-dashboard` | <https://arctic26-dashboard.derewah.workers.dev>                 |
| **Target Product (LumenFrame)** | `mock/`      | `generative`         | <https://generative.derewah.workers.dev>                         |
| **Competitor History API**      | `market/`    | `arctic26-market`    | <https://arctic26-market.derewah.workers.dev>                    |
| **Buyer Swarm Runner**          | `swarm/`     | `arctic26-swarm`     | Internal Service Binding (`SWARM_SERVICE` → `/api/simulation/*`) |

---

## Quick Start

### Prerequisites

Toolchain versions (Node, pnpm, Python, uv) are managed by [`mise`](https://mise.jdx.dev/).

```bash
mise trust && mise install
mise run setup
mise run check
```

Add your API keys to `.env` (never committed):

- `VERDA_API_KEY` & `VERDA_BASE_URL=https://inference.verda.com/v1` — required to run live buyer agents.
- `BOAT_API_KEY` & `BOAT_SNAPSHOT=shadow-market-buyer-v1` — optional, for isolated Boat VM browser runs.
- `CREEM_API_KEY` (`creem_test_...`) & `CREEM_WEBHOOK_SECRET` — for live Creem test checkouts and webhook verification.
- `KEENABLE_API_KEY` — for Keenable monitors and competitor sync.

### Local Development

```bash
# Start local dashboard + mock target product
mise run dev

# Start the local buyer swarm HTTP server on port 4002 (optional local fallback)
node swarm/src/server/server.ts
```

### Running Buyer Swarms from the CLI

```bash
# Pure-HTTP mode (fast default, no VM boot)
node --env-file=.env swarm/src/cli/run-experiment.ts \
  --agents 5 \
  --models kimi-k3-1-pro,deepseek-4-1-flash-1017 \
  --seed 42

# Isolated Boat VM mode (Playwright Chromium + real Creem test checkout)
node --env-file=.env swarm/src/cli/run-experiment.ts --boat --agents 5 --seed 42

# Build or refresh the golden Boat VM snapshot
node --env-file=.env swarm/src/boat/snapshot.ts --name shadow-market-buyer-v1
```

---

## Repository Map

| Path                                         | Ownership                                                                                                                               |
| -------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| [`dashboard/`](dashboard/)                   | CALIBRE web app, dithered herding topography map, timeline drawer, and Cloudflare Worker proxy (`SWARM_SERVICE` / `MOCK_SERVICE`).      |
| [`swarm/`](swarm/)                           | Seeded A/B experiment scheduler, multi-model Verda buyer agent loop, Boat VM sandbox runner, and internal Cloudflare Worker.            |
| [`mock/`](mock/)                             | LumenFrame generative image target product, per-variant A/B session binding, and verified Creem checkout & webhook handler.             |
| [`market/`](market/)                         | Keenable-powered competitor pricing database, historical snapshots, and live monitor webhook ingestion.                                 |
| [`packages/contracts/`](packages/contracts/) | Shared Zod schemas (`Experiment`, `Variant`, `AgentRun`, `Purchase`, `Competitor`, `MarketRecord`) and offline fixtures.                |
| [`db/`](db/)                                 | Shared Cloudflare D1 SQL migrations (`db/migrations/`).                                                                                 |
| [`docs/`](docs/)                             | Pitch deck ([`docs/pitch/slides.html`](docs/pitch/slides.html)), product spec, demo script, deploy guide, and sponsor integration docs. |

---

## Further Reading

- [`AGENTS.md`](AGENTS.md) — Engineering rules, workstream boundaries, and toolchain invariants.
- [`docs/product.md`](docs/product.md) — Problem statement, Sim2Real thesis, and judge Q&A.
- [`docs/demo.md`](docs/demo.md) — Stage pitch script and fallback checklist.
- [`docs/deploy.md`](docs/deploy.md) — Cloudflare Workers, D1 migrations, and Service Bindings.
- [`docs/integrations/`](docs/integrations/) — Live verification notes for Creem, Keenable, Boat, and Verda.
- [`docs/journey.md`](docs/journey.md) — Build timeline from idea to prototype.
