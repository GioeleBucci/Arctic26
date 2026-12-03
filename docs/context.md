# Team context

The source material behind this repo. When a source disagrees with `AGENTS.md`, `AGENTS.md` wins.

| Source                                   | Link                                                                       | What it holds                                                                              |
| ---------------------------------------- | -------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| Notion: "winning idea"                   | <https://app.notion.com/p/winning-idea-42bfa1fc3ed680bea2fbd1dbb1a393ce>   | The full briefing (in Italian): product phases, judges, Q&A answers, timeline, data schema |
| Granola: "Hackathon" (2026-12-03, 10:38) | <https://notes.granola.ai/t/7289e0b7-4dcf-4533-a258-410548d791ec-008umkv4> | The four workstreams, the variation axes, the 70% → 40% → 75% story, the four-way split    |
| Granola: brainstorm (2026-12-02, 18:20)  | <https://notes.granola.ai/d/not_k5h2ir2humigsg>                            | The ideas we dropped and why (pricing lab, token arbitrage, fine-tuning on demand)         |

## Where the Notion brief is out of date

| The brief says                               | We do                                                            |
| -------------------------------------------- | ---------------------------------------------------------------- |
| "Boat: leave it alone"                       | Boat runs the buyer agents, one sandbox per agent                |
| Backend in Python 3.12 with FastAPI          | TypeScript everywhere. Python only with uv, and only when needed |
| Keenable Time Machine parameter `query_time` | The current docs use `as_of`. Check the doc before you code.     |
| Fixed module list (`recon/`, `offers/`, ...) | The four workstream folders in `AGENTS.md`                       |
| Shadow offers at competitor prices           | Agents find real competitors with web search                     |
| Adaptive allocation inside a run             | Prices fixed per variant before the run, random assignment       |
| Keenable inside the agent loop               | Keenable feeds the competitor history only, outside the loop     |

## Decisions from the meetings

- The pitch is Sim2Real: your customers are agents, the simulated buyers are agents, so the result
  holds in production.
- The goal is the right price for the product, not more sales. Keep it away from B2B sales tooling.
- Prices are fixed per variant before a run and agents are assigned at random. The best price comes
  from sampling volume and optimising across experiments.
- Variation across agents comes from personas, master prompt paraphrases, budget and the model.
- The competitor history is qualitative too: launches, new models, viral moments, SEO spikes. It
  explains results after a run and never reaches the agents.
- The target product is not decided. A generative AI service (images, video, audio) is the favourite,
  because it has many real competitors.
- Cheap explorer agents run on open-weight models on Verda.
- The overnight UI mock was rejected. It looked like CAD software.

## The work split (11:25)

1. `mock/`: build the target product, sell it through Creem test mode, prove one agent can buy it.
2. `swarm/`: buyer agents on Boat with web search and no hint about the target.
3. `market/`: the competitor history database, built with Keenable.
4. `dashboard/`: the demo, with findings, data, analytics and correlation.

## Open actions from the meetings

- Email Keenable to turn on Time Machine (history). It is Early Access and needs a licence.
- Name an owner for each workstream (`CONTRIBUTING.md`).
- Choose the target product.
- Write the master prompt for the buyer agents.
- Start the demo video once the first end-to-end run works.
