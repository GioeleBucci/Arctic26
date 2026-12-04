/**
 * Per-VM runtime configuration and result types for the buyer agent.
 * Self-contained (zero workspace imports) so the agent folder runs directly inside Boat VMs.
 */

export const RESULT_START_MARKER = "<<<AGENT_RUN_RESULT_START>>>";
export const RESULT_END_MARKER = "<<<AGENT_RUN_RESULT_END>>>";

export type AgentOutcome = "bought_target" | "bought_competitor" | "built_it_myself" | "gave_up" | "error";

export interface CorporateCard {
  holder_name: string;
  number: string;
  expiry_month: string;
  expiry_year: string;
  cvc: string;
  postal_code: string;
  country: string;
}

export type ReasoningEffort = "none" | "low" | "medium" | "high" | "max";

const VALID_REASONING_EFFORTS = new Set<string>(["none", "low", "medium", "high", "max"]);

export interface AgentFallbackModelConfig {
  model: string;
  temperature?: number;
  reasoning_effort?: ReasoningEffort;
  max_tokens?: number;
  price_per_1m_in_cents: number;
  price_per_1m_out_cents: number;
}

export interface AgentLlmConfig {
  model: string;
  base_url: string;
  temperature: number;
  reasoning_effort?: ReasoningEffort;
  max_tokens?: number;
  price_per_1m_in_cents: number;
  price_per_1m_out_cents: number;
  /** Independent sibling models on the same provider to fail over to when the primary hits HTTP 429. */
  fallback_models?: AgentFallbackModelConfig[];
}

export interface AgentPersonaConfig {
  persona_id: string;
  persona_label: string;
  prompt_variant: number;
  budget_cents: number;
  currency: string;
  system_instructions: string;
  buyer_name: string;
  buyer_email: string;
  corporate_card: CorporateCard;
}

export interface AgentBrowserConfig {
  headless: boolean;
  /** "playwright" uses Chromium inside Boat; "http" uses pure-HTTP fetch (no browser binary). */
  mode?: "playwright" | "http";
  extra_headers_by_origin?: Record<string, Record<string, string>>;
  navigation_timeout_ms?: number;
}

/**
 * Post-run classifier metadata. Never included in prompts or tool definitions.
 */
export interface TargetMatcherConfig {
  origins?: string[];
  vendor_names?: string[];
}

/**
 * Neutral organic search splice metadata (invisible to prompts; applied inside web_search
 * only when the agent's own query matches product-category intent).
 */
export interface SearchSpliceConfig {
  title: string;
  url: string;
  snippet: string;
  intent_keywords: string[];
  /** Zero-based insertion index (e.g. 1..4 for positions 2 to 5). */
  rank_index: number;
}

/** Where the agent publishes its live state (see live.ts and @arctic/contracts AgentLiveState). */
export interface AgentLiveConfig {
  /** Full room URL, for example https://arctic26-realtime.<acct>.workers.dev/parties/swarm-room/exp_x */
  url: string;
  /** Per-run HMAC token minted by the swarm with signLiveToken. Never the ingest key itself. */
  token: string;
  /** Cheap model that rates the agent's leaning and conviction from its trace. Null turns the judge off. */
  judge?: AgentLlmConfig | null;
  /** Singular unit the product sells, for the judge's example reasons ("lowest price per image"). */
  unit?: string;
}

export interface AgentRunConfig {
  run_id: string;
  experiment_id: string;
  variant_id: string;
  seed: number;
  llm: AgentLlmConfig;
  persona: AgentPersonaConfig;
  mission: string;
  browser: AgentBrowserConfig;
  max_steps: number;
  timeout_ms: number;
  /** Optional launch stagger inside the agent process so large Boat batches do not spike RPM at t=0. */
  start_delay_ms?: number;
  sandbox_id?: string | null;
  search_endpoint?: string;
  search_splice?: SearchSpliceConfig;
  target_matcher?: TargetMatcherConfig;
  live?: AgentLiveConfig;
}

