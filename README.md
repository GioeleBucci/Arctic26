<p align="center">
  <img src="docs/assets/calibre-icon.png" alt="" width="96" height="96" />
</p>

<h1 align="center">CALIBRE</h1>

<p align="center">
  <strong>Find the price that AI agents pay for your product.</strong>
</p>

<p align="center">
  A swarm of buyer agents shops for your product on the open web.<br />
  They compare it with your competitors and pay through a real Creem checkout.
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
    <img src="docs/assets/calibre-hero.png" alt="The CALIBRE landing page with a confirmed run: €0.038 per image, chosen by 53% of 25 agents" width="100%" />
  </a>
</p>

## What CALIBRE does

Your next customers are AI agents. An agent reads pricing pages, checks its budget and pays in seconds.
You get one guess at your price, and you never learn which price would have won the agents that left.

CALIBRE gives you more than one guess. It sends a swarm of buyer agents at your product before the real
agents arrive. Each buyer agent gets a job, a budget and web search, and nobody tells it about your
product. It finds the options, compares them, and buys one or leaves. Many agents over a few fixed
prices show which price and which pricing model agents choose.

The buyer agents are the same kind of agent as your future customers, and they pay through the same
Creem checkout. What you learn in the swarm thus holds in production. We call this **Sim2Real with zero
gap**.

The live demo shows one run of 25 buyer agents on Boat. Eight agents paid through Creem, and each payment
arrived as a signed webhook. The calibrated price, €0.038 per image, is now live on the demo storefront.

CALIBRE started at **Arctic 26**, in the **Keenable × Creem** track, with **Boat** sandboxes and **Verda**
models.

## Run it on your product

A coding agent sets CALIBRE up for your product. Start it in one of two ways:

