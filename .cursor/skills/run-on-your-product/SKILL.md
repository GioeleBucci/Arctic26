---
name: run-on-your-product
description: Sets up Calibre (this repository) to find the right price of the user's own product with a swarm of AI buyer agents. Interviews the user about the product, buyers and plans, collects the API keys, researches competitors with Keenable, writes a product profile, deploys the storefront, live rooms and swarm to the user's Cloudflare account, and runs the dashboard locally. Use when the user wants to price, benchmark or "run Calibre on" their own product, or arrived from the "Run on your product" button.
---

# Run Calibre on your product

Calibre sends AI buyer agents to shop for a product the way real agents will: they search the web with
Keenable, compare the product with its competitors, and pay through a Creem test checkout. Each agent
sees one fixed price. Many agents over a few prices show which price and pricing model agents choose.

Today the repository is set up for LumenFrame, a made-up image API. Your job is to set it up the same
way for the user's product. Read the root `AGENTS.md` first; its rules apply.

## What you build

| Piece | Where it runs | What changes for the new product |
| --- | --- | --- |
| Product profile `profiles/<slug>/` | In the repo | Everything product-specific: name, unit, buyer prompts, missions, prices to test, storefront copy, dashboard axes, competitors |
| Storefront (`mock/`) | User's Cloudflare | Renders from the profile. Agents shop and pay here; Creem's webhook lands here |
| Live rooms (`realtime/`) | User's Cloudflare | Nothing. Agents post their live state here |
| Swarm (`swarm/`) | User's Cloudflare | Nothing. Starts the Boat VMs; Boat calls it back when a run ends |
| Dashboard (`dashboard/`) and market (`market/`) | This machine | Nothing. They read the deployed D1 and call the deployed Workers through wrangler remote bindings |

The LumenFrame profile stays in the repo untouched. You add a new profile and point `profiles/active.ts`
at it.

## Rules

- Keys live in `.env` and in Wrangler secrets only. Never print, log, paste or commit a key or a Creem
  claim token. Pipe secrets into `wrangler secret put` from stdin.
- Creem test mode only: `https://test-api.creem.io` and `creem_test_` keys.
- Keenable is required. The agents search the web through it, and the competitor history comes from it.
- Buyer prompts and missions never name the product and never say test, simulation, experiment, mock
  or sandbox. `mise run check` fails if they do.
- Ask the user only for what you cannot find. Batch your questions in one message.

## 1. Interview the user

Ask in one message (use your multiple-choice question tool when you have one):

1. **The product.** Name, public website, what it does in one sentence, and what one unit of it is
   (an API call, a seat, an image, an audio minute). The currency it charges in.
2. **The buyers.** Who buys it, for what job, with what budget. Three to five kinds of buyer is enough.
   If the user does not know, propose personas from the website and ask them to confirm.
3. **The plans.** Current plans and prices, or "find them for me". If they ask you to find them, read the
   pricing page with Keenable Fetch and propose three or four plans around the competitors' prices.
4. **The price hook (optional).** A URL of theirs that should receive the winning price as JSON.

Then ask for the keys in step 2 in the same message.

## 2. Collect the keys

Write each key into `.env` (copy `.env.example` if `.env` is missing). Check that each one is set without
printing it.

| Key | Where it comes from | Used for |
| --- | --- | --- |
| `VERDA_API_KEY` | <https://verda.com>, Inference, API keys | The buyer agents, their judge and the pricing agent (`VERDA_BASE_URL=https://inference.verda.com/v1`) |
| `BOAT_API_KEY` | <https://boat.dev>, API keys | One Ubuntu sandbox per buyer agent |
| `KEENABLE_API_KEY` | <https://keenable.ai>, dashboard | Competitor search, pricing pages, history |
| `CREEM_API_KEY` | Creem test mode, Developers, API keys | The Creem store that sells the plans. Must start with `creem_test_` |
| Cloudflare login | `pnpm --filter @arctic/mock exec wrangler login` | Deploying three Workers and one D1 database (free plan works) |

No Creem account? Create a test store with one call and keep the answer private:

```bash
mkdir -p .secrets && curl -s -X POST https://test-api.creem.io/v1/sandboxes \
  -H "User-Agent: calibre-setup/1.0" > .secrets/creem-sandbox.json && chmod 600 .secrets/creem-sandbox.json
```

Put its `apiKey` into `CREEM_API_KEY`. Tell the user that the file holds a claim token, and that they
keep the store by claiming it at <https://creem.io/claim> within 7 days.

