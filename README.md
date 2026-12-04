<p align="center">
  <img src="docs/assets/calibre-logo.png" alt="CALIBRE" height="44" />
</p>

<h1 align="center">CALIBRE</h1>

<p align="center">
  <strong>Find your price before AI agents arrive.</strong><br />
  A swarm of autonomous buyer agents shops for your product on the open web, compares it with your
  competitors, and pays through a real Creem checkout. You learn which price and pricing model agents choose.
</p>

<p align="center">
  <a href="https://arctic26-dashboard.derewah.workers.dev/"><strong>Live demo</strong></a>
  &nbsp;·&nbsp;
  <a href="#run-it-on-your-product"><strong>Run it on your product</strong></a>
  &nbsp;·&nbsp;
  <a href="https://generative.derewah.workers.dev/"><strong>Demo storefront</strong></a>
  &nbsp;·&nbsp;
  <a href="pitch/ground/slides.html"><strong>Pitch slides</strong></a>
</p>

<p align="center">
  <a href="https://arctic26-dashboard.derewah.workers.dev/">
    <img src="docs/assets/calibre-hero.png" alt="CALIBRE landing page with a confirmed run: €0.038 per image, 25 Boat agents, 8 Creem webhooks" width="100%" />
  </a>
</p>

---

## Why

Your next customers are AI agents. They search, compare pricing pages, check their budget and pay in
seconds. You get one guess at a price, and you never learn which price would have won the agents that
left.

An agent buyer is a buyer you can copy. CALIBRE sends a swarm of them at your product before the real
ones arrive. They are the same kind of agent as your future customers, and they pay through the same
Creem checkout, so what you learn in the swarm holds in production. We call it **Sim2Real with zero gap**.

Built at **Arctic 26** for the **Keenable × Creem** track, with **Boat** sandboxes and **Verda** models.

## Run it on your product