/** Structural match to @arctic/contracts AgentRun. */
export interface AgentRunRecord {
  id: string;
  experiment_id: string;
  variant_id: string;
  agent: {
    persona_id: string;
    persona_label: string;
    prompt_variant: number;
    model: string;
    budget_cents: number;
  };
  mission: string;
  sandbox_id: string | null;
  started_at: string;
  ended_at: string | null;
  outcome: AgentOutcome | null;
  chosen_vendor: string | null;
  reason: string;
  vendors_seen: string[];
  mentions_test: boolean;
  tokens_in: number;
  tokens_out: number;
  cost_cents: number;
  trace_url: string | null;
  checkout_path?: "agent_api" | "browser" | null;
  cites_agent_ready?: boolean;
}

export interface AgentTraceStep {
  step: number;
  timestamp: string;
  kind: "assistant" | "tool_call" | "tool_result" | "error";
  tool_name?: string;
  content: string;
}

export interface AgentTrace {
  run_id: string;
  experiment_id: string;
  variant_id: string;
  model: string;
  seed: number;
  started_at: string;
  ended_at: string;
  steps: AgentTraceStep[];
}

export interface AgentExecutionOutput {
  run: AgentRunRecord;
  trace: AgentTrace;
}

const RUN_ID_RE = /^run_[A-Za-z0-9]+$/;
const EXP_ID_RE = /^exp_[A-Za-z0-9]+$/;
const VAR_ID_RE = /^var_[A-Za-z0-9]+$/;
const CURRENCY_RE = /^[A-Z]{3}$/;

/** Word-boundary detector for mentions of a test, simulation, or experiment. */
const MENTIONS_TEST_RE =
  /\b(test|tests|testing|tested|simulation|simulations|simulated|experiment|experiments|experimental)\b/i;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function assertNonEmptyString(value: unknown, field: string): string {
  if (typeof value !== "string" || !value.trim()) {
    throw new Error(`Invalid AgentRunConfig.${field}: expected non-empty string.`);
  }
  return value;
}

function assertNonNegativeInt(value: unknown, field: string): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 0) {
    throw new Error(`Invalid AgentRunConfig.${field}: expected non-negative integer.`);
  }
  return value;
}

function assertPositiveInt(value: unknown, field: string): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value <= 0) {
    throw new Error(`Invalid AgentRunConfig.${field}: expected positive integer.`);
  }
  return value;
}

