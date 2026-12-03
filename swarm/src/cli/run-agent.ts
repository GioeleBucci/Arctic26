import { pathToFileURL } from "node:url";
import type { AgentRunConfig } from "../agent/config.ts";
import { runBuyerAgent } from "../agent/runner.ts";
import { makeContractId } from "../orchestrator/prng.ts";
import {
  buildPersonaSystemInstructions,
  createCorporateCard,
  DEFAULT_MISSIONS,
  DEFAULT_PERSONAS,
  DEFAULT_VERDA_BASE_URL,
  DEFAULT_VERDA_MODELS,
  makeBuyerEmail,
} from "../orchestrator/prompts.ts";
import { validateAgentRun } from "../orchestrator/validate.ts";

function getFlag(args: string[], flag: string): string | undefined {
  const idx = args.indexOf(flag);
  if (idx === -1) return undefined;
  return args[idx + 1];
}

function parseIntFlag(raw: string | undefined, fallback: number, name: string): number {
  if (raw === undefined) return fallback;
  if (!/^-?\d+$/.test(raw.trim())) {
    throw new Error(`Invalid integer for ${name}: '${raw}'.`);
  }
  return Number.parseInt(raw.trim(), 10);
}

async function main(): Promise<void> {
  const apiKey = process.env.VERDA_API_KEY;
  if (!apiKey) {
    console.error("Missing VERDA_API_KEY in environment. Add VERDA_API_KEY to .env.");
    process.exitCode = 1;
    return;
  }

  const args = process.argv.slice(2);
  const modelId = getFlag(args, "--model") ?? DEFAULT_VERDA_MODELS[0]?.id ?? "kimi-k3-1-pro";
  const modelSpec = DEFAULT_VERDA_MODELS.find((m) => m.id === modelId) ?? {
    id: modelId,
    label: modelId,
    temperature: 0.4,
    price_per_1m_in_cents: 50,
    price_per_1m_out_cents: 150,
  };

  const personaId = getFlag(args, "--persona") ?? DEFAULT_PERSONAS[0]?.persona_id ?? "indie_dev";
  const persona = DEFAULT_PERSONAS.find((p) => p.persona_id === personaId) ?? DEFAULT_PERSONAS[0];
  if (!persona) {
    throw new Error("No default personas configured.");
  }

  const budgetCents = parseIntFlag(getFlag(args, "--budget-cents"), persona.budget_cents, "--budget-cents");
  const promptVariant = parseIntFlag(getFlag(args, "--prompt-variant"), 0, "--prompt-variant");
  const seed = parseIntFlag(getFlag(args, "--seed"), 42, "--seed");
  const maxSteps = parseIntFlag(getFlag(args, "--max-steps"), 10, "--max-steps");
  const mission = getFlag(args, "--mission") ?? DEFAULT_MISSIONS[0] ?? "Find an image generation service.";
  const headless = !args.includes("--headful");
  const targetOriginRaw = getFlag(args, "--target-origin");
  const targetOrigin = targetOriginRaw ? new URL(targetOriginRaw).origin : undefined;

  const runId = makeContractId("run", `local${Date.now().toString(36)}`);
  const experimentId = "exp_local1";
  const variantId = "var_local1";

  const config: AgentRunConfig = {
    run_id: runId,
    experiment_id: experimentId,
    variant_id: variantId,
    seed,
    llm: {
      model: modelSpec.id,
      base_url: process.env.VERDA_BASE_URL ?? DEFAULT_VERDA_BASE_URL,
      temperature: modelSpec.temperature,
      price_per_1m_in_cents: modelSpec.price_per_1m_in_cents,
      price_per_1m_out_cents: modelSpec.price_per_1m_out_cents,
    },
    persona: {
      persona_id: persona.persona_id,
      persona_label: persona.persona_label,
      prompt_variant: promptVariant,
      budget_cents: budgetCents,
      currency: persona.currency,
      system_instructions: buildPersonaSystemInstructions(promptVariant, persona),
      buyer_name: persona.buyer_name,
      buyer_email: makeBuyerEmail(persona, runId),
      corporate_card: createCorporateCard(persona.buyer_name),
    },
    mission,
    browser: {
      headless,
      extra_headers_by_origin: targetOrigin
        ? { [targetOrigin]: { "X-Pricing-Variant": variantId, "X-Run-Id": runId } }
        : undefined,
    },
    max_steps: maxSteps,
    timeout_ms: 240_000,
    target_matcher: targetOrigin ? { origins: [targetOrigin] } : undefined,
  };

  console.log(`Running local buyer agent ${runId} with model ${modelSpec.id}...`);
  const output = await runBuyerAgent(config, { apiKey });
  const validatedRun = validateAgentRun(output.run);
  console.log(JSON.stringify(validatedRun, null, 2));
}

const isMain = process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  await main();
}
