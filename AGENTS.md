# AGENTS.md

This file tells humans and coding agents how to work in this repository. Read all of it before you
change anything. Then read the `AGENTS.md` of the folder you work in, and its skill.

> **Asked to run Calibre on someone's own product?** Follow
> `.cursor/skills/run-on-your-product/SKILL.md` (also in `.claude/skills/`). It interviews the user,
> collects the keys, writes a product profile in `profiles/`, deploys what agents must reach, and runs
> the dashboard locally.

This is a hackathon project (Arctic 26, Keenable × Creem track). The submission is due on
2026-12-03 at 18:00 (UTC+2). New features stop at 16:30. Every choice favours a working demo.

## What we are building

Your next customers are AI agents. They will search, compare and pay on their own, through checkouts
like Creem. **Shadow Market** (working name) lets you find your price for those agents before they
arrive.

We send a swarm of buyer agents at your product. They get a mission, a budget and web search. They do
not know that they are in a test, and nobody points them at your product. They find the options,
compare them and pay through a real Creem test-mode checkout. You sample many agents over a few
fixed-price variants and learn which price and pricing model agents choose.

The pitch is **Sim2Real with zero gap.** The simulated buyers are the same kind of agent as your
real buyers, and they pay through the same checkout. What you optimise in the simulation is what
happens in production.

Keenable keeps a history of the competitors: prices, launches, new models, viral moments. It is not
in the pricing loop. It explains the results: why agents left in one month and came back in the next.

## The five workstreams

Each workstream has one folder, one owner (`CONTRIBUTING.md`) and one skill (`.cursor/skills/`). Read
the folder's `AGENTS.md` before you change anything in it.

| Folder       | Workstream                                                                                                      | Skill             | Sponsors    |
| ------------ | --------------------------------------------------------------------------------------------------------------- | ----------------- | ----------- |
| `mock/`      | The target product (likely a generative AI service), sold through Creem test mode. Proven with one agent first. | `mock-creem`      | Creem       |
| `swarm/`     | Buyer agents in parallel Boat sandboxes, with web search and no hint about the target. Owns the experiments.    | `swarm-boat`      | Boat, Verda |
| `market/`    | The competitor history database, built with Keenable. Prices and qualitative facts over time.                   | `market-keenable` | Keenable    |
| `dashboard/` | The demo: findings, analytics per variant, and correlation with the competitor history.                         | `dashboard-demo`  | all         |
| `realtime/`  | Live rooms that carry each agent's phase, leaning and conviction to the dashboard (`docs/live-protocol.md`).    | `realtime-live`   | Verda       |

`packages/contracts` holds the shared data shapes. Workstreams share data only through it. See
`docs/contracts.md` for who writes and who reads each shape.

## The product profile

Everything specific to the product under test lives in one folder, `profiles/<slug>/`:
`product.json` (name, unit, buyer prompts, personas, missions, prices to test, storefront copy,
dashboard axes) and `market.json` (competitors and Keenable queries). `profiles/active.ts` and
`profiles/active-market.ts` select the folder. Code reads it through `ACTIVE_PRODUCT` and
`@arctic/contracts/market-profile`; never hardcode a product name, unit or currency again. The swarm
never imports the market profile (`mise run check` enforces it). LumenFrame is `profiles/lumenframe/`,
and the demo depends on its exact values.

## How pricing experiments work

- An **experiment** has a few **variants**. A variant is one pricing model (credits, subscription,
  one-time, usage) at one price.
- Each variant's price is set before the run. Each agent lands on one variant at random. A price is
  never tailored to an agent. This is A/B testing, not personalised pricing.
- The best price comes from volume: sample many agents, read the results, set the next experiment's
  variants from them, run again. Creem products are updated between experiments.
- What varies across agents: persona, master prompt paraphrase, budget and the model under the agent.
  These give the sample its spread. They do not change the price that an agent sees.
- The goal is the right price for the product, not more sales.

## How the demo must feel

Read `docs/demo.md` for the script. The rules:

1. **It must feel real, because it is real.** Every purchase on screen is a Creem test-mode event
   that a webhook delivered. Never draw a purchase that Creem did not confirm.
