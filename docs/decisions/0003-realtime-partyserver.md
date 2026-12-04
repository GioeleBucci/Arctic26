# 0003: Live agent state through a self-hosted PartyServer

Date: 2026-12-04

## Context

Agents reported only at the end of a run, so the dashboard learned nothing for minutes. We want each
agent's phase, leaning and conviction on screen within a second, from up to 100 VMs, to many viewers.
The hosted PartyKit platform is gone, so it cannot be a dependency.

## Decision

- A new folder and Worker, `realtime/` (`arctic26-realtime`), runs `partyserver` (Cloudflare's
  open-source PartyKit server) on our own account. One SQLite-backed Durable Object room per experiment.
  It works on the free Workers plan and deploys with plain wrangler like our other Workers.
- Agents POST each state with a per-run HMAC token. Viewers subscribe over WebSocket. The shapes are
  `AgentLiveState`, `LiveRoomInit` and the message unions in `@arctic/contracts`.
- A cheap Verda model ("the judge") rates each agent's leaning and conviction from its trace, off the
  buyer's critical path.

## Why not the alternatives

| Option                                   | Why not                                                                                      |
| ---------------------------------------- | -------------------------------------------------------------------------------------------- |
| Poll D1 from the dashboard               | Seconds of lag, a write per step into the shared database, no push.                          |
| Hosted PartyKit (`partykit deploy`)      | Shut down; the CLI also needs a PartyKit login token in CI.                                  |
| Server-Sent Events from the swarm Worker | A Worker cannot hold shared state across requests; we would rebuild a Durable Object anyway. |

## Consequences

- One more Worker and one more secret (`REALTIME_INGEST_KEY`) on both `arctic26-realtime` and
  `arctic26-swarm`.
- Rooms are public to read by experiment id. They hold no secrets.
- The agent folder keeps a structural copy of the contract; a test guards it (`docs/live-protocol.md`).
