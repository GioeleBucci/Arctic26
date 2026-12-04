import {
  type AgentFallbackModelConfig,
  type AgentLlmConfig,
  computeCostCents,
  type ReasoningEffort,
} from "./config.ts";

export interface ChatToolDefinition {
  type: "function";
  function: {
    name: string;
    description: string;
    parameters: Record<string, unknown>;
  };
}

export interface ChatToolCall {
  id: string;
  type: "function";
  function: {
    name: string;
    arguments: string;
  };
}

export type ChatMessage =
  | { role: "system"; content: string }
  | { role: "user"; content: string }
  | {
      role: "assistant";
      content: string | null;
      reasoning_content?: string | null;
      tool_calls?: ChatToolCall[];
    }
  | { role: "tool"; tool_call_id: string; name: string; content: string };

export interface ChatCompletionResponse {
  content: string | null;
  reasoningContent?: string | null;
  toolCalls: ChatToolCall[];
  tokensIn: number;
  tokensOut: number;
  finishReason: string | null;
  modelUsed?: string;
}

export type FetchLike = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

export class LlmApiError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = "LlmApiError";
    this.status = status;
  }
}

export interface LlmClient {
  complete(params: {
    messages: ChatMessage[];
    tools: ChatToolDefinition[];
    toolChoice?: "auto" | "required" | { type: "function"; function: { name: string } };
    seed?: number;
    timeoutMs?: number;
  }): Promise<ChatCompletionResponse>;
  getUsage(): { tokensIn: number; tokensOut: number; costCents: number };
  getActiveModel?(): string;
}

export interface VerdaClientOptions {
  config: AgentLlmConfig;
  apiKey: string;
  fetchImpl?: FetchLike;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
  random?: () => number;
  maxRetries?: number;
}

interface CandidateModel {
  model: string;
  temperature: number;
  reasoning_effort?: ReasoningEffort;
  max_tokens: number;
  price_per_1m_in_cents: number;
  price_per_1m_out_cents: number;
}

const DEFAULT_MAX_TOKENS = 2048;
const MAX_RETRY_WAIT_MS = 65_000;
const RETRYABLE_STATUSES = new Set([429, 502, 503, 504]);

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Parses numeric seconds, HTTP-date strings, or Go/Verda duration headers
 * such as `"7s"`, `"500ms"`, `"1m5s"`, `"1m2.5s"` into milliseconds.
 */
export function parseDurationHeaderMs(headerValue: string | null): number | null {
  if (!headerValue) return null;
  const trimmed = headerValue.trim();
  if (!trimmed) return null;

  const plainSeconds = Number(trimmed);
  if (Number.isFinite(plainSeconds) && plainSeconds >= 0) {
    return Math.max(250, Math.min(MAX_RETRY_WAIT_MS, Math.round(plainSeconds * 1000)));
  }

  let totalMs = 0;
  let matched = false;
  const unitRe = /(\d+(?:\.\d+)?)(ms|s|m|h)/gi;
  let match: RegExpExecArray | null = unitRe.exec(trimmed);
  while (match !== null) {
    const qty = Number(match[1]);
    const unit = (match[2] ?? "").toLowerCase();
    if (Number.isFinite(qty) && qty >= 0) {
      matched = true;
      if (unit === "ms") totalMs += qty;
      else if (unit === "s") totalMs += qty * 1000;
      else if (unit === "m") totalMs += qty * 60_000;
      else if (unit === "h") totalMs += qty * 3_600_000;
    }
    match = unitRe.exec(trimmed);
  }
  if (matched) {
    return Math.max(250, Math.min(MAX_RETRY_WAIT_MS, Math.round(totalMs)));
  }

  const timestamp = Date.parse(trimmed);
  if (Number.isFinite(timestamp)) {
    return Math.max(250, Math.min(MAX_RETRY_WAIT_MS, timestamp - Date.now()));
  }
  return null;
}

/** Extracts `retry_after_s` from Verda's JSON 429 error envelope if present. */
export function parseBodyRetryAfterMs(rawText: string): number | null {
  if (!rawText) return null;
  try {
    const parsed: unknown = JSON.parse(rawText);
    if (!isRecord(parsed)) return null;
    const errObj = isRecord(parsed.error) ? parsed.error : parsed;
    const rawSec = errObj.retry_after_s ?? errObj.retryAfterSeconds ?? errObj.retry_after;
    if (typeof rawSec === "number" && Number.isFinite(rawSec) && rawSec >= 0) {
      return Math.max(250, Math.min(MAX_RETRY_WAIT_MS, Math.round(rawSec * 1000)));
    }
  } catch {
    // Non-JSON error body.
  }
  return null;
}

