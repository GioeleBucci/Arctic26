# Brief: the CALIBRE demo video

The facts that the video may use. Each fact names its source. When a fact changes in the repo, change it here too.

## The event

| Item             | Value                                                                                         | Source                      |
| ---------------- | --------------------------------------------------------------------------------------------- | --------------------------- |
| Event            | Arctic 26 hackathon, Keenable × Creem track                                                   | `AGENTS.md`                 |
| Submission       | A video of 2 minutes. Due 2026-12-03 at 18:00 (UTC+2). Features stop at 16:30.                | `AGENTS.md`, `docs/demo.md` |
| Live pitch       | Round 1 is 1:30, the final is 2:30. The video is a separate deliverable.                      | `docs/demo.md`              |
| Sponsors to show | Creem (checkout), Keenable (competitor history), Boat (sandboxes), Verda (open-weight models) | `AGENTS.md`                 |

## The project

- **Name:** CALIBRE. It was called Shadow Market before. Say "Calibre" in the voiceover.
- **One line:** Your next customers are AI agents. Find your price for them before they arrive.
- **The pitch:** Sim2Real with zero gap. The simulated buyers are the same kind of agent as the real buyers, and
  they pay through the same Creem checkout.
- **Tone:** A tool that finds what a product is worth to agents. Not "we increase your sales".

Source: `AGENTS.md`, `docs/product.md`.

## The problem, with a person in it

Today a founder sells to people. A founder gets one try at a price. They never learn whether a lower price would
have won the buyer, or a higher one too. A real A/B test costs real customers and weeks of traffic. Meanwhile the
competitors move.

Tomorrow the buyer is an agent. It decides in seconds, from its budget, its spend rules and what web search shows
it. Its decision follows directives, so the decision can be tested before launch.

Source: `docs/product.md` ("The problem", "Questions the judges will ask").

## The workflow in three steps

1. **Send the swarm.** Buyer agents get a mission, a persona, a budget and web search. Each runs in its own Boat
   sandbox. Nobody tells them about the product or about the test.
2. **Watch them choose.** They find the options, compare them, and buy or walk away. Each purchase is a real Creem
   test-mode checkout, confirmed by a webhook.
3. **Read the price.** Many agents per variant give the conversion per pricing model, with intervals. Keenable's
   competitor history explains the changes over time.

Source: `docs/product.md` ("How it works").

## The proof (the demo story)

| Beat | What happens                                                            | Number                        |
| ---- | ----------------------------------------------------------------------- | ----------------------------- |
| 1    | Buyer agents choose our product                                         | 70% share (placeholder)       |
| 2    | A competitor launches, and the agents leave                             | 40% share (placeholder)       |
| 3    | The competitor history shows the launch and its new price in that month | Keenable record with its date |
| 4    | A new experiment tries other pricing models                             | Variants from the saved run   |
| 5    | The winning model goes live on Creem, and the agents come back          | 70-80% share (placeholder)    |

The story is fixed. The numbers are placeholders until the saved run exists. Take the real ones from the run.
Source: `docs/demo.md`, `.cursor/skills/dashboard-demo/SKILL.md`.

## How it works (for the diagram)

| Part               | Folder       | Sponsor     | Does                                                                                  |
| ------------------ | ------------ | ----------- | ------------------------------------------------------------------------------------- |
| Target product     | `mock/`      | Creem       | Sells one Creem test product per variant. Webhooks confirm each purchase.             |
| Swarm              | `swarm/`     | Boat, Verda | One sandbox per buyer agent. Open-weight models on Verda keep the cost per agent low. |
| Competitor history | `market/`    | Keenable    | Prices, launches, new models and viral moments over time. Never reaches the agents.   |
| Dashboard          | `dashboard/` | all         | Share per variant, the agents' reasons, and the competitor timeline on one time axis. |

Source: `AGENTS.md`, `docs/journey.md`.

## The target product

LumenFrame, an image-generation API, live at <https://generative.derewah.workers.dev> in Creem test mode with 4 test
products (€3.90 credits, €1.90 one-time, €12 monthly, €2.50 usage). Source: `mock/`, `docs/integrations/creem.md`.

## What is real on screen (checked 2026-12-03, 15:50)

- **Real:** 2 Creem test orders verified by webhook, €6.40 in total (€3.90 and €2.50), in the live D1 ledger. They
  have no agent run ID, so they were made by hand, not by agents. Say "every order is verified by webhook", never
  "agents paid".
- **Model, not runs:** the Price Map share (73% → 39%, and 39% → 17% after the NovaPulse cut) comes from a utility
  model over fixture history (`dashboard/src/data/marketField.ts`). Say "the price map models where agents go".
- **Controlled:** NovaPulse is a competitor page we own. Say so when its price cut is on screen.
- **Fixtures:** all 14 competitor records. Live Keenable calls fail on an unbound `fetch` in
  `market/worker/keenable.ts`.
- **Missing:** no saved swarm run, so no agents run, cost per mission, winning interval, or paraphrase count yet.

## Footage we will have

| Footage                                                              | Source                                           | Status                                                   |
| -------------------------------------------------------------------- | ------------------------------------------------ | -------------------------------------------------------- |
| The dashboard: Price Map, timeline, Creem price slider, Swarm Runner | <https://arctic26-dashboard.derewah.workers.dev> | Recorded (`ugc-ciola/runs/demo-calibre/press/screen/`)   |
| A live swarm run in the Swarm Runner                                 | `swarm/` server on port 4002                     | Needs `VERDA_API_KEY` in `.env` on the recording machine |
| Creem test orders and their webhook                                  | Swarm Runner, "Creem Orders" tab                 | Recorded                                                 |
| Reference photos of Dere                                             | `pitch/refs/`                                    | Done                                                     |

## Numbers to fill from the saved run

- Agents run, missions run, and the cost per mission.
- The winning pricing model and price, with its interval.
- How many of 5 paraphrases keep the same ranking.
- How often agents mentioned a test in their traces.
- Share before and after the competitor event, and after the fix.

Source: `docs/demo.md` ("Numbers to have ready").
