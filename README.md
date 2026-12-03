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
