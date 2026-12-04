---
name: realtime-live
description: Guides work on live agent state: the realtime/ PartyServer Worker (arctic26-realtime), the AgentLiveState protocol in packages/contracts, the agent-side LiveReporter and judge in swarm/src/agent/live.ts, and the dashboard's useLiveRoom and aggregateLive. Use when adding a live field or phase, debugging why the dashboard does not move, changing the judge, or deploying the realtime Worker.
---

# Live agent state

Read `docs/live-protocol.md` first. It has the diagram, every field and the sync rules.

## Change a field or a phase

1. Change `packages/contracts/src/live.ts` (follow `change-a-contract`; prefer new optional fields).
2. Mirror it in `swarm/src/agent/live.ts` (`LiveAgentState`). The agent folder has no workspace imports.
3. Set it in `swarm/src/agent/runner.ts` (`reportToolCall`, `runJudge`, or the final update).
4. Read it in `dashboard/src/data/liveAggregate.ts`.
5. Run `pnpm --filter @arctic/swarm build` (agent bundle), then `mise run check`.
   `swarm/src/__tests__/live.test.ts` fails if emitted states stop matching the contract.

These touch four folders. Commit each folder on its own, contracts first.

## Debug "the dashboard does not move"

| Check | How |
| --- | --- |
| Room has data | `curl https://arctic26-realtime.derewah.workers.dev/parties/swarm-room/<exp_id>` |
| Key is set | `curl .../api/health` shows `ingest_key_set: true` |
| Agents got tokens | Swarm `REALTIME_URL` var and `REALTIME_INGEST_KEY` secret are set (`wrangler secret list` in `swarm/`) |
| Writes are accepted | A 401 means the swarm and realtime keys differ |
| Dashboard listens | Market DB mode, swarm engine online, run active with a `swarmExperimentId` |

## Rules

- The judge never talks to the buyer and never sees a hint. Keep its prompt neutral.
- `is_target` comes from the swarm's matcher, never from a model.
- Never block the buyer on live reporting. `LiveReporter` swallows network errors by design.