- On the [dashboard](https://arctic26-dashboard.derewah.workers.dev/), click **Run on your product**.
  Pick Cursor, Codex, Claude Code, Claude, Copilot, VS Code or Warp. Read the prompt, then press Enter.
- Open this repository in your coding agent and say "Run CALIBRE on my product".

<img src="docs/assets/calibre-run-on-your-product.png" alt="The Run on your product button, open on its list of coding agents" width="100%" />

The agent follows the skill [`run-on-your-product`](.cursor/skills/run-on-your-product/SKILL.md). Claude
Code also finds the skill in `.claude/skills/`. The skill has six steps:

1. **Interview.** The agent asks what your product is, what one unit of it is, who buys it, and what
   your plans cost. It can also read your plans from your website.
2. **Keys.** The agent asks for a Verda, a Boat, a Keenable and a Creem test-mode key, and for a
   Cloudflare login. It can create a Creem test store for you with one API call.
3. **Competitors.** The agent finds your competitors and their prices with Keenable.
4. **Profile.** The agent writes your product profile in `profiles/<your-product>/`. No code changes.
5. **Deploy.** The agent deploys three Workers to your Cloudflare account: the storefront, the live
   rooms and the swarm. Buyer agents and Creem must reach these three from the internet.
6. **Run.** The agent starts the dashboard on your machine. It runs one buyer agent first, then 25 or 50.

Your keys stay in `.env` and in Wrangler secrets. When a run ends, the winning price goes live on Creem
and on your storefront. If you give the agent a price hook URL, your own system receives the price too.

## How a run works

```mermaid
flowchart LR
  P[Product profile] --> S[Swarm]
  S -- "one VM per agent" --> B[Boat sandboxes]
  B -- "LLM" --> V[Verda models]
  B -- "web search" --> K[Keenable]
  B -- "shops and pays" --> M[Storefront and Creem checkout]
  M -- "signed webhook" --> D[(D1 database)]
  B -- "live state" --> R[Live rooms]
  R --> UI[Dashboard]
  D --> UI
  KH[Keenable competitor history] --> UI
```

1. **The swarm plans an experiment.** An experiment tests a few fixed prices, one per pricing model:
   credits, one-time, monthly or usage. A seed assigns each buyer agent to one price at random.
2. **Each buyer agent starts in its own Boat sandbox.** The sandbox runs Ubuntu and Chromium. The agent
   runs on one of several Verda models, with a persona, a budget and a mission.
3. **The agent searches the open web through Keenable.** When its query matches your category, your
   storefront appears among the normal results. Nothing in the prompt names your product.
4. **The agent compares and buys.** It reads pricing pages and pays on Creem's checkout page, or through
   the storefront's checkout API. The dashboard counts a purchase only after Creem's signed webhook.
5. **The dashboard shows the swarm live.** Each agent posts its phase, its favourite vendor and its
   conviction to a live room. A small judge model reads the agent's notes and rates its conviction.
6. **The price calibrates.** The best price goes live on Creem and on the storefront. A pricing agent
   explains the result with Keenable's competitor history. The buyer agents never see this history.

## What you see

The price map shows price per unit against pack size. Each blob is a group of agents, and each logo is a
competitor. The red area is below your break-even cost.

<img src="docs/assets/calibre-map.png" alt="The price map after a run, with the agents gathered at the calibrated offer" width="100%" />

When the run ends, the dashboard shows the calibrated price. Around it are the competitors that won the
other agents, each with its share. Click a competitor to read why agents chose it.

<img src="docs/assets/calibre-calibrated.png" alt="The calibration popup: €0.038 per image, chosen by 53% of agents" width="100%" />

Below the map, the checkout pipeline and the counters show progress, verified Creem orders, units bought
and tokens used.

<img src="docs/assets/calibre-telemetry.png" alt="The checkout pipeline and the counters: 25 of 25 runs, 8 Creem orders" width="100%" />

The storefront is the site that the buyer agents shop at. Here it sells the demo product, LumenFrame, at
the calibrated price.

<img src="docs/assets/calibre-storefront.png" alt="The LumenFrame storefront pricing page with the calibrated price of €0.038 per image" width="100%" />

## Built with

| Sponsor      | What it does in CALIBRE                                                                       |
| ------------ | --------------------------------------------------------------------------------------------- |
| **Creem**    | Sells every tested price as a test product, takes the payment, and sends a signed webhook     |
| **Keenable** | Gives the buyer agents web search, and keeps the history of competitor prices and launches   |
| **Boat**     | Starts one Ubuntu sandbox per buyer agent from a saved image, and deletes it after the run    |
| **Verda**    | Runs the open-weight models of the buyer agents, the judge and the pricing agent              |

## Repository

Your product is data, not code. The product profile holds everything specific to the product:
`profiles/<slug>/product.json` and `profiles/<slug>/market.json`. The file `profiles/active.ts` selects
the profile. The demo uses [`profiles/lumenframe`](profiles/lumenframe/). The profile
[`profiles/example-transcription`](profiles/example-transcription/) shows a speech-to-text API priced per
audio minute.

| Path                                         | What it holds                                                                     |
| -------------------------------------------- | --------------------------------------------------------------------------------- |
| [`profiles/`](profiles/)                     | Product profiles                                                                  |
| [`swarm/`](swarm/)                           | Experiments, the buyer agent, the Boat runner and the swarm Worker                |
| [`mock/`](mock/)                             | The storefront, its Creem checkout and its webhook                                |
| [`realtime/`](realtime/)                     | The live rooms that carry each agent's state to the dashboard                     |
| [`market/`](market/)                         | The competitor history, built with Keenable                                       |
| [`dashboard/`](dashboard/)                   | The dashboard: price map, live view, replays, pricing agent, Run on your product  |
| [`packages/contracts/`](packages/contracts/) | The shared zod schemas, the product profile schema included, and fixtures         |
| [`db/`](db/)                                 | The shared D1 migrations                                                          |
| [`docs/`](docs/)                             | Product, demo, contracts, deploy, decisions and sponsor notes                     |

## Develop

The tool [`mise`](https://mise.jdx.dev/) installs the pinned versions of Node, pnpm, Python and uv.

```bash
mise trust && mise install
mise run setup    # installs dependencies, turns on the git hooks, creates .env
mise run check    # supply-chain scan, boundary check, typecheck, lint and tests
mise run local    # live rooms, swarm and dashboard on this machine, with one local agent
```

The command `mise run local` needs only `VERDA_API_KEY`. Its local agent reads pages and calls the
checkout API, but it cannot fill a card form. Boat agents can. To run five Boat agents from the command
line, use:

```bash
node --env-file=.env swarm/src/cli/run-experiment.ts --boat --agents 5 --seed 42
```

## Read more

- [`AGENTS.md`](AGENTS.md): the rules for people and coding agents, the workstreams and the product profile.
- [`docs/product.md`](docs/product.md): the problem, the Sim2Real claim and the questions that judges ask.
- [`docs/contracts.md`](docs/contracts.md): who writes and who reads each shared shape.
- [`docs/deploy.md`](docs/deploy.md): the Workers, the database, the service bindings, and how to deploy a fork.
- [`docs/decisions/`](docs/decisions/): why the stack, the storage, the live rooms and the product profile look as they do.
- [`docs/integrations/`](docs/integrations/): what ran live against Creem, Keenable, Boat and Verda.