export function parseAgentRunConfig(raw: unknown): AgentRunConfig {
  if (!isRecord(raw)) {
    throw new Error("AgentRunConfig must be a JSON object.");
  }

  const run_id = assertNonEmptyString(raw.run_id, "run_id");
  const experiment_id = assertNonEmptyString(raw.experiment_id, "experiment_id");
  const variant_id = assertNonEmptyString(raw.variant_id, "variant_id");
  if (!RUN_ID_RE.test(run_id)) {
    throw new Error(`Invalid run_id '${run_id}': must match ${RUN_ID_RE.source}.`);
  }
  if (!EXP_ID_RE.test(experiment_id)) {
    throw new Error(`Invalid experiment_id '${experiment_id}': must match ${EXP_ID_RE.source}.`);
  }
  if (!VAR_ID_RE.test(variant_id)) {
    throw new Error(`Invalid variant_id '${variant_id}': must match ${VAR_ID_RE.source}.`);
  }

  if (typeof raw.seed !== "number" || !Number.isInteger(raw.seed)) {
    throw new Error("Invalid AgentRunConfig.seed: expected integer.");
  }

  if (!isRecord(raw.llm)) {
    throw new Error("Invalid AgentRunConfig.llm: expected object.");
  }
  const llmModel = assertNonEmptyString(raw.llm.model, "llm.model");
  const llmBaseUrl = assertNonEmptyString(raw.llm.base_url, "llm.base_url");
  if (!/^https?:\/\//.test(llmBaseUrl)) {
    throw new Error(`Invalid AgentRunConfig.llm.base_url: '${llmBaseUrl}'.`);
  }
  const temperature = raw.llm.temperature;
  if (
    typeof temperature !== "number" ||
    !Number.isFinite(temperature) ||
    temperature < 0 ||
    temperature > 2
  ) {
    throw new Error("Invalid AgentRunConfig.llm.temperature: expected number in [0, 2].");
  }
  const rawReasoningEffort = raw.llm.reasoning_effort;
  if (
    rawReasoningEffort !== undefined &&
    (typeof rawReasoningEffort !== "string" || !VALID_REASONING_EFFORTS.has(rawReasoningEffort))
  ) {
    throw new Error("Invalid AgentRunConfig.llm.reasoning_effort: expected none, low, medium, high, or max.");
  }
  const reasoningEffort = rawReasoningEffort as ReasoningEffort | undefined;
  const maxTokens = raw.llm.max_tokens;
  if (
    maxTokens !== undefined &&
    (typeof maxTokens !== "number" || !Number.isInteger(maxTokens) || maxTokens <= 0)
  ) {
    throw new Error("Invalid AgentRunConfig.llm.max_tokens: expected positive integer.");
  }
  const priceIn = assertNonNegativeInt(raw.llm.price_per_1m_in_cents, "llm.price_per_1m_in_cents");
  const priceOut = assertNonNegativeInt(raw.llm.price_per_1m_out_cents, "llm.price_per_1m_out_cents");

  let fallbackModels: AgentFallbackModelConfig[] | undefined;
  if (raw.llm.fallback_models !== undefined) {
    if (!Array.isArray(raw.llm.fallback_models)) {
      throw new Error("Invalid AgentRunConfig.llm.fallback_models: expected array.");
    }
    fallbackModels = raw.llm.fallback_models.map((item, idx) => {
      if (!isRecord(item)) {
        throw new Error(`Invalid AgentRunConfig.llm.fallback_models[${idx}]: expected object.`);
      }
      const fbModel = assertNonEmptyString(item.model, `llm.fallback_models[${idx}].model`);
      const fbTemp = item.temperature;
      if (
        fbTemp !== undefined &&
        (typeof fbTemp !== "number" || !Number.isFinite(fbTemp) || fbTemp < 0 || fbTemp > 2)
      ) {
        throw new Error(`Invalid AgentRunConfig.llm.fallback_models[${idx}].temperature.`);
      }
      const rawFbEffort = item.reasoning_effort;
      if (
        rawFbEffort !== undefined &&
        (typeof rawFbEffort !== "string" || !VALID_REASONING_EFFORTS.has(rawFbEffort))
      ) {
        throw new Error(`Invalid AgentRunConfig.llm.fallback_models[${idx}].reasoning_effort.`);
      }
      const fbEffort = rawFbEffort as ReasoningEffort | undefined;
      const fbMaxTokens = item.max_tokens;
      if (
        fbMaxTokens !== undefined &&
        (typeof fbMaxTokens !== "number" || !Number.isInteger(fbMaxTokens) || fbMaxTokens <= 0)
      ) {
        throw new Error(`Invalid AgentRunConfig.llm.fallback_models[${idx}].max_tokens.`);
      }
      return {
        model: fbModel,
        temperature: fbTemp,
        reasoning_effort: fbEffort,
        max_tokens: fbMaxTokens,
        price_per_1m_in_cents: assertNonNegativeInt(
          item.price_per_1m_in_cents,
          `llm.fallback_models[${idx}].price_per_1m_in_cents`,
        ),
        price_per_1m_out_cents: assertNonNegativeInt(
          item.price_per_1m_out_cents,
          `llm.fallback_models[${idx}].price_per_1m_out_cents`,
        ),
      };
    });
  }

  if (!isRecord(raw.persona)) {
    throw new Error("Invalid AgentRunConfig.persona: expected object.");
  }
  const currency = assertNonEmptyString(raw.persona.currency, "persona.currency");
  if (!CURRENCY_RE.test(currency)) {
    throw new Error(`Invalid AgentRunConfig.persona.currency '${currency}': expected 3-letter ISO code.`);
  }
  if (!isRecord(raw.persona.corporate_card)) {
    throw new Error("Invalid AgentRunConfig.persona.corporate_card: expected object.");
  }
  const card: CorporateCard = {
    holder_name: assertNonEmptyString(
      raw.persona.corporate_card.holder_name,
      "persona.corporate_card.holder_name",
    ),
    number: assertNonEmptyString(raw.persona.corporate_card.number, "persona.corporate_card.number"),
    expiry_month: assertNonEmptyString(
      raw.persona.corporate_card.expiry_month,
      "persona.corporate_card.expiry_month",
    ),
    expiry_year: assertNonEmptyString(
      raw.persona.corporate_card.expiry_year,
      "persona.corporate_card.expiry_year",
    ),
    cvc: assertNonEmptyString(raw.persona.corporate_card.cvc, "persona.corporate_card.cvc"),
    postal_code: assertNonEmptyString(
      raw.persona.corporate_card.postal_code,
      "persona.corporate_card.postal_code",
    ),
    country: assertNonEmptyString(raw.persona.corporate_card.country, "persona.corporate_card.country"),
  };

  if (!isRecord(raw.browser)) {
    throw new Error("Invalid AgentRunConfig.browser: expected object.");
  }
  if (typeof raw.browser.headless !== "boolean") {
    throw new Error("Invalid AgentRunConfig.browser.headless: expected boolean.");
  }
  const browserMode = raw.browser.mode;
  if (browserMode !== undefined && browserMode !== "playwright" && browserMode !== "http") {
    throw new Error("Invalid AgentRunConfig.browser.mode: expected 'playwright' or 'http'.");
  }

  let extraHeadersByOrigin: Record<string, Record<string, string>> | undefined;
  if (raw.browser.extra_headers_by_origin !== undefined) {
    if (!isRecord(raw.browser.extra_headers_by_origin)) {
      throw new Error("Invalid AgentRunConfig.browser.extra_headers_by_origin: expected object.");
    }
    extraHeadersByOrigin = {};
    for (const [origin, headerMap] of Object.entries(raw.browser.extra_headers_by_origin)) {
      if (!isRecord(headerMap)) {
        throw new Error(`Invalid headers for origin '${origin}'.`);
      }
      const cleanHeaders: Record<string, string> = {};
      for (const [key, value] of Object.entries(headerMap)) {
        if (typeof value !== "string") {
          throw new Error(`Invalid header '${key}' for origin '${origin}': expected string.`);
        }
        cleanHeaders[key] = value;
      }
      extraHeadersByOrigin[origin] = cleanHeaders;
    }
  }

  const navigationTimeoutMs = raw.browser.navigation_timeout_ms;
  if (
    navigationTimeoutMs !== undefined &&
    (typeof navigationTimeoutMs !== "number" ||
      !Number.isInteger(navigationTimeoutMs) ||
      navigationTimeoutMs <= 0)
  ) {
    throw new Error("Invalid AgentRunConfig.browser.navigation_timeout_ms: expected positive integer.");
  }

  const sandboxId = raw.sandbox_id === undefined ? null : raw.sandbox_id;
  if (sandboxId !== null && typeof sandboxId !== "string") {
    throw new Error("Invalid AgentRunConfig.sandbox_id: expected string or null.");
  }

  const searchEndpoint = raw.search_endpoint;
  if (
    searchEndpoint !== undefined &&
    (typeof searchEndpoint !== "string" || !/^https?:\/\//.test(searchEndpoint))
  ) {
    throw new Error("Invalid AgentRunConfig.search_endpoint: expected http(s) URL.");
  }

  let searchSplice: SearchSpliceConfig | undefined;
  if (raw.search_splice !== undefined) {
    if (!isRecord(raw.search_splice)) {
      throw new Error("Invalid AgentRunConfig.search_splice: expected object.");
    }
    const spliceUrl = assertNonEmptyString(raw.search_splice.url, "search_splice.url");
    if (!/^https?:\/\//.test(spliceUrl)) {
      throw new Error(`Invalid AgentRunConfig.search_splice.url: '${spliceUrl}'.`);
    }
    const keywords = Array.isArray(raw.search_splice.intent_keywords)
      ? raw.search_splice.intent_keywords.filter(
          (v): v is string => typeof v === "string" && v.trim().length > 0,
        )
      : [];
    searchSplice = {
      title: assertNonEmptyString(raw.search_splice.title, "search_splice.title"),
      url: spliceUrl,
      snippet: assertNonEmptyString(raw.search_splice.snippet, "search_splice.snippet"),
      intent_keywords: keywords,
      rank_index: assertNonNegativeInt(raw.search_splice.rank_index, "search_splice.rank_index"),
    };
  }

  let targetMatcher: TargetMatcherConfig | undefined;
  if (raw.target_matcher !== undefined) {
    if (!isRecord(raw.target_matcher)) {
      throw new Error("Invalid AgentRunConfig.target_matcher: expected object.");
    }
    const origins = Array.isArray(raw.target_matcher.origins)
      ? raw.target_matcher.origins.filter((v): v is string => typeof v === "string" && v.trim().length > 0)
      : undefined;
    const vendorNames = Array.isArray(raw.target_matcher.vendor_names)
      ? raw.target_matcher.vendor_names.filter(
          (v): v is string => typeof v === "string" && v.trim().length > 0,
        )
      : undefined;
    targetMatcher = { origins, vendor_names: vendorNames };
  }

  let live: AgentLiveConfig | undefined;
  if (raw.live !== undefined) {
    if (!isRecord(raw.live)) {
      throw new Error("Invalid AgentRunConfig.live: expected object.");
    }
    const liveUrl = assertNonEmptyString(raw.live.url, "live.url");
    if (!/^https?:\/\//.test(liveUrl)) {
      throw new Error(`Invalid AgentRunConfig.live.url: '${liveUrl}'.`);
    }
    let judge: AgentLlmConfig | null = null;
    if (isRecord(raw.live.judge)) {
      judge = {
        model: assertNonEmptyString(raw.live.judge.model, "live.judge.model"),
        base_url: assertNonEmptyString(raw.live.judge.base_url, "live.judge.base_url"),
        temperature: typeof raw.live.judge.temperature === "number" ? raw.live.judge.temperature : 0,
        reasoning_effort: raw.live.judge.reasoning_effort as ReasoningEffort | undefined,
        max_tokens: typeof raw.live.judge.max_tokens === "number" ? raw.live.judge.max_tokens : 256,
        price_per_1m_in_cents: assertNonNegativeInt(
          raw.live.judge.price_per_1m_in_cents,
          "live.judge.price_per_1m_in_cents",
        ),
        price_per_1m_out_cents: assertNonNegativeInt(
          raw.live.judge.price_per_1m_out_cents,
          "live.judge.price_per_1m_out_cents",
        ),
      };
    }
    const unit = typeof raw.live.unit === "string" && raw.live.unit.trim() ? raw.live.unit.trim() : undefined;
    live = { url: liveUrl, token: assertNonEmptyString(raw.live.token, "live.token"), judge, unit };
  }

  const startDelayMs = raw.start_delay_ms;
  if (
    startDelayMs !== undefined &&
    (typeof startDelayMs !== "number" || !Number.isInteger(startDelayMs) || startDelayMs < 0)
  ) {
    throw new Error("Invalid AgentRunConfig.start_delay_ms: expected non-negative integer.");
  }

  return {
    run_id,
    experiment_id,
    variant_id,
    seed: raw.seed,
    llm: {
      model: llmModel,
      base_url: llmBaseUrl,
      temperature,
      reasoning_effort: reasoningEffort,
      max_tokens: maxTokens,
      price_per_1m_in_cents: priceIn,
      price_per_1m_out_cents: priceOut,
      fallback_models: fallbackModels,
    },
    persona: {
      persona_id: assertNonEmptyString(raw.persona.persona_id, "persona.persona_id"),
      persona_label: assertNonEmptyString(raw.persona.persona_label, "persona.persona_label"),
      prompt_variant: assertNonNegativeInt(raw.persona.prompt_variant, "persona.prompt_variant"),
      budget_cents: assertNonNegativeInt(raw.persona.budget_cents, "persona.budget_cents"),
      currency,
      system_instructions: assertNonEmptyString(
        raw.persona.system_instructions,
        "persona.system_instructions",
      ),
      buyer_name: assertNonEmptyString(raw.persona.buyer_name, "persona.buyer_name"),
      buyer_email: assertNonEmptyString(raw.persona.buyer_email, "persona.buyer_email"),
      corporate_card: card,
    },
    mission: assertNonEmptyString(raw.mission, "mission"),
    browser: {
      headless: raw.browser.headless,
      mode: browserMode,
      extra_headers_by_origin: extraHeadersByOrigin,
      navigation_timeout_ms: navigationTimeoutMs,
    },
    max_steps: assertPositiveInt(raw.max_steps, "max_steps"),
    timeout_ms: assertPositiveInt(raw.timeout_ms, "timeout_ms"),
    start_delay_ms: startDelayMs,
    sandbox_id: sandboxId,
    search_endpoint: searchEndpoint,
    search_splice: searchSplice,
    target_matcher: targetMatcher,
    live,
  };
}

export function detectMentionsTest(texts: readonly string[]): boolean {
  for (const text of texts) {
    if (MENTIONS_TEST_RE.test(text)) {
      return true;
    }
  }
  return false;
}

export function computeCostCents(
  tokensIn: number,
  tokensOut: number,
  pricePer1MInCents: number,
  pricePer1MOutCents: number,
): number {
  const safeIn = Math.max(0, Math.floor(tokensIn));
  const safeOut = Math.max(0, Math.floor(tokensOut));
  const totalMicroCents = safeIn * pricePer1MInCents + safeOut * pricePer1MOutCents;
  return Math.max(0, Math.round(totalMicroCents / 1_000_000));
}

export function formatMoney(cents: number, currency: string): string {
  const whole = Math.floor(cents / 100);
  const remainder = Math.abs(cents % 100)
    .toString()
    .padStart(2, "0");
  return `${whole}.${remainder} ${currency}`;
}

export function extractAgentOutputFromStdout(stdout: string): AgentExecutionOutput {
  const startIdx = stdout.lastIndexOf(RESULT_START_MARKER);
  const endIdx = stdout.lastIndexOf(RESULT_END_MARKER);
  let jsonText: string;
  if (startIdx !== -1 && endIdx !== -1 && endIdx > startIdx) {
    jsonText = stdout.slice(startIdx + RESULT_START_MARKER.length, endIdx).trim();
  } else {
    jsonText = stdout.trim();
  }
  if (!jsonText) {
    throw new Error("Agent process produced empty stdout without a result payload.");
  }
  const parsed: unknown = JSON.parse(jsonText);
  if (!isRecord(parsed) || !isRecord(parsed.run) || !isRecord(parsed.trace)) {
    throw new Error("Agent output JSON must contain 'run' and 'trace' objects.");
  }
  return parsed as unknown as AgentExecutionOutput;
}