2. **One story, told with numbers.** We hold 70% of agent purchases. A competitor launches and we
   drop to 40%. The competitor history shows why. A new experiment finds a better pricing model,
   and we recover to 70-80%.
3. **Agents are the customers.** Do not pitch "we simulate your customers". Pitch "your customers
   are agents, so test on agents, and what you learn holds in production".
4. **A tool, not a sales machine.** Pitch "find what your product is worth to agents", not "we
   increase your sales".
5. **Live and honest.** Run the big experiment before the pitch and save it. On stage, run about 10
   agents live, show the saved run next to them, and say so.
6. **It must look good.** The overnight attempt looked like CAD software. Calm layout, large
   numbers, few colours, motion only where agents act.

## Stack and toolchain rules

1. **mise owns the toolchain.** Node, pnpm, Python and uv come from `mise.toml`. Run `mise install`
   once. Do not use nvm, pyenv, volta, Homebrew Node or a global Python.
2. **TypeScript is the default.** The dashboard uses Vite and React. Each workstream picks its own
   libraries inside its folder.
3. **Python only when TypeScript cannot do the job, and then only with uv.** Use `uv init`,
   `uv add`, `uv run` and `uvx`. Every Python project has a `pyproject.toml` and a committed
   `uv.lock`. Never use pip, poetry, pipenv or conda.
4. **pnpm only for Node packages.** Add a dependency with `pnpm add --filter <package> <dep>`. Never
   use npm, yarn or bun to install.
5. **Run the supply-chain scan** (`mise run scan`) before and after every install and before every
   commit. Any finding means stop and tell the team. The hooks below run it for you.
6. **Boat runs the buyer agents.** One sandbox per agent. The Notion brief says to skip Boat. That is
   out of date. We use it.
7. **Creem test mode only.** Use `https://test-api.creem.io` and `creem_test_` keys. Never call the
   production API.
8. **Read the sponsor docs, not your memory.** Each sponsor has an `llms.txt` and an MCP server (see
   "Links"). Check the doc before you write a client.

## Rules for every change

1. **Stay in your workstream.** One folder per change. Never import from another workstream folder.
   `mise run check` fails if you do. To change a shared shape, use the `change-a-contract` skill.
2. **Never hint the target.** No agent prompt names the target product or says "test", "simulation"
   or "experiment".
3. **Keep market data out of the loop.** The competitor history goes to the dashboard only.
4. **Never fake a live result.** A purchase without a Creem webhook is not verified. Fixture data
   says that it is a fixture. The UI shows both facts.
5. **Keep a fallback for the stage.** Each source has a fixture mode, so that the demo runs if the
   network fails. The UI says when it is on.
6. **Money is integer minor units** (cents), as Creem uses. Never store a price as a float.
7. **Seed every random step.** An experiment must replay from its seed.
8. **Verify webhook signatures** (Creem and Keenable) and make handlers idempotent by event id.
9. **Secrets stay in `.env` or `.secrets/`.** Never log, print, paste or commit a key or a Creem
   claim token. Both paths are in `.gitignore`.
10. **Validate at the edge** with the zod schemas from `@arctic/contracts`.
11. **Update the docs in the same commit** as the code. See the table below.

## Repository map

| Path                 | What it holds                                                        |
| -------------------- | -------------------------------------------------------------------- |
| `mock/`              | Workstream 1. See `mock/AGENTS.md`.                                  |
| `swarm/`             | Workstream 2. See `swarm/AGENTS.md`.                                 |
| `market/`            | Workstream 3. See `market/AGENTS.md`.                                |
| `dashboard/`         | Workstream 4. See `dashboard/AGENTS.md`.                             |
| `pitch/`             | The demo video: brief, script and look. See `pitch/AGENTS.md`.       |
| `realtime/`          | Workstream 5. See `realtime/AGENTS.md`.                              |
| `packages/contracts` | Shared zod schemas and fictional fixtures. The only shared code.     |
| `profiles/`          | Product profiles; `active.ts` picks the product under test           |
| `db/`                | Shared D1 migrations. Each workstream owns its table prefix.         |
| `.github/workflows/` | CI, and one deploy workflow per Worker (`docs/deploy.md`)            |
| `.cursor/skills/`    | One skill per workstream, `change-a-contract`, `run-on-your-product` |
| `.cursor/rules/`     | The always-on workstream rule                                        |
| `docs/`              | Product, demo, contracts, integrations, decisions, build journey     |
| `scripts/`           | Supply-chain scan and boundary check                                 |

