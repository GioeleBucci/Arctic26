# Shadow Market

**Your next customers are AI agents. Find your price for them before they arrive.**

Agents already search, compare and pay on their own. Shadow Market sends a swarm of buyer agents at
your product. They get a mission, a budget and web search, and nobody tells them that it is a test or
which product to pick. They pay through a real Creem test-mode checkout. You sample many of them over
fixed-price variants and learn which price and pricing model agents choose.

Sim2Real with zero gap: the simulated buyers are the same kind of agent as your real buyers, paying
through the same checkout. Keenable keeps the history of your competitors, so you can see why agents
left in one month and came back in the next.

Built at Arctic 26 for the Keenable × Creem track, with Boat sandboxes and Verda inference.

## Status

Structure, rules and shared contracts are in place. A placeholder dashboard is live at <https://arctic26-dashboard.derewah.workers.dev> and redeploys on every push to `main` (`docs/deploy.md`). Read `docs/next-steps.md`.

## Start

```bash
mise trust && mise install
mise run setup
mise run check
```

## Running the buyer swarm (`swarm/`)

The `swarm/` server hosts both the local HTTP API and a browser test workbench at `http://127.0.0.1:4002`.

1. Add `VERDA_API_KEY` and `VERDA_BASE_URL=https://inference.verda.com/v1` to `.env`. Add `BOAT_API_KEY` and `BOAT_SNAPSHOT` only if you want Boat VM sandboxing.
2. Start the server:

```bash
node swarm/src/server/server.ts
```

3. Open `http://127.0.0.1:4002` in your browser and click **Check Boat & Verda** to confirm keys, live Verda models (`deepseek-4-1-flash-1017`, `glm-5-4`, `kimi-k3-1-pro`), and LumenFrame Creem health.

### How it works

- **Default pure-HTTP mode (`Sandbox within Boat VM` unchecked):** Runs agents directly in Node with no browser or VM boot time. Each agent searches the web, compares real competitors against LumenFrame (`https://generative.derewah.workers.dev`, neutrally spliced at rank 2–5 with no prompt hints), and picks one provider within its spending cap.
- **Boat VM sandbox mode (`Sandbox within Boat VM` checked):** Forks one isolated `small` Ubuntu VM per agent from a single golden snapshot (`shadow-market-buyer-v1`). Each VM runs headful Playwright Chromium, binds its assigned A/B price via `x-lf-session`, completes real Creem test-mode card checkouts (`4242 4242 4242 4242`), and deletes the VM on exit.

### CLI & HTTP endpoints

```bash
# Run 5 pure-HTTP buyer agents from the CLI (default, no Boat VM)
node --env-file=.env swarm/src/cli/run-experiment.ts --agents 5 --models kimi-k3-1-pro,deepseek-4-1-flash-1017 --seed 42

# Run inside isolated Boat VMs (requires BOAT_API_KEY and BOAT_SNAPSHOT in .env)
node --env-file=.env swarm/src/cli/run-experiment.ts --boat --agents 5 --seed 42

# Build or rebuild the golden Boat VM snapshot once
node --env-file=.env swarm/src/boat/snapshot.ts --name shadow-market-buyer-v1
```

HTTP endpoints served on port `4002` (persisted under `swarm/data/` with fixture fallback):
`GET /` (workbench UI), `GET /api/preflight`, `GET /experiments`, `GET /experiments/:id/runs`, `GET /runs`, `GET /traces/:expId/:runId`, and `POST /experiments/run`.

## Layout

| Folder               | Workstream                                        |
| -------------------- | ------------------------------------------------- |
| `mock/`              | The target product and its Creem checkout         |
| `swarm/`             | Buyer agents on Boat, and the pricing experiments |
| `market/`            | Competitor history database (Keenable)            |
| `dashboard/`         | The demo: findings, analytics, correlation        |
| `packages/contracts` | The shared data shapes                            |

## Read next

| File                 | For                                             |
| -------------------- | ----------------------------------------------- |
| `AGENTS.md`          | The rules, the workstreams and the toolchain    |
| `CONTRIBUTING.md`    | The workflow: setup, ownership, commits, pushes |
| `docs/contracts.md`  | Who writes and who reads each shared shape      |
| `docs/product.md`    | The product and the pitch                       |
| `docs/demo.md`       | The demo script and how it must feel            |
| `docs/integrations/` | Creem, Keenable, Boat and Verda                 |
| `docs/context.md`    | The Notion brief and the Granola meeting notes  |
