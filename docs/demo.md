# Demo and pitch

Round 1 is a 1:30 pitch. The final is 2:30. The submission needs a 2-minute video. Its brief, script and
look live in `pitch/`.

The slide deck is `pitch/ground/slides.html`. Open it in a browser. Arrow keys move, F goes fullscreen.

## How it must feel

- **Real.** Every purchase on screen came through a Creem webhook. If one did not, the UI says so.
- **One story.** Lead with the market share curve, not with the architecture.
- **Calm and readable.** Large numbers, few colours, one screen per idea. Motion only where agents act.
  The overnight mock looked like CAD software. Do not repeat it.
- **Honest about what is live.** The big run is precomputed and saved. About 10 agents run live.
  Say both out loud.
- **A tool for a founder, not a sales dashboard.** The question on screen is "what is my product
  worth?", not "how do I sell more?".

## The story

1. We sell a product. 70% of buyer agents choose us.
2. Next month a competitor launches. Our share drops to 40%.
3. The competitor history shows why: the slider moves to that month, and the launch and its new price
   appear.
4. We read the agents' reasons and run a new experiment with other pricing models.
5. The month after, our share is back at 70-80%. The winning variant is live on Creem.

## Round 1 script (1:30)

| Time      | Beat                                                                                                          |
| --------- | ------------------------------------------------------------------------------------------------------------- |
| 0:00-0:15 | Your next customers are agents. Keenable already sells to them. Test your price on agents before they arrive. |
| 0:15-0:35 | Persona and competitor history: the competitors Keenable found, their prices, the slider through past months. |
| 0:35-1:00 | The live swarm: decisions scroll, Creem webhooks arrive, conversion per variant grows.                        |
| 1:00-1:20 | The main result with its interval and its robustness count. The winning variant goes live on Creem.           |
| 1:20-1:30 | "We priced ourselves this way. You can buy us with Creem."                                                    |

The final adds a live competitor change: a public pricing page that we control (say so), a Keenable
page monitor fired with `trigger()`, a re-run, and a new proposed price.

## What each judge looks for

| Judge            | Show                                                                               |
| ---------------- | ---------------------------------------------------------------------------------- |
| Creem (CTO, Ops) | Products created by the API, real checkouts, webhooks, credits, merchant of record |
| Keenable         | Search, typed fetch, Time Machine and Monitors, all doing real work                |
| Verda            | Open-weight models doing tasks, the cost per agent, the build journey doc          |
| Boat             | One sandbox per agent, real numbers, no tricks in the live run                     |
| Investors        | The data moat and the recurring re-test at each model release                      |
| Everyone         | A one-line pitch that needs no questions                                           |

## Numbers to have ready

Take them from the saved run, not from this file.

- Agents run, missions run, and the cost per mission.
- The winning pricing model and price, with the interval.
- How many of 5 paraphrases keep the same ranking.
- How often agents mentioned a test in their traces.
- Share before and after the competitor event, and after the fix.

## If something fails on stage

| Failure          | Fallback                                                      |
| ---------------- | ------------------------------------------------------------- |
| No network       | Switch to the offline modes and replay the saved run. Say so. |
| Creem rate limit | Fewer live agents. The saved run carries the result.          |
| Boat start limit | Run the live agents locally. Say so.                          |
| Slow model       | Fewer live agents, or a faster Verda model.                   |
