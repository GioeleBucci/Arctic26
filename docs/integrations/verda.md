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

- Live `GET /v1/models` confirmed active models: `deepseek-4-1-flash-1017`, `glm-5-4`, and `kimi-k3-1-pro`.
- Implemented the OpenAI-compatible Verda Inference client in `swarm/src/agent/llm.ts` (`n: 1`,
  top-level parameters only, seeded calls, integer `cost_cents` tracking).

**Next step:** run live buyer agents across multiple Verda model families and record real token and
cost metrics per run.
