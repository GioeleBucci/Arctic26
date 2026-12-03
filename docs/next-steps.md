# Next steps

In order. The first block decides the architecture, so do it before any module work.

## Feasibility checks (30 minutes)

1. **Creem.** Create a test product, open a checkout, pay it in a browser with the test card, receive
   the webhook. If the browser payment fails, fall back: buy a credit pack once, then spend credits
   only through the API.
2. **Keenable.** Fetch one pricing page with a prompt, create a page monitor and fire it, ask for
   Time Machine access.
3. **Boat.** Fork one sandbox from a snapshot, run one command, delete it.
4. **Verda.** One tool call round trip on two models.

Write each result in the **Status** section of the integration doc.

## Then

1. Name the owner of each vertical in `CONTRIBUTING.md`.
2. Write the zod types in `packages/core`: persona, offer, variant, agent run, decision, market event.
3. Write the master prompt and its paraphrase step.
4. One agent, one mission, one real Creem purchase in the event log.
5. Scale to 30-50 agents. First results table.
6. Run the big simulation, save it, and run the robustness checks.
7. 16:30: feature freeze. README, journey doc, video.
