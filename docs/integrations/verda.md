# Verda

Verda serves the open-weight models under the buyer agents. Low cost per agent is the reason, and we
show it with numbers. Verda also has a side challenge: run on Verda and write up how we went from idea
to prototype (`docs/journey.md`).

## Links

| What                    | Where                                                                   |
| ----------------------- | ----------------------------------------------------------------------- |
| Docs index              | <https://docs.verda.com/llms.txt>                                       |
| Inference quickstart    | <https://docs.verda.com/inference/quickstart/index.md>                  |
| Models                  | <https://docs.verda.com/inference/models/index.md>                      |
| OpenAI compatibility    | <https://docs.verda.com/inference/openai-compatibility/index.md>        |
| Anthropic compatibility | <https://docs.verda.com/inference/anthropic-compatibility/index.md>     |
| Rate limits             | <https://docs.verda.com/inference/rate-limits/index.md>                 |
| Redeem credits          | <https://docs.verda.com/account/billing/how-to-redeem-credits/index.md> |

The credit code for the event is in the Notion brief (`docs/context.md`). Do not commit it.

## Facts to rely on

- Inference is OpenAI-compatible. Point an OpenAI client at `VERDA_BASE_URL` with `VERDA_API_KEY`.
- Check that the chosen model supports tool calling before you build the agent loop on it.
- Run the same scenarios on more than one model family. Customers do not all use one model.

## Status

Verified live against `https://inference.verda.com/v1`:

- Live `GET /v1/models` and `/v1/chat/completions` headers confirmed the three Verda Inference models and independent per-model tenant RPM buckets: `deepseek-4-1-flash-1017` (100 RPM, 3M TPM, `reasoning_effort: "none"`), `glm-5-4` (80 RPM, 3M TPM, always-on `high` reasoning), and `kimi-k3-1-pro` (40 RPM, 3M TPM, `reasoning_effort: "none"`) — 220 RPM combined.
- Tuned `DEFAULT_VERDA_MODELS` and `runner.ts` for minimum latency: disabled thinking (`reasoning_effort: "none"`, `max_tokens: 1024`) on DeepSeek and Kimi, echoed `reasoning_content` back for GLM 5.4 multi-turn tool calls, kept prompt history append-only so Verda's 2-hour KV prompt cache stays hot across turns, and tightened launch wave staggering.
- Upgraded `VerdaLlmClient` in `swarm/src/agent/llm.ts` (`n: 1`, `max_tokens: 2048` default, top-level parameters only, seeded calls, per-model integer `cost_cents` tracking) with `x-ratelimit-reset-*` and JSON `retry_after_s` parsing (up to 65s), proactive `x-ratelimit-remaining-requests` pacing, randomized jitter, and automatic cross-model failover across sibling Verda models on HTTP 429.
- Updated `planAgentAssignments` (`swarm/src/orchestrator/scheduler.ts`) and `dashboard/src/App.tsx` to distribute batches weighted by RPM across all available Verda models with launch staggering and fallback pools.
- Added the post-run Pricing Decision Agent (`dashboard/worker/pricingAgent.ts`) on `arctic26-dashboard` using `deepseek-4-1-flash-1017` on Verda (`VERDA_API_KEY` synced from GitHub Secrets by `.github/workflows/deploy-dashboard.yml`). It invokes Creem active-price and apply-price hooks via tool calls after the swarm run and Keenable market enrichment.