Click **Run on your product** on the [dashboard](https://arctic26-dashboard.derewah.workers.dev/), pick your
coding agent (Cursor, Codex, Claude Code, Claude, Copilot, VS Code, Warp), and press Enter. Or point any
agent at this repository and say "run Calibre on my product".

<img src="docs/assets/calibre-run-on-your-product.png" alt="The Run on your product button with its menu of coding agents" width="100%" />

The agent follows [`run-on-your-product`](.cursor/skills/run-on-your-product/SKILL.md), a skill in this
repo (Claude Code finds it in `.claude/skills/` too):

1. **Interview.** It asks what your product is, what one unit of it is, who buys it and your current
   plans. It can also find your plans on your website.
2. **Keys.** It asks for Verda, Boat, Keenable and Creem test-mode keys, and a Cloudflare login. It can
   create a Creem test store for you with one API call. Keys stay in `.env` and Wrangler secrets.
3. **Competitors.** It researches your competitors and their prices with Keenable.
4. **Profile.** It writes `profiles/<your-product>/`: buyer prompts, personas, missions, the prices to
   test, storefront copy and the dashboard's axes. Nothing else in the code changes.
5. **Deploy.** It deploys only what the agents must reach (storefront, live rooms, swarm) to your
   Cloudflare account and registers the Creem webhook.
6. **Run.** It starts the dashboard on your machine and runs one agent end to end, then 25 or 50.

When a run is confirmed, the winning price goes live on Creem and on the storefront, and to your own
endpoint if you set `offer.price_hook_url`.

## How the swarm works

```mermaid
flowchart LR
  P[Product profile] --> S[Swarm]
  S -- "one VM per agent" --> B[Boat sandboxes]
  B -- "LLM" --> V[Verda models]
  B -- "web search" --> K[Keenable]
  B -- "shops and pays" --> M[Storefront + Creem test checkout]
  M -- "signed webhook" --> D[(D1)]
  B -- "live state" --> R[Live rooms]
  R --> UI[Dashboard]
  D --> UI
  KH[Keenable competitor history] --> UI
```

1. **An experiment** has a few fixed-price variants: credits, one-time, monthly or usage. Each agent lands
   on one at random from a seed. Prices are never tailored to an agent.
2. **Each agent** runs in its own Boat Ubuntu sandbox with Chromium, on one of several Verda models. It gets
   a persona, a budget, a mission and a paraphrase of the master prompt. Nobody tells it about the product
   or that it is in a test.
3. **It searches the open web** through Keenable. When its own query matches the product's category, the
   storefront appears among the organic results, nothing more.
4. **It compares and buys.** It reads pricing pages and pays on Creem's hosted checkout, or through the
   storefront's agent-ready checkout API. Every purchase on screen is a Creem webhook with a valid signature.
5. **You watch it live.** Each agent posts its phase, leaning and conviction to a PartyServer room. A cheap
   judge model rates its leaning from its trace. The dashboard draws the herd as it moves.
6. **The price calibrates.** The best variant goes live on Creem and the storefront. A pricing agent
   explains the result with Keenable's competitor history, which never reaches the buyers.

## The dashboard

The herd on the price map: price per unit against pack size, with every competitor and the break-even
curve for your costs.

<img src="docs/assets/calibre-map.png" alt="The live price map with the herd converged on the calibrated offer" width="100%" />

When the run is confirmed, the calibrated price and the rivals that won the other agents, with the
reasons from Keenable's history.

<img src="docs/assets/calibre-calibrated.png" alt="The calibration popup: €0.038 per image, 53% of agents" width="100%" />

Inside the swarm: progress, Creem-verified orders, units bought and tokens used.

<img src="docs/assets/calibre-telemetry.png" alt="The checkout pipeline and the swarm counters: 25 of 25 runs, 8 Creem orders" width="100%" />

What the agents shop at: the storefront, here for the demo product LumenFrame, with the calibrated price live.

<img src="docs/assets/calibre-storefront.png" alt="The LumenFrame storefront pricing page" width="100%" />

## Sponsor stack

| Sponsor      | Role                                   | In the code                                                                                                     |
| ------------ | -------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| **Creem**    | Merchant of record for every variant   | Test products per variant, hosted and API checkouts, HMAC-verified webhooks in D1, live price updates (`mock/`) |
| **Keenable** | Agent web search and competitor memory | The buyers' `web_search`, plus competitor pricing, history and monitors (`swarm/`, `market/`)                   |
| **Boat**     | One sandbox per buyer agent            | Forked from a golden Playwright snapshot, deleted after each run (`swarm/src/boat/`)                            |
| **Verda**    | Open-weight models                     | Buyer agents across several models, the judge and the pricing agent, with token and cost tracking               |

## Repository

The product under test is data, not code: `profiles/<slug>/product.json` and `market.json`, selected in
`profiles/active.ts`. The demo product is [`profiles/lumenframe`](profiles/lumenframe/), and
[`profiles/example-transcription`](profiles/example-transcription/) shows a speech-to-text API priced
per audio minute.

| Path                                         | What it holds                                                                      |
| -------------------------------------------- | ---------------------------------------------------------------------------------- |
| [`profiles/`](profiles/)                     | Product profiles: everything specific to the product under test                    |
| [`swarm/`](swarm/)                           | Experiments, the buyer agent loop, the Boat runner and the swarm Worker            |
| [`mock/`](mock/)                             | The storefront agents shop at, its Creem checkout and webhook                      |
| [`realtime/`](realtime/)                     | Live rooms (PartyServer) that carry each agent's state to the dashboard            |
| [`market/`](market/)                         | The competitor history database, built with Keenable                               |
| [`dashboard/`](dashboard/)                   | The dashboard: price map, live view, replays, pricing agent, "Run on your product" |
| [`packages/contracts/`](packages/contracts/) | Shared zod schemas, including `ProductProfile` and `MarketProfile`, and fixtures   |
| [`db/`](db/)                                 | Shared D1 migrations                                                               |
| [`docs/`](docs/)                             | Product, demo, contracts, deploy, decisions and sponsor integration notes          |

## Develop

Toolchain versions come from [`mise`](https://mise.jdx.dev/).

```bash
mise trust && mise install
mise run setup          # dependencies, git hooks, .env from .env.example
mise run check          # supply-chain scan, boundaries, typecheck, lint, tests
mise run local          # live rooms, swarm (one local agent) and dashboard on this machine
```

`mise run local` needs only `VERDA_API_KEY`. Its single local agent reads pages and can call the
checkout API, but it cannot pay a card form; Boat agents can. Run Boat agents from the dashboard or the
CLI:

```bash
node --env-file=.env swarm/src/cli/run-experiment.ts --boat --agents 5 --seed 42
```

## Further reading

- [`AGENTS.md`](AGENTS.md): rules for humans and coding agents, the workstreams and the product profile.
- [`docs/product.md`](docs/product.md): the problem, the Sim2Real claim and the judges' questions.
- [`docs/contracts.md`](docs/contracts.md): who writes and reads each shared shape.
- [`docs/deploy.md`](docs/deploy.md): Workers, D1, service bindings, and deploying a fork.
- [`docs/decisions/`](docs/decisions/): why the stack, storage, live rooms and product profile look as they do.
- [`docs/integrations/`](docs/integrations/): what ran live against Creem, Keenable, Boat and Verda.
