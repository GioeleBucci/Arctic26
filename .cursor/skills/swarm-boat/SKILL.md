---
name: swarm-boat
description: Guides work in swarm/, the buyer agents that run in parallel Boat sandboxes with web search, and the experiments that assign them to fixed-price variants. Use when writing the master prompt, personas or missions, the agent loop and its tools, the Boat runner, experiment design, or AgentRun records.
---

# Buyer swarm on Boat

Read `swarm/AGENTS.md` for the scope. Read `docs/integrations/boat.md` and
`docs/integrations/verda.md` for the links and the facts.

## Before you write Boat code

Read the current Boat docs, not your memory: <https://docs.boat.dev/llms.txt>, or the `boat-docs` MCP
server. Run `boat limits` for the real start limits. Never quote prices or limits from memory.

## How an experiment works

- Each `Variant` has its price and pricing model set before the run. It does not change during the run.
- Each agent lands on one variant at random. The price is never tailored to an agent.
- The best price comes from volume: sample many agents across the variants, read the results, and set
  the variants of the next experiment from them (`parent_experiment_id`).
- The way variants are chosen between experiments is open. Record the method in the experiment
  `notes`.

## The prompt rules

- The agent gets a mission, a persona, a budget and tools. Nothing else.
- The prompt never names the target product and never says "test", "simulation" or "experiment".
- Each agent gets a paraphrase of the master prompt (`prompt_variant`), so one wording cannot bias
  the result.
- After each run, set `mentions_test` from the trace. The demo shows how often it is true.

## Workflow

1. One agent, locally, one mission. Write the `AgentRun`.
2. The same agent in one Boat sandbox. Delete the sandbox after, also on failure.
3. A saved snapshot, then N forks in parallel below the per-minute start limit.
4. A full experiment with three or more variants. Hand the runs to the dashboard.

## Checklist

- [ ] Every sandbox is deleted at the end of its run.
- [ ] Keys go in as per-command env, never into a saved snapshot.
- [ ] Every run has a seed, a persona, a prompt variant and a model.
- [ ] Each `AgentRun` parses with the contract schema.
