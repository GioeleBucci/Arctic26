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
   the room URL and a token. The swarm announces the room with `room.init`. The swarm Worker reaches the
   room through the `REALTIME_SERVICE` binding: a fetch to the same account's `workers.dev` URL fails with
   Cloudflare error 1042.
2. The agent loop (`swarm/src/agent/runner.ts`) publishes an `agent.state` on every tool call and on its
   final decision. `LiveReporter` keeps at most one POST in flight and always sends the newest state.
3. The room stores the newest state per run and broadcasts it. A viewer that connects gets a
   `room.snapshot` first.
4. When the swarm saves a finished run, `settleLiveRun` checks the room. A run that timed out or crashed
   never sent its last state, so the swarm writes it from the saved `AgentRun`, keeping the agent's fields.
5. The dashboard folds the messages into one map per room (`dashboard/src/data/liveRoom.ts`) and derives
   everything on screen from it (`dashboard/src/data/liveAggregate.ts`).

## `AgentLiveState`

| Field                      | Meaning                                                                                                           |
| -------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `seq`                      | Rises by one per update of a run. The room and the dashboard drop lower values.                                   |
| `phase`                    | `starting`, `searching`, `reading`, `comparing`, `checkout`, `deciding`, `done` or `error`. From the tool calls.  |
| `step`, `max_steps`        | The agent's turn and its turn limit.                                                                              |
| `inclination.vendor`       | The vendor the agent leans toward, as the agent names it.                                                         |
| `inclination.is_target`    | True when that vendor is the target. The swarm decides this from its matcher, never the agent.                    |
| `inclination.conviction`   | 0 = no preference, 0.5 = leaning, 0.8 = nearly decided, 1 = decided.                                              |
| `inclination.source`       | `heuristic` (last vendor page read), `judge` (a separate model read the trace), `final` (the decision).           |
| `considering`              | Up to 8 vendors the agent still weighs.                                                                           |
| `last_action`              | One line, for example "Requested checkout via API on generative.derewah.workers.dev".                             |
| `checkout_path`            | `agent_api` when the agent bought through a documented checkout API, `browser` when it clicked through.           |
| `cites_agent_ready`        | True when the agent's reasoning credits an agent-ready checkout.                                                  |
| `outcome`, `chosen_vendor` | Set when the run ends. Same values as `AgentRun`.                                                                 |
| `tokens_used`              | LLM tokens (in + out) the agent has used so far. Optional; older agents omit it.                                  |
| `thought`                  | The agent's latest words, at most 240 characters. Card numbers and keys are redacted in the VM. Optional.         |
| `reasons`                  | Up to 5 short factors behind the leaning, from the judge, for example "lowest price per image". Optional.         |
| `checkout_stage`           | `requesting`, `details`, `payment`, `processing` or `paid`, read from checkout pages. Never moves back. Optional. |

## The judge

A second, cheap model rates the leaning: `deepseek-4-1-flash-1017` on Verda, no reasoning, 256 tokens.
It runs on every second turn, and on every checkout turn, without blocking the buyer. It reads the last
12 trace steps and calls one tool, `record_assessment`. It never talks to the buyer, so the buyer still
gets no hint. Payment processors (Creem, Stripe, Paddle, PayPal) are never a vendor: the judge is told so,
and its answer is filtered. On a checkout page the agent keeps leaning toward the merchant it is paying. If the judge fails or hits a rate limit, the heuristic leaning stays. Set
`live.judge: null` in the run config to turn it off.

## Tokens

The realtime Worker holds `REALTIME_INGEST_KEY`. A write needs `Authorization: Bearer <token>`, where the
token is `HMAC-SHA256(key, "<experiment_id>:<subject>")` in hex. The subject is the run id for
`agent.state` and `init` for `room.init`. `signLiveToken` in `@arctic/contracts` computes it. Agents get
their own run token only, never the key. Viewers connect without a token and cannot write.

## How the dashboard uses it

In Market DB mode the backend owns the price, so every open tab shows the same one. `GET /api/run`
computes a run estimate (`dashboard/src/data/runEstimate.ts`, loaded by `dashboard/worker/estimate.ts`)
from the live room, the saved runs, the Creem-verified purchases and your unit cost. It writes a new best
price into the run row, and every tab polls that row every 2 s.

- **Price**: the tested variant with the most profit per agent on a cautious buy rate (the estimate minus
  one standard error), so a variant seen by a few agents cannot win on margin alone. The buy rate per variant is
  Creem-verified buys plus conviction-weighted leanings, shrunk toward the pooled rate (2 pseudo-agents).
  Once any variant has a verified sale, only variants with a sale qualify. Variants below the cost floor
  never do. Ties go to the lower price per image.
- **Progress**: finished runs over planned runs. Each run counts, so a VM that runs 2 buyers adds 2.
- **Confirmed**: when every planned run has ended, or the swarm marks the experiment done.
- **Market cut**: the conviction-weighted share of agents that lean toward or bought the target.
  A decision counts 1. A leaning counts its conviction, at least 0.1.
- **Credits, orders, tokens**: from Creem-verified purchases and the agents' token counts.
- **Map fit**: the map grows so every tested price and the stored offer stay on the grid.
- **Insight mode** (lens, top right of the map): the rail slides away, the pipeline shrinks, and the map
  can be dragged and zoomed. Hovering an agent shows its phase and last thought; clicking opens its
  details: compared vendors (with lines on the map), reasons and conviction, or checkout stages. A
  pipeline stage can be picked to fade every agent in other stages.

The live room still drives what moves: the herd (the same weighting per rival; unknown vendors count as
"other vendors"), the checkout pipeline, the buyer feed and the agent particles on the map.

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
