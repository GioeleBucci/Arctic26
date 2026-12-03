# AGENTS.md

This file tells humans and coding agents how to work in this repository. Read all of it before you
change anything. Then read `docs/product.md` for the product and `docs/demo.md` for the demo.

This is a hackathon project (Arctic 26, Keenable × Creem track). The submission is due on
2026-12-03 at 18:00 (UTC+2). New features stop at 16:30. Every choice favours a working demo.

## What we are building

**Shadow Market** (working name) lets a seller test prices on AI buyer agents before real customers
see them. The agents do not know that they are in a test. They get a mission, a budget and real
alternatives, and they buy through a real Creem test-mode checkout. Keenable keeps a time-ordered
record of the competitor market. The output is the right price and the right pricing model for the
product, and how both move when the market moves.

The pitch in one line: **zero gap from simulation to production.** The buyers are the same kind of
model that will buy in production, and they pay through the same checkout.

## The four verticals

Each vertical has one owner and one place in the repo. Keep the boundaries. Talk through the
interfaces in `packages/core`.

| Vertical                | What it does                                                                                                                                                                         | Sponsors           |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------ |
| 1. Sim2Real arena       | Runs buyer agents that believe the task is real. One master prompt, with small variations per agent. Each agent runs in its own Boat sandbox and pays through a Creem test checkout. | Boat, Creem, Verda |
| 2. Price optimisation   | Varies one factor at a time and measures what agents buy. Finds the right price and pricing model, with intervals. The goal is the right price, not more sales.                      | Creem              |
| 3. Market memory        | A competitor database that you can scroll through time, month by month. It holds prices and qualitative signals: launches, new models, viral campaigns, SEO spikes.                  | Keenable           |
| 4. Human-in-the-loop UI | The web app. One tab per persona, a time slider over the market, the live swarm, and the approve step that publishes the winning price to Creem.                                     | all                |

### What varies in a run (vertical 2)

- **Persona.** A buyer brief: who the agent works for, the job, the need, the spend rules. A small
  company that pays on demand and a large company that pays a fixed monthly fee are two personas.
- **Master prompt variation.** Each agent gets a paraphrase of the master prompt, so one wording
  does not bias the result.
- **Pricing model.** Credits or tokens, fixed monthly subscription, one-time checkout.
- **Sales strategy.** How the offer is presented to the agent.
- **Budget.** A richer agent pays more. Vary the budget and show that the ranking holds.
- **Model.** The LLM under the agent. Different customers use different models.

### What an agent can do (vertical 1)

Buy our offer (the variant it was shown), buy a competitor offer (a shadow product at the real
competitor price), do the job itself with Keenable tools (every call costs budget), or walk away.
The agent never sees the words "test", "simulation" or "experiment". Count how often its trace
mentions them, and show the number.

## How the demo must feel

Read `docs/demo.md` for the script. The rules:

1. **It must feel real, because it is real.** Every purchase on screen is a Creem test-mode event
   that a webhook delivered. Never draw a purchase that Creem did not confirm.
2. **One story, told with numbers.** We hold 70% of agent purchases. A competitor launches and we
   drop to 40%. Market memory shows why. We change the pricing model and recover to 70-80%.
3. **A tool, not a sales machine.** Do not pitch "we increase your sales". Pitch "find what your
   product is worth before you launch, and again every time the market or the models change".
4. **Live and honest.** Run the big simulation before the pitch and save it. On stage, run about
   10 agents live, show the saved run next to them, and say so.
5. **It must look good.** The overnight attempt looked like CAD software. Calm layout, large
   numbers, few colours, motion only where agents act.

## Stack and toolchain rules

1. **mise owns the toolchain.** Node, pnpm, Python and uv come from `mise.toml`. Run `mise install`
   once. Do not use nvm, pyenv, volta, Homebrew Node or a global Python.
2. **TypeScript is the default.** Use TypeScript for the API, the agents and the web app. The web app
   uses Vite and React.
3. **Python only when TypeScript cannot do the job, and then only with uv.** Use `uv init`,
   `uv add`, `uv run` and `uvx`. Every Python project has a `pyproject.toml` and a committed
   `uv.lock`. Never use pip, poetry, pipenv or conda.
4. **pnpm only for Node packages.** Add a dependency with `pnpm add --filter <package> <dep>`. Never
   use npm, yarn or bun to install.
5. **Run the supply-chain scan** (`mise run scan`) before and after every install and before every
   commit. Any finding means stop and tell the team. The hooks below run it for you.
6. **Boat runs the buyer agents.** One sandbox per agent, forked from one saved snapshot. Note that
   the Notion brief says to skip Boat. That is out of date. We use it.
7. **Creem test mode only.** Use `https://test-api.creem.io` and `creem_test_` keys. Never call the
   production API.
8. **Read the sponsor docs, not your memory.** Each sponsor has an `llms.txt` and an MCP server (see
   "Links"). APIs changed during the event. Check the doc before you write a client.

## Rules for every change

1. **Never fake a live result.** If a purchase did not go through Creem, mark it unverified. If
   market data came from a fixture, mark its source as fixture. The UI shows these marks.
