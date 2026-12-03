# 0002: The dashboard runs on one Cloudflare Worker with D1

Date: 2026-12-03. Status: accepted.

## Context

The demo must be live at a public URL and must update on every push. It needs a small API and a
database that the market workstream can also fill.

## Decision

- One Worker serves the Vite build as static assets and answers `/api/*`. We use Workers static
  assets, not Cloudflare Pages.
- The Cloudflare Vite plugin runs the Worker and a local D1 inside `vite dev`.
- D1 database `arctic26` is bound as `DB`. Its migrations live in `db/migrations/`. The mock Worker binds the same database.
- GitHub Actions deploys on push to `main` with a scoped API token. No access gate, no Zero Trust.

## Consequences

- One deploy covers the app, the API and the migrations.
- The URL is public. Nothing secret may be served from it.
- Market tables share the database with a `market_` prefix.
