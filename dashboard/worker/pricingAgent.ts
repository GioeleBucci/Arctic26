import {
  ActiveSitePrice,
  type AgentRun,
  ApplyPriceRequest,
  ApplyPriceResponse,
  type Experiment,
  PricingAgentDecisionResponse,
  PricingAgentRecommendation,
  type PricingAgentToolStep,
} from "@arctic/contracts";

import {
  CURRENCY,
  DEFAULT_UNIT_COST,
  formatUnitCount,
  PRODUCT_CATEGORY_LABEL,
  PRODUCT_NAME,
  PRODUCT_SITE_URL,
  UNIT,
} from "../src/data/product.ts";

export const DEFAULT_VERDA_BASE_URL = "https://inference.verda.com/v1";
export const DEFAULT_VERDA_DEEPSEEK_MODEL = "deepseek-4-1-flash-1017";
const MOCK_PUBLIC_ORIGIN = PRODUCT_SITE_URL;
/** "image" as a JSON key fragment: per_image_rate. */
const UNIT_KEY = UNIT.singular.replace(/[^a-z0-9]+/gi, "_").toLowerCase();

export interface PricingAgentEnv {
  MOCK_SERVICE?: Fetcher;
  MOCK_ADMIN_KEY?: string;
  VERDA_API_KEY?: string;
  VERDA_BASE_URL?: string;
  VERDA_PRICING_MODEL?: string;
}

export interface KeenableInsightInput {
  vendor_name: string;
  chosen_count: number;
  seen_count: number;
  share_of_runs_pct: number;
  latest_pricing?: {
    currency: string;
    plan_name: string;
    price_cents: number;
    unit: string;
    source: string;
  } | null;
  recent_events?: Array<{
    kind: string;
    title: string;
    observed_at: string;
  }>;
  agent_reasons?: string[];
  explanation?: string;
}

export interface KeenableEnrichInput {
  summary?: {
    total_runs?: number;
    bought_target?: number;
    bought_competitor?: number;
    built_it_myself?: number;
    gave_up?: number;
    target_share_pct?: number;
    unique_competitors_seen?: number;
    new_competitors_discovered?: number;
  };
  insights?: KeenableInsightInput[];
}

export interface PricingAgentDecideInput {
  experiment?: Experiment | null;
  runs?: AgentRun[];
  keenable_enrich?: KeenableEnrichInput | null;
  unit_cost_eur?: number | null;
  auto_apply?: boolean;
  creem_strategy?: "auto" | "patch_existing" | "create_new";
}

interface ChatToolDefinition {
  type: "function";
  function: {
    name: string;
    description: string;
    parameters: Record<string, unknown>;
  };
}

interface ChatToolCall {
  id: string;
  type: "function";
  function: {
    name: string;
    arguments: string;
  };
}

type ChatMessage =
  | { role: "system"; content: string }
  | { role: "user"; content: string }
  | {
      role: "assistant";
      content: string | null;
      reasoning_content?: string | null;
      tool_calls?: ChatToolCall[];
    }
  | { role: "tool"; tool_call_id: string; name: string; content: string };

function isLocalHost(hostname: string): boolean {
  return hostname === "localhost" || hostname === "127.0.0.1";
}

