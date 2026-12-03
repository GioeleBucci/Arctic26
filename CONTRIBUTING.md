# Contributing

This guide is for the four of us and for the coding agents that work for us. `AGENTS.md` holds the
rules. This file holds the workflow.

## First run

1. Install mise: `curl https://mise.run | sh`, then activate it in your shell
   (<https://mise.jdx.dev/getting-started.html>).
2. In the repo, run `mise trust` and `mise install`.
3. Run `mise run setup`. It installs the dependencies, turns on the git hooks and creates `.env`.
4. Fill in `.env` with the keys you have. Ask in the team chat for the others. Never paste a key in
   a commit, an issue or a PR.
5. Open the repo in Cursor. The project hooks in `.cursor/hooks.json` and the MCP servers in
   `.cursor/mcp.json` load by themselves. Check them in Cursor Settings > Hooks and > MCP.

## Who owns what

One owner per workstream (see `AGENTS.md`). Ask the owner before you change their folder.

| Workstream                                  | Owner   | Folder       | Skill             |
| ------------------------------------------- | ------- | ------------ | ----------------- |
| 1. Target product and Creem checkout        | Filippo | `mock/`      | `mock-creem`      |
| 2. Buyer swarm on Boat, and the experiments | TBD     | `swarm/`     | `swarm-boat`      |
| 3. Competitor history database              | TBD     | `market/`    | `market-keenable` |
| 4. Dashboard and demo                       | TBD     | `dashboard/` | `dashboard-demo`  |

`packages/contracts` is shared. Change it with the `change-a-contract` skill and tell the team.

Each workstream picks its own framework, libraries and storage inside its folder. Record a choice
that others must know in `docs/decisions/`.

## Branches and pushes

Today we work on `main` to move fast.

1. Pull before you start: `git pull --rebase`.
2. Make small commits that each leave `mise run check` green.
3. Pull again with `--rebase`, run `mise run check`, then push.
4. Never force push. The Cursor hook blocks it.
5. For a risky change, use a short branch (`<workstream>/<topic>`) and merge it within the hour.

## Commits

- Title: imperative, 72 characters or fewer, with the workstream folder as a prefix. Example:
  `swarm: add the persona paraphrase step`.
- Body: why the change exists, and what a reviewer must know. No file-by-file list.

## Before you push

- `mise run check` passes.
- The docs for what you changed are up to date (see "Documentation rules" in `AGENTS.md`).
- Any number shown in the UI comes from a real run, or the UI says that it comes from a fixture.
- No secret is in the diff: `git diff --cached | grep -iE 'creem_test_|api[_-]?key'`.

## Python

Use Python only when TypeScript cannot do the job. Put it in its own folder with uv:

```bash
uv init --package packages/<name>
cd packages/<name>
uv add <dependency>
uv run <command>
```

Commit `pyproject.toml` and `uv.lock`. Run one-off tools with `uvx <tool>`.

## Working with coding agents

- Point the agent at `AGENTS.md` and at the integration doc for the sponsor it will touch.
- Tell it to read the sponsor `llms.txt` or MCP server before it writes a client.
- Review what it ran. The hooks block the worst mistakes, not all of them.
- Paste the shared Granola notes (`docs/context.md`) when the agent needs the team's reasoning.
