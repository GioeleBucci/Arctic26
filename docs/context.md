# Team context

The source material behind this repo. When a source disagrees with `AGENTS.md`, `AGENTS.md` wins.

| Source                                   | Link                                                                       | What it holds                                                                              |
| ---------------------------------------- | -------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| Notion: "winning idea"                   | <https://app.notion.com/p/winning-idea-42bfa1fc3ed680bea2fbd1dbb1a393ce>   | The full briefing (in Italian): product phases, judges, Q&A answers, timeline, data schema |
| Granola: "Hackathon" (2026-12-03, 10:38) | <https://notes.granola.ai/t/7289e0b7-4dcf-4533-a258-410548d791ec-008umkv4> | The four verticals, the variation axes, the 70% → 40% → 75% story, the four-way split      |
| Granola: brainstorm (2026-12-02, 18:20)  | <https://notes.granola.ai/d/not_k5h2ir2humigsg>                            | The ideas we dropped and why (pricing lab, token arbitrage, fine-tuning on demand)         |

## Where the Notion brief is out of date

| The brief says                               | We do                                                            |
| -------------------------------------------- | ---------------------------------------------------------------- |
| "Boat: leave it alone"                       | Boat runs the buyer agents, one sandbox per agent                |
| Backend in Python 3.12 with FastAPI          | TypeScript everywhere. Python only with uv, and only when needed |
| Keenable Time Machine parameter `query_time` | The current docs use `as_of`. Check the doc before you code.     |
| Fixed module list (`recon/`, `offers/`, ...) | The four verticals and the package map in `AGENTS.md`            |

## Decisions from the meetings

- The pitch is Sim2Real: the agents think the task is real, so the result is the production result.
- The goal is the right price for the product, not more sales. Keep it away from B2B sales tooling.
- Variation comes from personas, master prompt paraphrases, pricing model, sales strategy, budget
  and the model under the agent.
- Market memory is qualitative too: launches, new models, viral moments, SEO spikes.
- Cheap explorer agents run on open-weight models on Verda.
- The human-in-the-loop UI is the fourth vertical, so the work splits four ways.
- The overnight UI mock was rejected. It looked like CAD software.

## Open actions from the meetings

- Email Keenable to turn on Time Machine (history). It is Early Access and needs a licence.
- Name an owner for each vertical (`CONTRIBUTING.md`).
- Write the master prompt for the buyer agents.
- Start the demo video once the first end-to-end run works.
