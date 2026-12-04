# Live agent protocol

Buyer agents report their state while they work, not only at the end. The dashboard shows it within a
second. The shapes live in `packages/contracts/src/live.ts`. This page says what each field means and
how the parts connect.

## The parts

```txt
 Boat VM / local process                  realtime/ (arctic26-realtime)                 dashboard
 ─────────────────────────                ─────────────────────────────                 ─────────
 runner.ts ── LiveReporter ── POST ──►  /parties/swarm-room/<experiment_id>  ── WS ──►  useLiveRoom
              (signed, coalesced)          one Durable Object room per experiment        aggregateLive
 judge (Verda, cheap model) ─┘             snapshot on connect, then every change        marker, cut, herd
```

1. The swarm plans the runs and calls `attachLiveReporting` (`swarm/src/orchestrator/live.ts`). Each run gets
   the room URL and a token. The swarm announces the room with `room.init`.
2. The agent loop (`swarm/src/agent/runner.ts`) publishes an `agent.state` on every tool call and on its
   final decision. `LiveReporter` keeps at most one POST in flight and always sends the newest state.
3. The room stores the newest state per run and broadcasts it. A viewer that connects gets a
   `room.snapshot` first.
4. The dashboard folds the messages into one map per room (`dashboard/src/data/liveRoom.ts`) and derives
   everything on screen from it (`dashboard/src/data/liveAggregate.ts`).

## `AgentLiveState`

| Field                      | Meaning                                                                                                          |
| -------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| `seq`                      | Rises by one per update of a run. The room and the dashboard drop lower values.                                  |
| `phase`                    | `starting`, `searching`, `reading`, `comparing`, `checkout`, `deciding`, `done` or `error`. From the tool calls. |
| `step`, `max_steps`        | The agent's turn and its turn limit.                                                                             |
| `inclination.vendor`       | The vendor the agent leans toward, as the agent names it.                                                        |
| `inclination.is_target`    | True when that vendor is the target. The swarm decides this from its matcher, never the agent.                   |
| `inclination.conviction`   | 0 = no preference, 0.5 = leaning, 0.8 = nearly decided, 1 = decided.                                             |
| `inclination.source`       | `heuristic` (last vendor page read), `judge` (a separate model read the trace), `final` (the decision).          |
| `considering`              | Up to 8 vendors the agent still weighs.                                                                          |
| `last_action`              | One line, for example "Requested checkout via API on generative.derewah.workers.dev".                            |
| `checkout_path`            | `agent_api` when the agent bought through a documented checkout API, `browser` when it clicked through.          |
| `cites_agent_ready`        | True when the agent's reasoning credits an agent-ready checkout.                                                 |
| `outcome`, `chosen_vendor` | Set when the run ends. Same values as `AgentRun`.                                                                |

## The judge

A second, cheap model rates the leaning: `deepseek-4-1-flash-1017` on Verda, no reasoning, 256 tokens.
It runs on every second turn, and on every checkout turn, without blocking the buyer. It reads the last
12 trace steps and calls one tool, `record_assessment`. It never talks to the buyer, so the buyer still
gets no hint. If the judge fails or hits a rate limit, the heuristic leaning stays. Set
`live.judge: null` in the run config to turn it off.

## Tokens

The realtime Worker holds `REALTIME_INGEST_KEY`. A write needs `Authorization: Bearer <token>`, where the
token is `HMAC-SHA256(key, "<experiment_id>:<subject>")` in hex. The subject is the run id for
`agent.state` and `init` for `room.init`. `signLiveToken` in `@arctic/contracts` computes it. Agents get
their own run token only, never the key. Viewers connect without a token and cannot write.

## How the dashboard uses it

In Market DB mode, when the swarm engine is reachable, the live room drives the screen:

- **Market cut**: the conviction-weighted share of agents that lean toward or bought the target.
  A decision counts 1. A leaning counts its conviction, at least 0.1.
- **Herd**: the same weighting per rival. Vendors the map does not know count as "other vendors".
- **Marker and arrows**: the marker steps toward the weighted centre of the variants where target demand
  sits. Each new step draws an arrow. Updates are debounced by 1.2 s.
- **Confirmed**: when every planned run has ended, or 60% of them (at least 3) have decided.
- **Agent-ready insight**: of the agents that bought the target, how many used the agent-ready checkout
  and how many credit it.

Mock mode keeps the simulated optimizer.

## Keep it in sync

- The agent folder must run inside a VM with no workspace imports, so `swarm/src/agent/live.ts` copies the
  contract shape. `swarm/src/__tests__/live.test.ts` parses every emitted state with the zod schema. Change
  the contract first (`change-a-contract`), then the copy, and the test tells you if they drift.
- After a change to `swarm/src/agent/*`, run `pnpm --filter @arctic/swarm build` so the Worker ships the
  new agent bundle.
- New phases need a mapping in `describeToolCall` (swarm) and in `aggregateLive` and `ticketPhase`
  (dashboard).

## Next: a swarm view

The room already holds what a per-agent view needs: phase, step, leaning, conviction, considering and
the last action for every run. A swarm view can draw one mark per agent, place it by phase, colour it by
leaning and size it by conviction, without new fields. Do not add per-agent text walls; use motion and
position.
