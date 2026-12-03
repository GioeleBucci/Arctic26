---
name: change-a-contract
description: Changes a shared data shape in packages/contracts (Experiment, Variant, AgentRun, Purchase, Competitor, MarketRecord) without breaking the other workstreams. Use when a field must be added, renamed or removed, when two workstreams must exchange new data, or when code wants to pass data between mock, swarm, market and dashboard.
---

# Change a contract

The contracts in `packages/contracts/src/` are the only way the four workstreams share data. A change
there reaches every owner.

## Steps

1. Prefer to add a field. Make it nullable or give it a default, so that old data still parses.
2. Rename or remove a field only after you tell the owners of every workstream that reads it.
3. Change the zod schema. Keep the doc comment true: who writes the field and what it means.
4. Update the fixture in `packages/contracts/fixtures/` so that it shows the new field.
5. Update `docs/contracts.md` if the change affects an endpoint or an open question.
6. Run `mise run check`. The fixture test fails if a fixture no longer matches its schema.
7. Commit the contract change on its own, with the prefix `contracts:`.

## Rules

- Ids carry a prefix from `ID_PREFIXES` in `src/common.ts`. Add a prefix there for a new record type.
- Money is integer cents with a currency. Times are ISO 8601 with an offset.
- No workstream defines its own copy of a shared shape. Import it from `@arctic/contracts`.
- A record that came from a fixture or by hand says so (`source`, `verified`).
