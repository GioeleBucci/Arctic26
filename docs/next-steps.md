# Next steps

## Now, in parallel

| Workstream   | First milestone                                                                             |
| ------------ | ------------------------------------------------------------------------------------------- |
| `mock/`      | Choose the product. One agent buys it through a Creem test checkout, and the webhook lands. |
| `swarm/`     | One agent in one Boat sandbox finishes a mission and writes an `AgentRun`.                  |
| `market/`    | The competitors of the chosen product are stored as `MarketRecord` rows with sources.       |
| `dashboard/` | Each beat of the demo story renders from `packages/contracts/fixtures/`.                    |

Each folder's `AGENTS.md` lists its later milestones under "Done when".

## Decisions to make together

1. Name the owner of each workstream in `CONTRIBUTING.md`.
2. Choose the target product. It drives the competitors, the personas and the missions.
3. Answer the open questions in `docs/contracts.md`.
4. Email Keenable to turn on Time Machine.

## Then

1. Scale the swarm to 30-50 agents on one experiment. First results on the dashboard.
2. Run the big experiment, save it, and run a second experiment from its results.
3. 16:30: feature freeze. README, journey doc, video.
