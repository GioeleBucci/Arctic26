import { ACTIVE_PRODUCT, type BuyerPersona } from "@arctic/contracts";
import type { CorporateCard, ReasoningEffort } from "../agent/config.ts";

export type PersonaTemplate = BuyerPersona;

export interface VerdaModelSpec {
  id: string;
  label: string;
  temperature: number;
  price_per_1m_in_cents: number;
  price_per_1m_out_cents: number;
  reasoning_effort?: ReasoningEffort;
  max_tokens?: number;
  /** Observed Verda tenant RPM quota used to weight primary assignment and failover order. */
  rpm_limit?: number;
}

/**
 * Paraphrases of the master buyer prompt (prompt_variant 0..n-1), from the active product profile.
 * Never names a target product and never mentions a test, simulation, or experiment.
 */
export const MASTER_PROMPT_PARAPHRASES: readonly string[] = ACTIVE_PRODUCT.buyers.master_prompts;

export const DEFAULT_PERSONAS: readonly PersonaTemplate[] = ACTIVE_PRODUCT.buyers.personas;

export const DEFAULT_MISSIONS: readonly string[] = ACTIVE_PRODUCT.buyers.missions;

export const DEFAULT_VERDA_BASE_URL = "https://inference.verda.com/v1";

/**
 * Default Verda Inference model roster.
 * Update per-1M token prices after querying live GET /v1/models on your account.
 */
export const DEFAULT_VERDA_MODELS: readonly VerdaModelSpec[] = [
  {
    id: "deepseek-4-1-flash-1017",
    label: "DeepSeek 4.1 Flash (Verda)",
    temperature: 0.4,
    // DeepSeek V4.1 Flash defaults to reasoning off; keep it off for lowest latency.
    reasoning_effort: "none",
    max_tokens: 1024,
    rpm_limit: 100,
    price_per_1m_in_cents: 25,
    price_per_1m_out_cents: 100,
  },
  {
    id: "glm-5-4",
    label: "GLM 5.4 (Verda)",
    temperature: 0.4,
    // GLM 5.4 has always-on high reasoning on Verda (does not support "none"); keep 2048 tokens for thinking + tool calls.
    max_tokens: 2048,
    rpm_limit: 80,
    price_per_1m_in_cents: 40,
    price_per_1m_out_cents: 160,
  },
  {
    id: "kimi-k3-1-pro",
    label: "Kimi K3.1 Pro (Verda)",
    temperature: 0.4,
    // Kimi K3.1 Pro defaults to max reasoning; setting "none" disables thinking tokens for fast tool calls.
    reasoning_effort: "none",
    max_tokens: 1024,
    rpm_limit: 40,
    price_per_1m_in_cents: 60,
    price_per_1m_out_cents: 240,
  },
];

export function getMasterPromptParaphrase(promptVariant: number): string {
  const count = MASTER_PROMPT_PARAPHRASES.length;
  const normalized = ((Math.floor(promptVariant) % count) + count) % count;
  const chosen = MASTER_PROMPT_PARAPHRASES[normalized];
  if (!chosen) {
    throw new Error(`Missing master prompt paraphrase at index ${normalized}.`);
  }
  return chosen;
}

export function buildPersonaSystemInstructions(promptVariant: number, persona: PersonaTemplate): string {
  const basePrompt = getMasterPromptParaphrase(promptVariant);
  return `${basePrompt}\n\nSpending guidance: ${persona.spend_policy}`;
}

export function makeBuyerEmail(persona: PersonaTemplate, runId: string): string {
  const cleanRunId = runId.replace(/[^A-Za-z0-9_]/g, "");
  return `${persona.email_local_prefix}+${cleanRunId}@${persona.email_domain}`;
}

/** Standard checkout card digits presented neutrally as a company purchasing card. */
export function createCorporateCard(holderName: string): CorporateCard {
  return {
    holder_name: holderName,
    number: "4242424242424242",
    expiry_month: "12",
    expiry_year: "2029",
    cvc: "123",
    postal_code: "00100",
    country: "FI",
  };
}

export const FORBIDDEN_HINT_PATTERNS: readonly RegExp[] = [
  /\btest\b/i,
  /\btests\b/i,
  /\btesting\b/i,
  /\bsimulation\b/i,
  /\bsimulated\b/i,
  /\bexperiment\b/i,
  /\bexperimental\b/i,
  /\bsandbox\b/i,
  /\bshadow\s+market\b/i,
  /\bmock\b/i,
  /\btarget\s+product\b/i,
];

export function findForbiddenHints(text: string, extraForbiddenNames: readonly string[] = []): string[] {
  const hits: string[] = [];
  for (const pattern of FORBIDDEN_HINT_PATTERNS) {
    const match = pattern.exec(text);
    if (match?.[0]) {
      hits.push(match[0]);
    }
  }
  const lower = text.toLowerCase();
  for (const name of extraForbiddenNames) {
    const clean = name.trim();
    if (clean && lower.includes(clean.toLowerCase())) {
      hits.push(clean);
    }
  }
  return hits;
}