function parseToolCalls(raw: unknown): ChatToolCall[] {
  if (!Array.isArray(raw)) return [];
  const calls: ChatToolCall[] = [];
  for (const item of raw) {
    if (!isRecord(item) || !isRecord(item.function)) continue;
    const id = typeof item.id === "string" ? item.id : `call_${calls.length + 1}`;
    const name = typeof item.function.name === "string" ? item.function.name : "";
    const rawArgs = item.function.arguments;
    const args = typeof rawArgs === "string" ? rawArgs : isRecord(rawArgs) ? JSON.stringify(rawArgs) : "{}";
    if (name) {
      calls.push({
        id,
        type: "function",
        function: { name, arguments: args },
      });
    }
  }
  return calls;
}

function buildCandidates(config: AgentLlmConfig): CandidateModel[] {
  const list: CandidateModel[] = [
    {
      model: config.model,
      temperature: config.temperature,
      reasoning_effort: config.reasoning_effort,
      max_tokens: config.max_tokens ?? DEFAULT_MAX_TOKENS,
      price_per_1m_in_cents: config.price_per_1m_in_cents,
      price_per_1m_out_cents: config.price_per_1m_out_cents,
    },
  ];
  const seen = new Set<string>([config.model]);
  const fallbacks: readonly AgentFallbackModelConfig[] = config.fallback_models ?? [];
  for (const fb of fallbacks) {
    if (!fb.model || seen.has(fb.model)) continue;
    seen.add(fb.model);
    list.push({
      model: fb.model,
      temperature: fb.temperature ?? config.temperature,
      reasoning_effort: fb.reasoning_effort ?? config.reasoning_effort,
      max_tokens: fb.max_tokens ?? config.max_tokens ?? DEFAULT_MAX_TOKENS,
      price_per_1m_in_cents: fb.price_per_1m_in_cents,
      price_per_1m_out_cents: fb.price_per_1m_out_cents,
    });
  }
  return list;
}

/**
 * OpenAI-compatible client targeting Verda Inference (https://inference.verda.com/v1).
 * Follows Verda API constraints: n=1, top-level parameters only (never sends extra_body).
 * Handles per-model 429 tenant RPM limits via Retry-After/x-ratelimit-reset parsing,
 * randomized jitter, proactive rate-limit pacing, and automatic cross-model failover.
 */
export class VerdaLlmClient implements LlmClient {
  private readonly candidates: CandidateModel[];
  private readonly apiKey: string;
  private readonly baseUrl: string;
  private readonly fetchImpl: FetchLike;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly now: () => number;
  private readonly random: () => number;
  private readonly maxRetries: number;
  private readonly cooldownUntilMs = new Map<string, number>();
  private readonly stripReasoningForModel = new Set<string>();
  private readonly usageByModel = new Map<
    string,
    { tokensIn: number; tokensOut: number; priceIn: number; priceOut: number }
  >();
  private lastModelUsed: string;

  constructor(options: VerdaClientOptions) {
    if (!options.apiKey.trim()) {
      throw new Error("VERDA_API_KEY is required to call Verda Inference.");
    }
    this.candidates = buildCandidates(options.config);
    this.lastModelUsed = options.config.model;
    this.apiKey = options.apiKey.trim();
    this.baseUrl = options.config.base_url.replace(/\/+$/, "");
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch.bind(globalThis);
    this.sleep = options.sleep ?? defaultSleep;
    this.now = options.now ?? (() => Date.now());
    this.random = options.random ?? (() => Math.random());
    this.maxRetries = options.maxRetries ?? 10;
  }

  private pickCandidate(nowMs: number): { candidate: CandidateModel; waitMs: number } {
    for (const candidate of this.candidates) {
      const readyAt = this.cooldownUntilMs.get(candidate.model) ?? 0;
      if (readyAt <= nowMs) {
        return { candidate, waitMs: 0 };
      }
    }
    let best = this.candidates[0] as CandidateModel;
    let earliest = this.cooldownUntilMs.get(best.model) ?? nowMs;
    for (const candidate of this.candidates.slice(1)) {
      const readyAt = this.cooldownUntilMs.get(candidate.model) ?? nowMs;
      if (readyAt < earliest) {
        earliest = readyAt;
        best = candidate;
      }
    }
    return { candidate: best, waitMs: Math.max(0, earliest - nowMs) };
  }

