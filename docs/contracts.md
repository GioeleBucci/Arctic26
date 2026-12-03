# Contracts

The four workstreams share data only through the types in `packages/contracts/src/`. This page says
who writes each type and who reads it. To change a type, follow the `change-a-contract` skill.

## Who writes what

| Type                    | Written by | Read by         | File                |
| ----------------------- | ---------- | --------------- | ------------------- |
| `Experiment`, `Variant` | swarm      | mock, dashboard | `src/experiment.ts` |
| `AgentRun`              | swarm      | dashboard       | `src/swarm.ts`      |
| `Purchase`              | mock       | dashboard       | `src/purchase.ts`   |
| `Competitor`            | market     | dashboard       | `src/market.ts`     |
| `MarketRecord`          | market     | dashboard       | `src/market.ts`     |

Each type has a sample file in `packages/contracts/fixtures/`. The fixtures are fictional. The
dashboard builds against them until the real sources are up. `mise run check` fails if a fixture stops
matching its schema.

## How the data flows

```txt
 swarm ── Experiment, Variant ──► mock ── Creem test product per variant
   │                                │
   │ AgentRun                       │ Purchase (from Creem webhooks)
   ▼                                ▼
 dashboard ◄──────────────────── reads all ◄──── market (Competitor, MarketRecord)
```

The market database feeds only the dashboard. It explains results after a run. It never reaches the
agents.

## Open questions

Each owner pair decides these and writes the answer here.

| Question                                                                         | Owners           |
| -------------------------------------------------------------------------------- | ---------------- |
| How does the dashboard read each source: HTTP endpoints, files, or one database? | all              |
| How does an agent see only its variant's price, without a hint?                  | mock, swarm      |
| How do agents find the target product with plain web search?                     | mock, swarm      |
| How does a Creem checkout link back to the `AgentRun` that paid it?              | mock, swarm      |
| How are the next experiment's variants chosen from the last results?             | swarm, dashboard |