2. **Keep a fallback for the stage.** Each integration needs an offline mode (fixture or mock), so
   that the demo runs if the network fails. The UI says when it is on.
3. **Money is integer minor units** (cents), as Creem uses. Never store a price as a float.
4. **Seed every random step.** A run must replay from its seed.
5. **Verify webhook signatures** (Creem and Keenable) and make handlers idempotent by event id.
6. **Secrets stay in `.env` or `.secrets/`.** Never log, print, paste or commit a key or a Creem
   claim token. Both paths are in `.gitignore`.
7. **Validate at the edge.** Parse request bodies and sponsor responses with zod. Trust the types
   inside the packages.
8. **Update the docs in the same commit** as the code. See the table below.

## Repository map

The layout is planned. Create a package when you start its work, not before.

| Path                 | What it holds                                                                | Vertical |
| -------------------- | ---------------------------------------------------------------------------- | -------- |
| `packages/core`      | Shared types (zod): persona, offer, variant, run, decision, market event     | all      |
| `packages/commerce`  | Creem client: products, checkouts, credits, webhooks                         | 1, 2     |
| `packages/arena`     | Master prompt, persona variations, agent loop and tools, local + Boat runner | 1        |
| `packages/optimizer` | Metrics, bootstrap intervals, Thompson sampling, robustness checks. No I/O.  | 2        |
| `packages/market`    | Keenable search, typed fetch, Time Machine, monitors, the market timeline    | 3        |
| `apps/api`           | HTTP API, webhooks, storage, live stream to the UI                           | all      |
| `apps/web`           | Vite + React app                                                             | 4        |
| `docs/`              | Product, demo, integrations, decisions, the build journey                    |          |
| `scripts/`           | The supply-chain scan and sponsor smoke tests                                |          |

Dependencies point down from apps to packages, and from packages to `core`. `optimizer` stays pure.

## Commands

| Command           | What it does                                                  |
| ----------------- | ------------------------------------------------------------- |
| `mise install`    | Installs Node, pnpm, Python and uv at the pinned versions     |
| `mise run setup`  | Installs dependencies, turns on the git hooks, creates `.env` |
| `mise run dev`    | Starts every app that has a `dev` script                      |
| `mise run check`  | Scan, type check, lint and test. Run it before you push.      |
| `mise run format` | Formats with Biome                                            |
| `mise tasks`      | Lists every task                                              |

## Hooks

| Hook                           | What it does                                                                                                                                                  |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `.cursor/hooks/guard-shell.sh` | Blocks npm, yarn, bun, pip and poetry installs, runtime managers other than mise, and force pushes. Runs the supply-chain scan before `pnpm add` or `uv add`. |
| `.cursor/hooks/format.sh`      | Formats each file an agent edits (Biome for TypeScript and JSON, ruff through uvx for Python)                                                                 |
| `.githooks/pre-commit`         | Runs the scan, refuses staged `.env` or `.secrets/` files, and runs Biome on staged files                                                                     |

`.cursor/mcp.json` connects the Keenable, Keenable docs, Creem and Boat docs MCP servers.

## Documentation rules

| When you change                              | Update                              |
| -------------------------------------------- | ----------------------------------- |
| How a sponsor API is used                    | `docs/integrations/<sponsor>.md`    |
| The pitch, a persona or the demo story       | `docs/product.md` or `docs/demo.md` |
| A structural choice (stack, storage, runner) | Add `docs/decisions/NNNN-title.md`  |
| Anything worth telling the Verda judges      | `docs/journey.md`                   |

Each integration doc has a **Status** section. It says what ran against the live service and what
did not. Keep it true.

## Writing

Write docs, comments, UI text and errors in plain English. One topic per sentence, 25 words or
fewer. Active voice. Give the number, the unit and the interval. Comments explain a constraint that
the code cannot show. Do not narrate the code.

## Glossary

| Term          | Meaning                                                                               |
| ------------- | ------------------------------------------------------------------------------------- |
| Persona       | A buyer brief: who the agent works for, the job, the budget and the spend rules       |
| Master prompt | The base prompt every buyer agent gets. Each agent gets a paraphrase of it.           |
| Mission       | One concrete task that the agent must finish, where our product could help            |
| Agent run     | One buyer agent working through its missions over one simulated month                 |
| Variant       | One pricing model at one price, backed by one Creem test product                      |
| Shadow offer  | A Creem test product at a real competitor price, so that "buy the competitor" is real |
| Market memory | The time-ordered competitor database from Keenable                                    |
| Market event  | A competitor change: a price, a promotion, a launch, a spike in attention             |
| Sim2Real      | The claim that the simulated purchase is the production purchase, with zero gap       |

## Links

| What                           | Where                               |
| ------------------------------ | ----------------------------------- |
| Team context (Notion, Granola) | `docs/context.md`                   |
| Creem docs                     | <https://docs.creem.io/llms.txt>    |
| Keenable docs                  | <https://docs.keenable.ai/llms.txt> |
| Boat docs                      | <https://docs.boat.dev/llms.txt>    |
| Verda docs                     | <https://docs.verda.com/llms.txt>   |
| mise docs                      | <https://mise.jdx.dev>              |
| uv docs                        | <https://docs.astral.sh/uv/>        |
