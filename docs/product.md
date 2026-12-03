# Product

## The problem

Your next customers are AI agents. They already buy APIs, datasets, developer tools, generated
images and MCP servers on behalf of people and companies. Keenable, a sponsor in the room, already
sells to agents. An agent decides in seconds, from its budget, its spend rules and what web search
shows it.

You get one try at a price. You never learn whether a lower price would have won the agent, or a
higher one too. Each wrong guess costs sales and weeks, and the competitors move in the meantime.

## The idea

An agent buyer is a buyer you can copy. Send a swarm of buyer agents at your product before the real
ones arrive, and watch what they choose.

With human customers, a simulated buyer is a proxy. Your customers are agents, so the simulated buyer
is the same kind of agent that will buy from you, paying through the same Creem checkout. That is the
Sim2Real claim: zero gap from simulation to production. You optimise for the moment real agents come
to buy.

## How it works

1. **Target product (`mock/`).** The product on sale, with one Creem test product per variant.
2. **Experiment (`swarm/`).** A few variants, each one pricing model at one price, fixed before the
   run. Each agent lands on one variant at random. Prices are never tailored to an agent.
3. **Swarm (`swarm/`, Boat, Verda).** Each buyer agent runs in its own Boat sandbox. It gets a
   mission, a persona, a budget, a paraphrase of the master prompt and web search. Nobody tells it
   about the target or about the test. It finds the options, compares them, and buys or walks away.
4. **Sampling and optimisation.** Many agents per variant give conversion, revenue and margin with
   intervals. The results set the variants of the next experiment, and Creem prices change between
   experiments. Spread in persona, wording, budget and model shows whether the ranking holds.
5. **Competitor history (`market/`, Keenable).** Prices and plans, plus launches, new models,
   campaigns and viral moments, each with its date. It stays out of the pricing loop. It explains the
   results afterwards.
6. **Dashboard (`dashboard/`).** The findings per variant and per persona, the agents' reasons, and
   agent behaviour over time next to the competitor history on the same time axis.

## Who pays, and how

- Sellers whose customers are agents. Creem merchants are the natural channel.
- Simulation credits (a pack of agent missions) and an Autopilot subscription, both sold through
  Creem.
- We price Shadow Market with Shadow Market, and a judge can buy it with a real Creem checkout.
- Every new model release changes how agents buy, so sellers test again. That makes revenue recur.
- The moat is the dataset: how agents buy, by model, pricing structure and category.

## Questions the judges will ask

| Question                                       | Answer                                                                                                           |
| ---------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| Is the top price not just the budget you gave? | No. The agent has real alternatives. The main result is relative (model against model) and holds across budgets. |
| Is it a prompt artefact?                       | We run 5 paraphrases of each persona and report how often the ranking holds. Measure it, show the number.        |
| Do agents buy today?                           | Yes. Keenable sells to agents today. The market is early, which is when a test tool matters.                     |
| Why not a normal A/B test in production?       | It costs real customers and weeks of traffic. We answer in minutes, before launch, and again for each new model. |
| Do agents notice the test?                     | The prompt never says so, and we count how often a trace mentions a test. Show the number.                       |
| What does a run cost?                          | Measure the cost per agent mission (inference, Keenable, Boat) and put it on a slide.                            |