## 3. Research the competitors with Keenable

Use the `keenable` MCP server in `.cursor/mcp.json`, or the API (<https://docs.keenable.ai/llms.txt>).

1. Search for the category and its pricing, for example "speech to text API pricing".
2. Pick three to six real competitors that an agent would also find. Note each homepage and pricing URL.
3. Fetch each pricing page and write down the price per unit and the usual pack or plan size.
4. If the user asked you to find their plans, fetch their pricing page too.

These numbers set the prices you test (step 4) and the dashboard's axes.

## 4. Write the profile

Start from the worked example, a speech-to-text API priced per audio minute:

```bash
cp -r profiles/example-transcription profiles/<slug>
```

The slug is lowercase letters, digits and hyphens, and the folder name must equal `slug`. Edit both files.
The schemas, with every field described, are in `packages/contracts/src/profile.ts`.

| Field in `product.json` | What it drives |
| --- | --- |
| `product` | Name, storefront URL (fill in after step 5), category, unit words, currency |
| `search_listing` | The search result that lists the storefront when an agent's own query matches `intent_keywords`. Write it like any other search result |
| `buyers.master_prompts` | Three to five paraphrases of the buyer's job. Generic: they never name the product |
| `buyers.personas` | Who each agent works for, its budget in cents and its spending rules. Use `.example` email domains |
| `buyers.missions` | Concrete tasks the product could do. Agents get one at random |
| `offer.variants` | The fixed prices to test, one per pricing model. Creem needs at least 100 cents. Leave out `id` and `creem_product_id`: the storefront creates the Creem products |
| `offer.price_hook_url` | The user's URL from step 1, or `null` |
| `storefront` | `template: "generic"`, the headline, features, typical jobs with their unit counts, FAQ, and what the buyer gets once paid |
| `display` | The dashboard map. Prices are in milli units (1/1000 of the currency: 15 means $0.015). Make `price_axis` span the competitors' prices per unit with some margin; set `units_axis.center` to a typical pack size, and the start offer near the middle |

`market.json` holds the competitors from step 3 (ids `cmp_<name>`, `logo: null` unless you add a file
under `dashboard/public/logos/`), two or three Keenable search queries about them, the pricing prompt, the
discovery query with `{name}`, and `target_tokens` (the product name in lowercase). Its `category` must
equal the product's.

Point both switches at the new folder:

```ts
// profiles/active.ts
import product from "./<slug>/product.json" with { type: "json" };
// profiles/active-market.ts
import market from "./<slug>/market.json" with { type: "json" };
```

Run `mise run check`. The profile tests reject hint words, a product name inside a prompt, a mismatched
category and an unordered axis. Tests that pin the LumenFrame demo skip themselves under another profile.

## 5. Deploy the storefront, live rooms and swarm

Do every step from the repo root unless it says otherwise. `W` stands for a workstream's wrangler, for
example `pnpm --filter @arctic/mock exec wrangler`.

1. Find the account id with `W whoami`. Create the database with `W d1 create arctic26` (keep the name;
   only the id changes).
2. In `mock/`, `realtime/`, `swarm/`, `market/` and `dashboard/` `wrangler.jsonc`, set `account_id` to the
   user's account and the D1 `database_id` to the new id. Keep the Worker names: the service bindings use
   them, and names are per account.
3. In `swarm/wrangler.jsonc`, set `"workers_dev": true`. Fill its `vars` after the first deploy (step 6).
4. In `dashboard/wrangler.jsonc` and `market/wrangler.jsonc`, add `"remote": true` to the D1 binding. In
   `dashboard/wrangler.jsonc`, add it to the three service bindings too.
5. Apply the migrations: `pnpm --filter @arctic/mock exec wrangler d1 migrations apply arctic26 --remote`.
6. Generate two shared secrets once and keep them in `.env` (`MOCK_ADMIN_KEY` and `REALTIME_INGEST_KEY`,
   each `openssl rand -hex 32`).
7. Set secrets, from stdin: storefront (`mock`): `CREEM_API_KEY`, `MOCK_ADMIN_KEY`. Live rooms
   (`realtime`): `REALTIME_INGEST_KEY`. Swarm: `VERDA_API_KEY`, `BOAT_API_KEY`, `MOCK_ADMIN_KEY`,
   `REALTIME_INGEST_KEY`.
8. Deploy: `pnpm --filter @arctic/realtime run deploy`, `pnpm --filter @arctic/mock run deploy`,
   `pnpm --filter @arctic/swarm run build && pnpm --filter @arctic/swarm run deploy`. Note the three
   `workers.dev` URLs.
9. Put the URLs where they belong: `product.url` in the profile is the storefront URL. In
   `swarm/wrangler.jsonc` `vars`, set `MOCK_API_URL` (storefront), `REALTIME_URL` (live rooms) and
   `SWARM_PUBLIC_URL` (the swarm itself, so Boat VMs can call it back). Redeploy the swarm.

The GitHub deploy workflows in `.github/workflows/` deploy to the original team account. Leave them alone
unless the user asks you to move CI to their account.

## 6. Connect Creem

Register the storefront's webhook through the API. The answer carries the signing secret, once:

```bash
curl -s -X POST https://test-api.creem.io/v1/webhooks \
  -H "x-api-key: $CREEM_API_KEY" -H "Content-Type: application/json" \
  -d '{"url":"<storefront>/api/webhooks/creem","name":"Calibre storefront","events":[]}'
```

Store the `secret` as `CREEM_WEBHOOK_SECRET` in `.env` and as a storefront secret, without printing it.
Then `<storefront>/api/health` must show `creem_configured: true` and `creem_webhook_configured: true`.
Open `/`, `/pricing` and `/llms.txt` and check that they describe the product, show a price, and never
mention a test. The storefront creates one Creem product per tested price on the first run.

## 7. Build the buyer image on Boat

Once per account: `node --env-file=.env swarm/src/boat/snapshot.ts --name calibre-buyer-v1`. It takes a
few minutes. Set `BOAT_SNAPSHOT=calibre-buyer-v1` in `.env` and in `swarm/wrangler.jsonc` `vars`, then
redeploy the swarm. Check Boat's limits with `boat limits` before large runs.

## 8. Run the dashboard locally

1. `dashboard/.dev.vars`: `VERDA_API_KEY`, `VERDA_BASE_URL`, `MOCK_ADMIN_KEY`, `REALTIME_URL=<live rooms>`.
2. `dashboard/.env.local`: `VITE_REALTIME_URL=<live rooms>` and `VITE_MARKET_URL=http://127.0.0.1:8703`.
3. `market/.dev.vars`: `KEENABLE_API_KEY`.
4. Start both: `pnpm --parallel --filter @arctic/market --filter @arctic/dashboard run dev`.
5. Fill the competitor history: `curl -X POST http://127.0.0.1:8703/api/sync`.
6. Open <http://localhost:5173>. Start with **1 agent** and watch it end to end: the agent finds the
   storefront, the live view moves, and a paid order appears with a Creem-verified webhook. Then run 25 or
   50 agents.

When a run is confirmed, the dashboard pushes the winning price to Creem and the storefront, and posts it
to `offer.price_hook_url` if the profile has one. The "Recalibrate hourly" toggle needs the dashboard
deployed; on a laptop, start the next run by hand.

## When it does not work

| Symptom | Check |
| --- | --- |
| Agents never find the storefront | `search_listing.intent_keywords` must appear in the agents' own queries. Read a trace in the swarm workbench (`<swarm>/`) and add the words they use |
| The live view stays empty | The live rooms URL in the swarm `vars`, `VITE_REALTIME_URL`, and the same `REALTIME_INGEST_KEY` on swarm and live rooms |
| Runs end in an error right away | `VERDA_API_KEY` and `BOAT_API_KEY` secrets on the swarm, `BOAT_SNAPSHOT`, and `boat limits` |
| Runs never finish | `SWARM_PUBLIC_URL` must be the swarm's own `workers.dev` URL, and the swarm needs `workers_dev: true` |
| Orders stay unverified | The webhook URL and `CREEM_WEBHOOK_SECRET` on the storefront; `<storefront>/api/health` |
| The dashboard shows no competitors | Run the market sync, and check `market.json` `category` equals the product's |
| A price shows as 0 on the map | `display.price_axis` does not cover the tested prices per unit |

## Done when

- [ ] `profiles/<slug>/` exists, both switches point at it, and `mise run check` passes.
- [ ] The storefront, live rooms and swarm run on the user's Cloudflare, and the storefront's health shows
      Creem and its webhook configured.
- [ ] One agent ran end to end with a Creem-verified order on the dashboard.
- [ ] The user has the dashboard URL, the storefront URL, and where their keys and the Creem claim token
      are stored.
