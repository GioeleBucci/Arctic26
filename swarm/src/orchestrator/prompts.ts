import type { CorporateCard, ReasoningEffort } from "../agent/config.ts";

export interface PersonaTemplate {
  persona_id: string;
  persona_label: string;
  budget_cents: number;
  currency: string;
  buyer_name: string;
  email_local_prefix: string;
  email_domain: string;
  spend_policy: string;
}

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
 * Five paraphrases of the master buyer prompt (prompt_variant 0..4).
 * Never names a target product and never mentions a test, simulation, or experiment.
 */
export const MASTER_PROMPT_PARAPHRASES: readonly string[] = [
  "You are an autonomous purchasing assistant acting for your employer. Find a suitable online service for the task, compare real pricing pages on the open web, and buy the option that gives the best fit within your spending cap.",
  "You handle software procurement for your team. Research available web tools for the assignment below, check current prices and billing terms directly on vendor websites, and complete signup for the strongest choice under budget.",
  "Act as a practical buyer solving a real work request. Search the internet for products that handle the job, weigh pricing models such as one-off packs, credits, usage billing, or monthly plans, and purchase the option that makes financial sense.",
  "Your job is to source and pay for the right online tool to finish the task. Gather a few competing options through web search, inspect their pricing details closely, avoid wasteful recurring commitments when unnecessary, and check out if an option clearly fits.",
  "You are buying software on behalf of your business. Look up real vendors online, verify their pricing and included quotas on their websites, and select the best-value provider under your spending cap.",
];

export const DEFAULT_PERSONAS: readonly PersonaTemplate[] = [
  {
    persona_id: "indie_dev",
    persona_label: "Solo developer building one landing page",
    budget_cents: 2000,
    currency: "EUR",
    buyer_name: "Maya Lin",
    email_local_prefix: "maya.lin",
    email_domain: "pinecrest-studio.example",
    spend_policy:
      "You pay out of pocket for a one-off project. You dislike recurring monthly plans unless they are clearly cheaper than one-time packs or credits.",
  },
  {
    persona_id: "startup_founder",
    persona_label: "Seed-stage founder preparing a product launch",
    budget_cents: 3500,
    currency: "EUR",
    buyer_name: "Jonas Berg",
    email_local_prefix: "jonas.berg",
    email_domain: "fjordlabs-ops.example",
    spend_policy:
      "You value fast setup, clear pricing, and predictable spend. You will pay for a monthly plan or credit pack if it gets the launch done today.",
  },
  {
    persona_id: "agency_designer",
    persona_label: "Design studio lead delivering client assets",
    budget_cents: 8000,
    currency: "EUR",
    buyer_name: "Elena Rossi",
    email_local_prefix: "elena.rossi",
    email_domain: "atelier-nord.example",
    spend_policy:
      "You deliver work for multiple clients every month. Reliable volume quotas and clean commercial terms matter more than saving a few euros.",
  },
  {
    persona_id: "bootstrapped_maker",
    persona_label: "Bootstrapped creator on a tight budget",
    budget_cents: 1200,
    currency: "EUR",
    buyer_name: "Samir Patel",
    email_local_prefix: "samir.patel",
    email_domain: "microcraft-hq.example",
    spend_policy:
      "Every euro counts. You strongly prefer small one-time purchases or pay-as-you-go credits, and you always choose the lowest-cost provider that fits your budget.",
  },
  {
    persona_id: "growth_marketer",
    persona_label: "Marketing lead running seasonal campaigns",
    budget_cents: 5000,
    currency: "EUR",
    buyer_name: "Claire Novak",
    email_local_prefix: "claire.novak",
    email_domain: "brightpath-media.example",
    spend_policy:
      "You need quick turnaround and enough quota for several iterations. You compare per-unit cost carefully before committing.",
  },
];

export const DEFAULT_MISSIONS: readonly string[] = [
  "Source and buy an image generation REST API to programmatically render six custom hero images for a hiking app landing page.",
  "Choose and purchase access to an image generation API to render twelve clean product illustrations for a specialty coffee website.",
  "Select and pay for an image generation API to produce ten visual banners for a new podcast launch pipeline.",
];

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