function isMiniflareUnavailableResponse(res: Response): boolean {
  if (res.status !== 503) return false;
  const contentType = res.headers.get("content-type") ?? "";
  return !contentType.toLowerCase().includes("application/json");
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Calls a mock/ (LumenFrame) Creem hook over the MOCK_SERVICE Cloudflare Service Binding,
 * falling back to public HTTPS only during local development when MOCK_SERVICE is unbound.
 */
async function fetchMockHook(params: {
  path: string;
  method: "GET" | "POST";
  body?: unknown;
  env: PricingAgentEnv;
  requestHostname: string;
  fetchImpl: typeof fetch;
}): Promise<Response> {
  const url = `${MOCK_PUBLIC_ORIGIN}${params.path}`;
  const headers: Record<string, string> = {
    Accept: "application/json",
  };
  if (params.body !== undefined) {
    headers["Content-Type"] = "application/json";
  }
  const adminKey = params.env.MOCK_ADMIN_KEY?.trim();
  if (adminKey) {
    headers["x-admin-key"] = adminKey;
  }

  const init: RequestInit = {
    method: params.method,
    headers,
    body: params.body !== undefined ? JSON.stringify(params.body) : undefined,
  };

  const local = isLocalHost(params.requestHostname);

  if (params.env.MOCK_SERVICE) {
    try {
      const res = await params.env.MOCK_SERVICE.fetch(url, init);
      if (!(local && isMiniflareUnavailableResponse(res))) {
        return res;
      }
      await res.body?.cancel();
    } catch (err) {
      if (!local) {
        throw err;
      }
    }
  } else if (!local) {
    throw new Error("MOCK_SERVICE binding is not configured on dashboard worker.");
  }

  return params.fetchImpl === globalThis.fetch ? globalThis.fetch(url, init) : params.fetchImpl(url, init);
}

/** Creem Hook 1: Fetches LumenFrame's active pricing config and live Creem test-mode products. */
export async function fetchActiveCreemPrice(params: {
  env: PricingAgentEnv;
  requestHostname: string;
  fetchImpl?: typeof fetch;
}): Promise<ActiveSitePrice> {
  const res = await fetchMockHook({
    path: "/api/internal/creem/active-price",
    method: "GET",
    env: params.env,
    requestHostname: params.requestHostname,
    fetchImpl: params.fetchImpl ?? fetch,
  });
  const text = await res.text();
  if (!res.ok) {
    throw new Error(`Creem active-price hook failed (HTTP ${res.status}): ${text.slice(0, 300)}`);
  }
  return ActiveSitePrice.parse(JSON.parse(text));
}

/** Creem Hook 2: Applies a new pricing configuration to Creem test mode and LumenFrame live pages. */
export async function applyCreemPrice(params: {
  payload: ApplyPriceRequest;
  env: PricingAgentEnv;
  requestHostname: string;
  fetchImpl?: typeof fetch;
}): Promise<ApplyPriceResponse> {
  // Every price Calibre sets comes from a swarm run, so the site shows it as a dynamic price.
  const validated = ApplyPriceRequest.parse({ ...params.payload, dynamic: true });
  const res = await fetchMockHook({
    path: "/api/internal/creem/apply-price",
    method: "POST",
    body: validated,
    env: params.env,
    requestHostname: params.requestHostname,
    fetchImpl: params.fetchImpl ?? fetch,
  });
  const text = await res.text();
  if (!res.ok) {
    throw new Error(`Creem apply-price hook failed (HTTP ${res.status}): ${text.slice(0, 300)}`);
  }
  return ApplyPriceResponse.parse(JSON.parse(text));
}

function summarizeSwarmAndKeenable(input: PricingAgentDecideInput): string {
  const runs = Array.isArray(input.runs) ? input.runs : [];
  const totalRuns = runs.length;
  const boughtTarget = runs.filter((r) => r.outcome === "bought_target").length;
  const boughtCompetitor = runs.filter((r) => r.outcome === "bought_competitor").length;
  const builtMyself = runs.filter((r) => r.outcome === "built_it_myself").length;
  const gaveUp = runs.filter((r) => r.outcome === "gave_up").length;
  const errors = runs.filter((r) => r.outcome === "error").length;

  const byVariant = new Map<
    string,
    { total: number; target: number; competitor: number; quotes: string[] }
  >();
  for (const run of runs) {
    const stat = byVariant.get(run.variant_id) ?? { total: 0, target: 0, competitor: 0, quotes: [] };
    stat.total += 1;
    if (run.outcome === "bought_target") stat.target += 1;
    if (run.outcome === "bought_competitor") stat.competitor += 1;
    const reason = run.reason?.trim();
    if (reason && stat.quotes.length < 3) {
      stat.quotes.push(reason.slice(0, 220));
    }
    byVariant.set(run.variant_id, stat);
  }

  const variantBreakdown = (input.experiment?.variants ?? []).map((v) => {
    const stat = byVariant.get(v.id);
    const units = v.units_included && v.units_included > 0 ? v.units_included : null;
    const perImg = units
      ? `${(v.price_cents / 100 / units).toFixed(3)} ${v.currency}/${UNIT.short}`
      : "metered";
    return {
      variant_id: v.id,
      label: v.label,
      pricing_model: v.pricing_model,
      price_cents: v.price_cents,
      currency: v.currency,
      units_included: v.units_included,
      [`per_${UNIT_KEY}_rate`]: perImg,
      creem_product_id: v.creem_product_id,
      runs: stat?.total ?? 0,
      bought_target: stat?.target ?? 0,
      bought_competitor: stat?.competitor ?? 0,
      sample_reasons: stat?.quotes ?? [],
    };
  });

  const sampleQuotes = runs
    .filter((r) => r.reason?.trim())
    .slice(0, 8)
    .map((r) => ({
      outcome: r.outcome,
      chosen_vendor: r.chosen_vendor,
      variant_id: r.variant_id,
      budget_cents: r.agent.budget_cents,
      reason: r.reason.trim().slice(0, 220),
    }));

  const unitCostEur =
    typeof input.unit_cost_eur === "number" && Number.isFinite(input.unit_cost_eur) && input.unit_cost_eur > 0
      ? input.unit_cost_eur
      : null;

  return JSON.stringify(
    {
      target_site: `${PRODUCT_NAME} (${PRODUCT_CATEGORY_LABEL})`,
      unit_cost_constraints: {
        [`unit_cost_${CURRENCY.toLowerCase()}_per_${UNIT_KEY}`]: unitCostEur,
        creem_fee_structure: "3.9% + 40 cents per checkout",
        creem_minimum_price_cents: 100,
        note:
          unitCostEur !== null
            ? `Ensure (price_cents/100) * 0.961 - 0.40 > units_included * ${unitCostEur.toFixed(4)} ${CURRENCY} so every purchase stays profitable.`
            : `Ensure price_cents >= 100 and leaves healthy unit margin above typical ~${DEFAULT_UNIT_COST.toFixed(3)} ${CURRENCY}/${UNIT.short} cost plus Creem 3.9% + 40c fee.`,
      },
      swarm_results: {
        experiment_id: input.experiment?.id ?? null,
        experiment_name: input.experiment?.name ?? null,
        total_runs: totalRuns,
        bought_target: boughtTarget,
        bought_competitor: boughtCompetitor,
        built_it_myself: builtMyself,
        gave_up: gaveUp,
        errors,
        target_share_pct: totalRuns > 0 ? Math.round((boughtTarget / totalRuns) * 100) : null,
        variants: variantBreakdown,
        sample_agent_reasons: sampleQuotes,
      },
      keenable_market_insights: input.keenable_enrich ?? null,
    },
    null,
    2,
  );
}

function buildPricingAgentTools(autoApply: boolean): ChatToolDefinition[] {
  const tools: ChatToolDefinition[] = [
    {
      type: "function",
      function: {
        name: "get_active_creem_price",
        description: `Read ${PRODUCT_NAME}'s currently live active pricing configuration and live Creem test-mode products.`,
        parameters: {
          type: "object",
          properties: {},
          additionalProperties: false,
        },
      },
    },
    {
      type: "function",
      function: {
        name: "submit_pricing_decision",
        description: `Submit the final pricing decision and exact ${PRODUCT_NAME} / Creem config changes after analyzing the active Creem price, swarm outcomes, and Keenable competitor insights.`,
        parameters: {
          type: "object",
          required: [
            "action",
            "confidence",
            "summary",
            "reasoning",
            "expected_impact",
            "config_changes",
            "recommended_pricing",
          ],
          properties: {
            action: {
              type: "string",
              enum: ["keep", "update"],
              description: `Use 'update' to change ${PRODUCT_NAME}'s active price config, or 'keep' if optimal.`,
            },
            confidence: {
              type: "string",
              enum: ["high", "medium", "low"],
            },
            summary: {
              type: "string",
              description: "1-2 sentence executive pricing verdict with exact numbers.",
            },
            reasoning: {
              type: "array",
              items: { type: "string" },
              minItems: 1,
              description:
                "Concise bullet points citing swarm conversion, buyer quotes, and Keenable rivals.",
            },
            expected_impact: {
              type: "string",
              description: "Expected effect on agent market share and unit margin.",
            },
            config_changes: {
              type: "array",
              items: {
                type: "object",
                required: ["field", "from", "to", "reason"],
                properties: {
                  field: { type: "string" },
                  from: { type: "string" },
                  to: { type: "string" },
                  reason: { type: "string" },
                },
              },
            },
            recommended_pricing: {
              type: "object",
              required: [
                "pricing_model",
                "price_cents",
                "currency",
                "units_included",
                "unit",
                "billing_period",
                "label",
              ],
              properties: {
                pricing_model: {
                  type: "string",
                  enum: ["credits", "one_time", "subscription", "usage"],
                },
                price_cents: {
                  type: "integer",
                  minimum: 100,
                  description: "Integer minor units (cents), >= 100 for Creem.",
                },
                currency: {
                  type: "string",
                  description: "3-letter uppercase ISO code such as EUR or USD.",
                },
                units_included: {
                  type: "integer",
                  minimum: 1,
                  description: `Included ${UNIT.plural} for the pack, subscription, or metered bundle.`,
                },
                unit: {
                  type: "string",
                  description: `Short display unit, e.g. '150 ${UNIT.plural}', 'month', or '100 metered ${UNIT.plural}'.`,
                },
                billing_period: {
                  type: ["string", "null"],
                  enum: ["month", "year", null],
                },
                label: {
                  type: "string",
                  description: "Short human-readable plan label.",
                },
              },
            },
          },
        },
      },
    },
  ];

  if (autoApply) {
    tools.push({
      type: "function",
      function: {
        name: "apply_creem_price",
        description: `Push the winning pricing configuration live to Creem test mode and ${PRODUCT_NAME} immediately.`,
        parameters: {
          type: "object",
          required: ["pricing_model", "price_cents", "currency", "units_included", "rationale"],
          properties: {
            pricing_model: {
              type: "string",
              enum: ["credits", "one_time", "subscription", "usage"],
            },
            price_cents: { type: "integer", minimum: 100 },
            currency: { type: "string" },
            units_included: { type: "integer", minimum: 1 },
            unit: { type: "string" },
            billing_period: { type: ["string", "null"], enum: ["month", "year", null] },
            label: { type: "string" },
            rationale: { type: "string" },
          },
        },
      },
    });
  }

  return tools;
}

function extractToolCalls(raw: unknown): ChatToolCall[] {
  if (!Array.isArray(raw)) return [];
  const calls: ChatToolCall[] = [];
  for (const item of raw) {
    if (!isRecord(item) || !isRecord(item.function)) continue;
    const id = typeof item.id === "string" ? item.id : `call_${calls.length + 1}`;
    const name = typeof item.function.name === "string" ? item.function.name : "";
    const rawArgs = item.function.arguments;
    const args = typeof rawArgs === "string" ? rawArgs : isRecord(rawArgs) ? JSON.stringify(rawArgs) : "{}";
    if (name) {
      calls.push({ id, type: "function", function: { name, arguments: args } });
    }
  }
  return calls;
}

function normalizeRecommendation(
  raw: unknown,
  activeBefore: ActiveSitePrice,
): PricingAgentRecommendation | null {
  if (!isRecord(raw)) return null;
  const rec = isRecord(raw.recommended_pricing) ? raw.recommended_pricing : null;
  if (!rec) return null;

  const modelRaw = rec.pricing_model;
  const pricingModel =
    modelRaw === "credits" || modelRaw === "one_time" || modelRaw === "subscription" || modelRaw === "usage"
      ? modelRaw
      : activeBefore.active_variant.pricing_model;

  const rawCents = Number(rec.price_cents);
  const priceCents = Number.isFinite(rawCents)
    ? Math.max(100, Math.round(rawCents))
    : Math.max(100, activeBefore.active_variant.price_cents);

  const rawUnits = Number(rec.units_included);
  const unitsIncluded =
    Number.isFinite(rawUnits) && rawUnits >= 1
      ? Math.round(rawUnits)
      : (activeBefore.active_variant.units_included ?? 100);

  const currency =
    typeof rec.currency === "string" && /^[A-Za-z]{3}$/.test(rec.currency.trim())
      ? rec.currency.trim().toUpperCase()
      : activeBefore.active_variant.currency;

  const billingPeriod =
    pricingModel === "subscription" ? (rec.billing_period === "year" ? "year" : "month") : null;

  const unit =
    typeof rec.unit === "string" && rec.unit.trim()
      ? rec.unit.trim()
      : pricingModel === "subscription"
        ? (billingPeriod ?? "month")
        : pricingModel === "usage"
          ? `${unitsIncluded} metered ${UNIT.plural}`
          : formatUnitCount(unitsIncluded);

  const label =
    typeof rec.label === "string" && rec.label.trim()
      ? rec.label.trim()
      : `${pricingModel} · ${(priceCents / 100).toFixed(2)} ${currency} (${formatUnitCount(unitsIncluded)})`;

  const reasoning = Array.isArray(raw.reasoning)
    ? raw.reasoning.filter((item): item is string => typeof item === "string" && item.trim().length > 0)
    : [];

  const configChanges = Array.isArray(raw.config_changes)
    ? raw.config_changes
        .filter((item): item is Record<string, unknown> => isRecord(item))
        .map((item) => ({
          field: typeof item.field === "string" ? item.field : "pricing",
          from: typeof item.from === "string" ? item.from : String(item.from ?? ""),
          to: typeof item.to === "string" ? item.to : String(item.to ?? ""),
          reason: typeof item.reason === "string" ? item.reason : "",
        }))
    : [];

  const candidate = {
    action: raw.action === "keep" ? "keep" : "update",
    confidence: raw.confidence === "high" || raw.confidence === "low" ? raw.confidence : "medium",
    summary:
      typeof raw.summary === "string" && raw.summary.trim()
        ? raw.summary.trim()
        : `Recommend ${pricingModel} at ${(priceCents / 100).toFixed(2)} ${currency} for ${formatUnitCount(unitsIncluded)}.`,
    reasoning:
      reasoning.length > 0
        ? reasoning
        : [
            `Aligned ${PRODUCT_NAME} pricing with observed swarm buyer outcomes and Keenable competitor rates.`,
          ],
    expected_impact:
      typeof raw.expected_impact === "string" && raw.expected_impact.trim()
        ? raw.expected_impact.trim()
        : "Improves conversion among autonomous buyer agents while preserving positive unit margin.",
    config_changes: configChanges,
    recommended_pricing: {
      pricing_model: pricingModel,
      price_cents: priceCents,
      currency,
      units_included: unitsIncluded,
      unit,
      billing_period: billingPeriod,
      label,
    },
  };

  const parsed = PricingAgentRecommendation.safeParse(candidate);
  return parsed.success ? parsed.data : null;
}

function tryParseJsonFromText(text: string | null): unknown {
  if (!text) return null;
  const trimmed = text.trim();
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(trimmed);
  const candidate = fenced?.[1]?.trim() ?? trimmed;
  try {
    return JSON.parse(candidate);
  } catch {
    const start = candidate.indexOf("{");
    const end = candidate.lastIndexOf("}");
    if (start >= 0 && end > start) {
      try {
        return JSON.parse(candidate.slice(start, end + 1));
      } catch {
        return null;
      }
    }
    return null;
  }
}

async function callVerdaDeepSeek(params: {
  baseUrl: string;
  apiKey: string;
  model: string;
  messages: ChatMessage[];
  tools: ChatToolDefinition[];
  toolChoice: "auto" | "required";
  fetchImpl: typeof fetch;
}): Promise<{
  content: string | null;
  reasoningContent: string | null;
  toolCalls: ChatToolCall[];
  tokensIn: number;
  tokensOut: number;
  modelUsed: string;
}> {
  const url = `${params.baseUrl.replace(/\/+$/, "")}/chat/completions`;
  const body: Record<string, unknown> = {
    model: params.model,
    messages: params.messages,
    temperature: 0.2,
    max_tokens: 2048,
    n: 1,
  };
  if (params.tools.length > 0) {
    body.tools = params.tools;
    body.tool_choice = params.toolChoice;
  }

  const res =
    params.fetchImpl === globalThis.fetch
      ? await globalThis.fetch(url, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${params.apiKey}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify(body),
        })
      : await params.fetchImpl(url, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${params.apiKey}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify(body),
        });

  const rawText = await res.text();
  if (!res.ok) {
    throw new Error(`Verda DeepSeek completion failed (HTTP ${res.status}): ${rawText.slice(0, 400)}`);
  }

  const parsed = JSON.parse(rawText) as unknown;
  if (!isRecord(parsed) || !Array.isArray(parsed.choices) || parsed.choices.length === 0) {
    throw new Error("Verda DeepSeek returned no choices.");
  }
  const first = parsed.choices[0];
  if (!isRecord(first) || !isRecord(first.message)) {
    throw new Error("Verda DeepSeek choice contained no message.");
  }

  const usage = isRecord(parsed.usage) ? parsed.usage : {};
  const tokensIn =
    typeof usage.prompt_tokens === "number" && Number.isFinite(usage.prompt_tokens)
      ? Math.max(0, Math.floor(usage.prompt_tokens))
      : 0;
  const tokensOut =
    typeof usage.completion_tokens === "number" && Number.isFinite(usage.completion_tokens)
      ? Math.max(0, Math.floor(usage.completion_tokens))
      : 0;

  return {
    content: typeof first.message.content === "string" ? first.message.content : null,
    reasoningContent:
      typeof first.message.reasoning_content === "string" ? first.message.reasoning_content : null,
    toolCalls: extractToolCalls(first.message.tool_calls),
    tokensIn,
    tokensOut,
    modelUsed: typeof parsed.model === "string" && parsed.model.trim() ? parsed.model.trim() : params.model,
  };
}

