# Product

## The problem

When you sell to a human, you get one try. You quote a price and they say yes or no. You never learn
whether a lower price would have closed, or a higher one too. Each wrong guess costs customers and
weeks, and the competitors move in the meantime.

Now agents buy on behalf of people and companies: APIs, datasets, developer tools, MCP servers.
Keenable, a sponsor in the room, already sells to agents. Surveys and A/B tests assume a human
buyer. An agent decides in seconds, from a budget, spend rules and the alternatives in front of it.

## The idea

An agent buyer is a buyer you can copy. Shadow Market sends many buyer agents through your real
checkout and your competitors' real prices. It changes one thing at a time and watches what they do.

With human customers, a simulated buyer is a proxy. With agent customers, it is the same kind of
model that will buy in production, paying through the same Creem checkout. That is the Sim2Real
claim: zero gap from simulation to production.

## How it works

1. **Input.** The seller describes the product, its marginal cost per unit, and one or more personas.
2. **Market memory (Keenable).** Search finds competitors. Fetch reads their pricing pages into rows.
   Time Machine reads the pages as they were in past months. Monitors report changes as they happen.
   Signals that are not prices count too: launches, new models, viral campaigns, SEO spikes.
3. **Offer grid (Creem).** Each pricing model (credits, monthly subscription, one-time) at each price
   becomes a real Creem test product. Each competitor plan becomes a shadow offer at its real price.
4. **Arena (Boat, Verda).** Each buyer agent runs in its own Boat sandbox on an open-weight model. It
   gets a mission, a budget and a paraphrase of the master prompt. It buys our offer, buys a
   competitor, does the job itself with Keenable, or walks away. Time runs over a simulated month,
   so renewals, cancellations and top-ups count.
5. **Optimiser.** Conversion, revenue and margin per variant, with bootstrap intervals. Adaptive
   allocation moves agents to the promising variants. Robustness checks vary the persona wording,
   the budget and the model, and report how often the ranking holds.
6. **Human in the loop.** The seller reads the result per persona, scrolls the market through time,
   reads why agents said no, and approves the price. The approved variant becomes the live Creem
   product.
7. **Autopilot.** When a Keenable monitor reports a competitor change, the affected part of the
   simulation runs again and proposes a new price.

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
