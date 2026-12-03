# 0001: TypeScript, Vite, pnpm and mise. Python only through uv.

Date: 2026-12-03. Status: accepted.

## Context

The Notion brief planned a Python 3.12 and FastAPI backend with a React and Vite frontend. Four people
and their coding agents work in one repo for one day. Two languages double the toolchain, the types
and the review load. Creem, Keenable and Boat all have TypeScript SDKs or plain REST APIs.

## Decision

- One language: TypeScript, strict, ES modules, in a pnpm workspace.
- The web app uses Vite and React.
- mise pins Node, pnpm, Python and uv, and runs every task.
- Python is allowed only when TypeScript cannot do the job. It runs through uv, with a committed
  `uv.lock`.
- Boat runs the buyer agents, in spite of the brief.

## Consequences

- One set of types from `packages/core` covers the API, the agents and the UI.
- A Python-only library means a separate uv project with a small HTTP or CLI boundary.
