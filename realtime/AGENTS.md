# realtime/: live rooms for the buyer swarm

Workstream 5. Owner: see `CONTRIBUTING.md`. Read the root `AGENTS.md` and `docs/live-protocol.md` first.

## Goal

Carry each buyer agent's live state from its VM to every open dashboard within a second. One room per
experiment. A self-hosted PartyServer (`partyserver` on Cloudflare Durable Objects), not the hosted
PartyKit platform.

## This folder owns

- The `arctic26-realtime` Worker (`src/index.ts`) and its `SwarmRoom` Durable Object.
- The room logic: token check, newest-`seq`-wins, snapshot (`src/room.ts`).
- Its deploy workflow (`.github/workflows/deploy-realtime.yml`) and the `REALTIME_INGEST_KEY` secret.

## Endpoints

| Method    | Path                                  | Who           | Does                                                         |
| --------- | ------------------------------------- | ------------- | ------------------------------------------------------------ |
| `GET`     | `/api/health`                         | anyone        | `{ ok, ingest_key_set }`                                     |
| WebSocket | `/parties/swarm-room/<experiment_id>` | dashboards    | `room.snapshot`, then `room.init` and `agent.state` messages |
| `GET`     | `/parties/swarm-room/<experiment_id>` | anyone        | The current `room.snapshot` as JSON                          |
| `POST`    | `/parties/swarm-room/<experiment_id>` | swarm, agents | One `LiveIngestMessage` with `Authorization: Bearer <token>` |

## Reads and writes

| What               | Shape            | From / to                       |
| ------------------ | ---------------- | ------------------------------- |
| Room announcements | `LiveRoomInit`   | from swarm                      |
| Agent states       | `AgentLiveState` | from swarm agents, to dashboard |

The room keeps its state in Durable Object storage (`init`, `agent:<run_id>`). It never touches D1.

## Run it

- Local: `pnpm --filter @arctic/realtime dev` on port 1999. The key comes from `realtime/.dev.vars`
  (git-ignored). `mise run local` writes it for you.
- Deploy: a push to `main` that touches `realtime/` runs `deploy-realtime.yml`. It deploys with wrangler
  and syncs `REALTIME_INGEST_KEY` from the GitHub secret of the same name.

## Must not

- Accept a write without a valid token for that room and subject.
- Store or serve anything secret. Rooms are readable by anyone who knows the experiment id.
- Import from another workstream. Share shapes only through `@arctic/contracts`.

Skill: `.cursor/skills/realtime-live/SKILL.md`.