## Commands

| Command           | What it does                                                         |
| ----------------- | -------------------------------------------------------------------- |
| `mise install`    | Installs Node, pnpm, Python and uv at the pinned versions            |
| `mise run setup`  | Installs dependencies, turns on the git hooks, creates `.env`        |
| `mise run dev`    | Starts every workstream that has a `dev` script                      |
| `mise run local`  | Full local stack with one real agent (skill `local-dev`)             |
| `mise run check`  | Scan, boundaries, type check, lint and test. Run it before you push. |
| `mise run format` | Formats with Biome                                                   |
| `mise tasks`      | Lists every task                                                     |

## Hooks

| Hook                           | What it does                                                                                                                                                  |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `.cursor/hooks/guard-shell.sh` | Blocks npm, yarn, bun, pip and poetry installs, runtime managers other than mise, and force pushes. Runs the supply-chain scan before `pnpm add` or `uv add`. |
| `.cursor/hooks/format.sh`      | Formats each file an agent edits (Biome for TypeScript and JSON, ruff through uvx for Python)                                                                 |
| `.githooks/pre-commit`         | Runs the scan and the boundary check, refuses staged `.env` or `.secrets/` files, and runs Biome on staged files                                              |

`.cursor/mcp.json` connects the Keenable, Keenable docs, Creem and Boat docs MCP servers.

## Documentation rules

| When you change                              | Update                               |
| -------------------------------------------- | ------------------------------------ |
| A shared shape                               | `docs/contracts.md`                  |
| How a sponsor API is used                    | `docs/integrations/<sponsor>.md`     |
| The scope of a workstream                    | Its folder `AGENTS.md` and its skill |
| The pitch, a persona or the demo story       | `docs/product.md` or `docs/demo.md`  |
| A structural choice (stack, storage, runner) | Add `docs/decisions/NNNN-title.md`   |
| Anything worth telling the Verda judges      | `docs/journey.md`                    |

Each integration doc has a **Status** section. It says what ran against the live service and what
did not. Keep it true.

## Writing

Write docs, comments, UI text and errors in plain English. One topic per sentence, 25 words or
fewer. Active voice. Give the number, the unit and the interval. Comments explain a constraint that
the code cannot show. Do not narrate the code.

## Glossary

| Term               | Meaning                                                                                   |
| ------------------ | ----------------------------------------------------------------------------------------- |
| Target             | The mock product that the swarm buys from. Agents are never told about it.                |
| Experiment         | One run of the swarm over a fixed set of variants                                         |
| Variant            | One pricing model at one price, set before the run, backed by one Creem test product      |
| Persona            | A buyer brief: who the agent works for, the job, the budget and the spend rules           |
| Master prompt      | The base prompt every buyer agent gets. Each agent gets a paraphrase of it.               |
| Mission            | One concrete task the agent must finish, where the target could help                      |
| Agent run          | One buyer agent working through its mission (`AgentRun`)                                  |
| Competitor history | The time-ordered competitor database in `market/`                                         |
| Market record      | One fact about a competitor at one moment: a price, a launch, a campaign (`MarketRecord`) |
| Sim2Real           | The claim that the simulated purchase is the production purchase, with zero gap           |
| Product profile    | `profiles/<slug>/`: everything specific to the product under test (`ProductProfile`)      |

## Links

| What                           | Where                               |
| ------------------------------ | ----------------------------------- |
| Team context (Notion, Granola) | `docs/context.md`                   |
| Live demo and how it deploys   | `docs/deploy.md`                    |
| Creem docs                     | <https://docs.creem.io/llms.txt>    |
| Keenable docs                  | <https://docs.keenable.ai/llms.txt> |
| Boat docs                      | <https://docs.boat.dev/llms.txt>    |
| Verda docs                     | <https://docs.verda.com/llms.txt>   |
| mise docs                      | <https://mise.jdx.dev>              |
| uv docs                        | <https://docs.astral.sh/uv/>        |