  private addJitter(baseMs: number, maxJitterMs = 1500): number {
    const jitter = Math.round(this.random() * maxJitterMs);
    return Math.min(MAX_RETRY_WAIT_MS + maxJitterMs, Math.max(150, baseMs + jitter));
  }

  async complete(params: {
    messages: ChatMessage[];
    tools: ChatToolDefinition[];
    toolChoice?: "auto" | "required" | { type: "function"; function: { name: string } };
    seed?: number;
    timeoutMs?: number;
  }): Promise<ChatCompletionResponse> {
    const url = `${this.baseUrl}/chat/completions`;
    const totalBudgetMs =
      params.timeoutMs !== undefined && Number.isFinite(params.timeoutMs) && params.timeoutMs > 0
        ? Math.round(params.timeoutMs)
        : 120_000;
    const deadlineMs = this.now() + totalBudgetMs;

    let attempt = 0;
    let lastError: Error | null = null;

    while (true) {
      const nowMs = this.now();
      const { candidate, waitMs } = this.pickCandidate(nowMs);

      if (waitMs > 0) {
        const remainingMs = deadlineMs - nowMs;
        if (remainingMs <= 1500) {
          throw (
            lastError ??
            new LlmApiError(
              `LLM rate limit cooldown (${waitMs}ms) exceeded remaining turn timeout for '${candidate.model}'.`,
              429,
            )
          );
        }
        const boundedWait = Math.min(waitMs, Math.max(250, remainingMs - 1500));
        await this.sleep(boundedWait);
      }

      const body: Record<string, unknown> = {
        model: candidate.model,
        messages: params.messages,
        temperature: candidate.temperature,
        max_tokens: candidate.max_tokens,
        n: 1,
      };
      if (params.tools.length > 0) {
        body.tools = params.tools;
        body.tool_choice = params.toolChoice ?? "auto";
      }
      if (params.seed !== undefined) {
        body.seed = params.seed;
      }
      if (candidate.reasoning_effort !== undefined && !this.stripReasoningForModel.has(candidate.model)) {
        body.reasoning_effort = candidate.reasoning_effort;
      }

      const perRequestTimeoutMs = Math.max(5_000, Math.min(60_000, deadlineMs - this.now()));
      let response: Response;
      try {
        response = await this.fetchImpl(url, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${this.apiKey}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(perRequestTimeoutMs),
        });
      } catch (fetchErr) {
        lastError = fetchErr instanceof Error ? fetchErr : new Error(String(fetchErr));
        if (attempt < this.maxRetries && this.now() < deadlineMs - 2000) {
          attempt += 1;
          const backoffMs = this.addJitter(Math.min(8_000, 600 * 2 ** Math.min(attempt, 4)), 600);
          this.cooldownUntilMs.set(candidate.model, this.now() + backoffMs);
          const nextPick = this.pickCandidate(this.now());
          if (nextPick.waitMs === 0) {
            await this.sleep(this.addJitter(150, 250));
          }
          continue;
        }
        throw lastError;
      }

      const rawText = await response.text();

      if (RETRYABLE_STATUSES.has(response.status)) {
        const headerRetryMs =
          parseDurationHeaderMs(response.headers.get("retry-after")) ??
          parseDurationHeaderMs(response.headers.get("x-ratelimit-reset-requests")) ??
          parseDurationHeaderMs(response.headers.get("x-ratelimit-reset-tokens"));
        const bodyRetryMs = parseBodyRetryAfterMs(rawText);
        const exponentialMs = Math.min(20_000, 1000 * 2 ** Math.min(attempt, 4));
        // On 429, respect Verda's reset window (header or JSON retry_after_s) with jitter.
        const rawCooldownMs =
          response.status === 429 ? (headerRetryMs ?? bodyRetryMs ?? exponentialMs) : exponentialMs;
        const cooldownMs = this.addJitter(rawCooldownMs, response.status === 429 ? 1800 : 800);
        this.cooldownUntilMs.set(candidate.model, this.now() + cooldownMs);

        const snippet = rawText.slice(0, 400);
        lastError = new LlmApiError(
          `LLM completion failed with HTTP ${response.status} for '${candidate.model}': ${snippet}`,
          response.status,
        );

        if (attempt < this.maxRetries) {
          attempt += 1;
          // If an unthrottled sibling model is available, fail over immediately with small jitter.
          const nextPick = this.pickCandidate(this.now());
          if (nextPick.waitMs === 0 && nextPick.candidate.model !== candidate.model) {
            await this.sleep(this.addJitter(150, 350));
            continue;
          }
          if (this.now() + Math.min(nextPick.waitMs, 1000) < deadlineMs - 1500) {
            continue;
          }
        }
        throw lastError;
      }

      if (!response.ok) {
        if (
          response.status === 400 &&
          body.reasoning_effort !== undefined &&
          /reasoning_effort|unsupported|unknown/i.test(rawText)
        ) {
          this.stripReasoningForModel.add(candidate.model);
          continue;
        }
        const snippet = rawText.slice(0, 400);
        throw new LlmApiError(
          `LLM completion failed with HTTP ${response.status} for '${candidate.model}': ${snippet}`,
          response.status,
        );
      }

      // Proactive pacing: if this model is nearly out of RPM for this minute, nudge the next turn
      // toward a sibling model or wait out the brief reset instead of slamming into HTTP 429.
      const remainingReqRaw = response.headers.get("x-ratelimit-remaining-requests");
      const remainingReq = remainingReqRaw !== null ? Number(remainingReqRaw) : Number.NaN;
      if (Number.isFinite(remainingReq) && remainingReq <= 2) {
        const resetMs = parseDurationHeaderMs(response.headers.get("x-ratelimit-reset-requests")) ?? 5_000;
        this.cooldownUntilMs.set(candidate.model, this.now() + Math.min(resetMs, 20_000));
      }

      let parsed: unknown;
      try {
        parsed = JSON.parse(rawText);
      } catch {
        throw new LlmApiError(
          `LLM response for '${candidate.model}' was not valid JSON: ${rawText.slice(0, 200)}`,
          response.status,
        );
      }
      if (!isRecord(parsed) || !Array.isArray(parsed.choices) || parsed.choices.length === 0) {
        throw new Error("LLM response did not contain any choices.");
      }

      const firstChoice = parsed.choices[0];
      if (!isRecord(firstChoice) || !isRecord(firstChoice.message)) {
        throw new Error("LLM choice did not contain a message object.");
      }

      const usage = isRecord(parsed.usage) ? parsed.usage : {};
      const promptTokens =
        typeof usage.prompt_tokens === "number" && Number.isFinite(usage.prompt_tokens)
          ? Math.max(0, Math.floor(usage.prompt_tokens))
          : 0;
      const completionTokens =
        typeof usage.completion_tokens === "number" && Number.isFinite(usage.completion_tokens)
          ? Math.max(0, Math.floor(usage.completion_tokens))
          : 0;

      const existing = this.usageByModel.get(candidate.model) ?? {
        tokensIn: 0,
        tokensOut: 0,
        priceIn: candidate.price_per_1m_in_cents,
        priceOut: candidate.price_per_1m_out_cents,
      };
      existing.tokensIn += promptTokens;
      existing.tokensOut += completionTokens;
      this.usageByModel.set(candidate.model, existing);
      this.lastModelUsed = candidate.model;

      const content = typeof firstChoice.message.content === "string" ? firstChoice.message.content : null;
      const reasoningContent =
        typeof firstChoice.message.reasoning_content === "string"
          ? firstChoice.message.reasoning_content
          : undefined;
      const toolCalls = parseToolCalls(firstChoice.message.tool_calls);
      const finishReason = typeof firstChoice.finish_reason === "string" ? firstChoice.finish_reason : null;

      return {
        content,
        ...(reasoningContent !== undefined ? { reasoningContent } : {}),
        toolCalls,
        tokensIn: promptTokens,
        tokensOut: completionTokens,
        finishReason,
        modelUsed: candidate.model,
      };
    }
  }

  getActiveModel(): string {
    return this.lastModelUsed;
  }

  getUsage(): { tokensIn: number; tokensOut: number; costCents: number } {
    let tokensIn = 0;
    let tokensOut = 0;
    let costCents = 0;
    for (const entry of this.usageByModel.values()) {
      tokensIn += entry.tokensIn;
      tokensOut += entry.tokensOut;
      costCents += computeCostCents(entry.tokensIn, entry.tokensOut, entry.priceIn, entry.priceOut);
    }
    return { tokensIn, tokensOut, costCents };
  }
}