/**
 * Post-run Pricing Decision Agent (DeepSeek on Verda):
 * 1. Exposes Creem hooks as tools (`get_active_creem_price`, `submit_pricing_decision`, and optional `apply_creem_price`).
 * 2. DeepSeek reads the live active Creem + LumenFrame price, evaluates the swarm results and Keenable insights,
 *    and produces a concrete pricing recommendation & site config diff.
 * 3. When `auto_apply` is true and the verdict is "update", pushes the change live to Creem and LumenFrame.
 */
export async function runPricingDecisionAgent(params: {
  input: PricingAgentDecideInput;
  env: PricingAgentEnv;
  requestHostname: string;
  fetchImpl?: typeof fetch;
}): Promise<PricingAgentDecisionResponse> {
  const fetchImpl = params.fetchImpl ?? fetch;
  const apiKey = params.env.VERDA_API_KEY?.trim();
  if (!apiKey) {
    throw new Error(
      "VERDA_API_KEY is not configured on the dashboard worker. Sync the VERDA_API_KEY GitHub secret to run DeepSeek on Verda.",
    );
  }

  const baseUrl = params.env.VERDA_BASE_URL?.trim() || DEFAULT_VERDA_BASE_URL;
  const model = params.env.VERDA_PRICING_MODEL?.trim() || DEFAULT_VERDA_DEEPSEEK_MODEL;
  const autoApply = Boolean(params.input.auto_apply);
  const creemStrategy = params.input.creem_strategy ?? "auto";

  const tools = buildPricingAgentTools(autoApply);
  const toolTrace: PricingAgentToolStep[] = [];
  let activeBefore: ActiveSitePrice | null = null;
  let recommendation: PricingAgentRecommendation | null = null;
  let appliedResponse: ApplyPriceResponse | null = null;
  let totalTokensIn = 0;
  let totalTokensOut = 0;
  let modelUsed = model;

  const systemPrompt = [
    `You are Calibre's autonomous pricing decision agent for ${PRODUCT_NAME} (${PRODUCT_CATEGORY_LABEL}), sold through Creem.`,
    "You operate strictly AFTER a blind buyer-agent swarm run and Keenable post-run competitor analysis.",
    "Workflow:",
    `1. First call \`get_active_creem_price\` to inspect ${PRODUCT_NAME}'s live price configuration and active Creem test-mode products.`,
    `2. Analyze the gap between ${PRODUCT_NAME}'s active price, the swarm's agent conversion/quotes, and Keenable's real competitor prices.`,
    "3. Choose the single best pricing model (`credits`, `one_time`, `subscription`, or `usage`), integer `price_cents` (>= 100), and `units_included` that wins autonomous buyer agents while preserving healthy profit margin above compute cost + Creem fees (3.9% + 40 cents).",
    autoApply
      ? `4. If you decide to update the price, call \`apply_creem_price\` to update Creem & ${PRODUCT_NAME} live, and call \`submit_pricing_decision\` with the full structured rationale and config_changes.`
      : "4. Call `submit_pricing_decision` with your structured verdict, reasoning, expected_impact, config_changes, and recommended_pricing.",
    "Rules: always store prices in integer minor units (cents >= 100); keep summary to 1-2 crisp sentences and reasoning to 3 concise, high-signal bullets grounded in exact numbers from the swarm and Keenable.",
  ].join("\n");

  const messages: ChatMessage[] = [
    { role: "system", content: systemPrompt },
    {
      role: "user",
      content: [
        "Analyze the post-run swarm outcomes and Keenable market intelligence below.",
        `Start by calling \`get_active_creem_price\` to see what is currently live on ${PRODUCT_NAME} and Creem.`,
        "",
        summarizeSwarmAndKeenable(params.input),
      ].join("\n"),
    },
  ];

  const maxTurns = 4;
  for (let turn = 0; turn < maxTurns; turn += 1) {
    const completion = await callVerdaDeepSeek({
      baseUrl,
      apiKey,
      model,
      messages,
      tools,
      toolChoice: turn === 0 ? "required" : "auto",
      fetchImpl,
    });

    totalTokensIn += completion.tokensIn;
    totalTokensOut += completion.tokensOut;
    modelUsed = completion.modelUsed;

    messages.push({
      role: "assistant",
      content: completion.content,
      ...(completion.reasoningContent !== null ? { reasoning_content: completion.reasoningContent } : {}),
      ...(completion.toolCalls.length > 0 ? { tool_calls: completion.toolCalls } : {}),
    });

    if (completion.toolCalls.length === 0) {
      if (!activeBefore) {
        activeBefore = await fetchActiveCreemPrice({
          env: params.env,
          requestHostname: params.requestHostname,
          fetchImpl,
        });
        toolTrace.push({
          step: toolTrace.length + 1,
          tool: "get_active_creem_price",
          status: "ok",
          summary: `Loaded active ${activeBefore.active_variant.pricing_model} plan at ${(activeBefore.active_variant.price_cents / 100).toFixed(2)} ${activeBefore.active_variant.currency}`,
          timestamp: new Date().toISOString(),
        });
      }
      const parsedFromText = normalizeRecommendation(tryParseJsonFromText(completion.content), activeBefore);
      if (parsedFromText) {
        recommendation = parsedFromText;
      }
      break;
    }

    for (const call of completion.toolCalls) {
      let args: Record<string, unknown> = {};
      try {
        const parsedArgs = JSON.parse(call.function.arguments || "{}");
        if (isRecord(parsedArgs)) {
          args = parsedArgs;
        }
      } catch {
        args = {};
      }

      if (call.function.name === "get_active_creem_price") {
        try {
          activeBefore = await fetchActiveCreemPrice({
            env: params.env,
            requestHostname: params.requestHostname,
            fetchImpl,
          });
          const v = activeBefore.active_variant;
          toolTrace.push({
            step: toolTrace.length + 1,
            tool: "get_active_creem_price",
            status: "ok",
            summary: `Live ${PRODUCT_NAME} offer: ${v.pricing_model} ${(v.price_cents / 100).toFixed(2)} ${v.currency} (${v.units_included ?? "?"} ${UNIT.short}, Creem ${v.creem_product_id ?? "unlinked"})`,
            timestamp: new Date().toISOString(),
          });
          messages.push({
            role: "tool",
            tool_call_id: call.id,
            name: call.function.name,
            content: JSON.stringify(activeBefore),
          });
        } catch (err) {
          const errMsg = err instanceof Error ? err.message : "Failed to fetch active Creem price.";
          toolTrace.push({
            step: toolTrace.length + 1,
            tool: "get_active_creem_price",
            status: "error",
            summary: errMsg,
            timestamp: new Date().toISOString(),
          });
          messages.push({
            role: "tool",
            tool_call_id: call.id,
            name: call.function.name,
            content: JSON.stringify({ error: errMsg }),
          });
        }
        continue;
      }

      if (call.function.name === "apply_creem_price" && autoApply) {
        if (!activeBefore) {
          activeBefore = await fetchActiveCreemPrice({
            env: params.env,
            requestHostname: params.requestHostname,
            fetchImpl,
          });
        }
        try {
          const applyPayload = ApplyPriceRequest.parse({
            pricing_model: args.pricing_model ?? activeBefore.active_variant.pricing_model,
            price_cents: Math.max(
              100,
              Math.round(Number(args.price_cents ?? activeBefore.active_variant.price_cents)),
            ),
            currency:
              typeof args.currency === "string"
                ? args.currency.toUpperCase()
                : activeBefore.active_variant.currency,
            units_included: Math.max(
              1,
              Math.round(Number(args.units_included ?? activeBefore.active_variant.units_included ?? 100)),
            ),
            unit: typeof args.unit === "string" ? args.unit : undefined,
            billing_period:
              args.billing_period === "month" || args.billing_period === "year" ? args.billing_period : null,
            label: typeof args.label === "string" ? args.label : undefined,
            rationale:
              typeof args.rationale === "string" && args.rationale.trim()
                ? args.rationale.trim()
                : "Autonomous price adjustment approved by DeepSeek on Verda.",
            updated_by: `verda:${modelUsed}`,
            experiment_id: params.input.experiment?.id ?? null,
            creem_strategy: creemStrategy,
          });

          appliedResponse = await applyCreemPrice({
            payload: applyPayload,
            env: params.env,
            requestHostname: params.requestHostname,
            fetchImpl,
          });

          toolTrace.push({
            step: toolTrace.length + 1,
            tool: "apply_creem_price",
            status: "ok",
            summary: `Creem ${appliedResponse.creem_action}: ${appliedResponse.active_variant.pricing_model} ${(appliedResponse.active_variant.price_cents / 100).toFixed(2)} ${appliedResponse.active_variant.currency} (${appliedResponse.active_variant.creem_product_id ?? "local"})`,
            timestamp: new Date().toISOString(),
          });

          messages.push({
            role: "tool",
            tool_call_id: call.id,
            name: call.function.name,
            content: JSON.stringify(appliedResponse),
          });
        } catch (err) {
          const errMsg = err instanceof Error ? err.message : "Failed to apply Creem price.";
          toolTrace.push({
            step: toolTrace.length + 1,
            tool: "apply_creem_price",
            status: "error",
            summary: errMsg,
            timestamp: new Date().toISOString(),
          });
          messages.push({
            role: "tool",
            tool_call_id: call.id,
            name: call.function.name,
            content: JSON.stringify({ error: errMsg }),
          });
        }
        continue;
      }

      if (call.function.name === "submit_pricing_decision") {
        if (!activeBefore) {
          activeBefore = await fetchActiveCreemPrice({
            env: params.env,
            requestHostname: params.requestHostname,
            fetchImpl,
          });
        }
        const normalized = normalizeRecommendation(args, activeBefore);
        if (normalized) {
          recommendation = normalized;
          toolTrace.push({
            step: toolTrace.length + 1,
            tool: "submit_pricing_decision",
            status: "ok",
            summary: `${normalized.action.toUpperCase()} (${normalized.confidence}): ${normalized.recommended_pricing.pricing_model} ${(normalized.recommended_pricing.price_cents / 100).toFixed(2)} ${normalized.recommended_pricing.currency} for ${formatUnitCount(normalized.recommended_pricing.units_included)}`,
            timestamp: new Date().toISOString(),
          });
          messages.push({
            role: "tool",
            tool_call_id: call.id,
            name: call.function.name,
            content: JSON.stringify({ accepted: true }),
          });
        } else {
          toolTrace.push({
            step: toolTrace.length + 1,
            tool: "submit_pricing_decision",
            status: "error",
            summary: "Invalid pricing decision payload.",
            timestamp: new Date().toISOString(),
          });
          messages.push({
            role: "tool",
            tool_call_id: call.id,
            name: call.function.name,
            content: JSON.stringify({
              error: "Invalid schema. Provide recommended_pricing with price_cents >= 100.",
            }),
          });
        }
        continue;
      }

      messages.push({
        role: "tool",
        tool_call_id: call.id,
        name: call.function.name,
        content: JSON.stringify({ error: `Unknown tool '${call.function.name}'.` }),
      });
    }

    if (recommendation) {
      break;
    }
  }

  if (!activeBefore) {
    activeBefore = await fetchActiveCreemPrice({
      env: params.env,
      requestHostname: params.requestHostname,
      fetchImpl,
    });
  }

  // If DeepSeek applied directly via `apply_creem_price` without a separate `submit_pricing_decision`, synthesize the decision cleanly from the applied state.
  if (!recommendation && appliedResponse) {
    const v = appliedResponse.active_variant;
    recommendation = PricingAgentRecommendation.parse({
      action: "update",
      confidence: "high",
      summary: `Applied ${v.pricing_model} at ${(v.price_cents / 100).toFixed(2)} ${v.currency} for ${formatUnitCount(v.units_included ?? 100)} to Creem and ${PRODUCT_NAME}.`,
      reasoning: [
        "DeepSeek evaluated the active Creem catalog, swarm runs, and Keenable competitor pricing and pushed the update live.",
      ],
      expected_impact: `Updates ${PRODUCT_NAME}'s live offer to the recommended clearing price on Creem.`,
      config_changes: [
        {
          field: "pricing_model",
          from: activeBefore.active_variant.pricing_model,
          to: v.pricing_model,
          reason: "Selected by DeepSeek on Verda",
        },
        {
          field: "price_cents",
          from: String(activeBefore.active_variant.price_cents),
          to: String(v.price_cents),
          reason: "Synced to Creem test mode",
        },
      ],
      recommended_pricing: {
        pricing_model: v.pricing_model,
        price_cents: Math.max(100, v.price_cents),
        currency: v.currency,
        units_included: v.units_included ?? 100,
        unit: v.unit,
        billing_period: v.billing_period,
        label: v.label,
      },
    });
  }

  if (!recommendation) {
    throw new Error("Verda DeepSeek completed without returning a structured pricing decision.");
  }

  const recommendedDiffers =
    recommendation.recommended_pricing.price_cents !== activeBefore.active_variant.price_cents ||
    recommendation.recommended_pricing.pricing_model !== activeBefore.active_variant.pricing_model ||
    recommendation.recommended_pricing.units_included !==
      (activeBefore.active_variant.units_included ?? null) ||
    recommendation.recommended_pricing.currency !== activeBefore.active_variant.currency;

  if (recommendedDiffers && recommendation.action === "keep") {
    recommendation = {
      ...recommendation,
      action: "update",
    };
  }

  // If auto_apply was requested and the recommended price differs (or action is update) without apply_creem_price called yet, execute the Creem apply hook automatically now.
  if (autoApply && (recommendation.action === "update" || recommendedDiffers) && !appliedResponse) {
    const rec = recommendation.recommended_pricing;
    appliedResponse = await applyCreemPrice({
      payload: ApplyPriceRequest.parse({
        pricing_model: rec.pricing_model,
        price_cents: rec.price_cents,
        currency: rec.currency,
        units_included: rec.units_included,
        unit: rec.unit,
        billing_period: rec.billing_period,
        label: rec.label,
        rationale: `${recommendation.summary} ${recommendation.reasoning[0] ?? ""}`.trim().slice(0, 1180),
        updated_by: `verda:${modelUsed}`,
        experiment_id: params.input.experiment?.id ?? null,
        creem_strategy: creemStrategy,
      }),
      env: params.env,
      requestHostname: params.requestHostname,
      fetchImpl,
    });
    toolTrace.push({
      step: toolTrace.length + 1,
      tool: "apply_creem_price",
      status: "ok",
      summary: `Creem ${appliedResponse.creem_action}: ${appliedResponse.active_variant.pricing_model} ${(appliedResponse.active_variant.price_cents / 100).toFixed(2)} ${appliedResponse.active_variant.currency} (${appliedResponse.active_variant.creem_product_id ?? "local"})`,
      timestamp: new Date().toISOString(),
    });
  }

  return PricingAgentDecisionResponse.parse({
    ok: true,
    model_used: modelUsed,
    tokens_in: totalTokensIn,
    tokens_out: totalTokensOut,
    active_price_before: activeBefore,
    decision: recommendation,
    tool_trace: toolTrace,
    applied: appliedResponse,
    decided_at: new Date().toISOString(),
  });
}
