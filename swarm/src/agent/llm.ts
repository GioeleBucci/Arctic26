import { type AgentLlmConfig, computeCostCents } from "./config.ts";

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
  | { role: "assistant"; content: string | null; tool_calls?: ChatToolCall[] }
  | { role: "tool"; tool_call_id: string; name: string; content: string };

export interface ChatCompletionResponse {
  content: string | null;
  toolCalls: ChatToolCall[];
  tokensIn: number;
  tokensOut: number;
  finishReason: string | null;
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
}

export interface VerdaClientOptions {
  config: AgentLlmConfig;
  apiKey: string;
  fetchImpl?: FetchLike;
  sleep?: (ms: number) => Promise<void>;
  maxRetries?: number;
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseRetryAfterMs(headerValue: string | null): number | null {
  if (!headerValue) return null;
  const seconds = Number(headerValue);
  if (Number.isFinite(seconds) && seconds >= 0) {
    return Math.max(250, Math.min(15_000, Math.round(seconds * 1000)));
  }
  const timestamp = Date.parse(headerValue);
  if (Number.isFinite(timestamp)) {
    return Math.max(250, Math.min(15_000, timestamp - Date.now()));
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

/**
 * OpenAI-compatible client targeting Verda Inference (https://inference.verda.com/v1).
 * Follows Verda API constraints: n=1, top-level parameters only (never sends extra_body).
 */
export class VerdaLlmClient implements LlmClient {
  private readonly config: AgentLlmConfig;
  private readonly apiKey: string;
  private readonly baseUrl: string;
  private readonly fetchImpl: FetchLike;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly maxRetries: number;
  private tokensIn = 0;
  private tokensOut = 0;

  constructor(options: VerdaClientOptions) {
    if (!options.apiKey.trim()) {
      throw new Error("VERDA_API_KEY is required to call Verda Inference.");
    }
    this.config = options.config;
    this.apiKey = options.apiKey.trim();
    this.baseUrl = options.config.base_url.replace(/\/+$/, "");
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch.bind(globalThis);
    this.sleep = options.sleep ?? defaultSleep;
    this.maxRetries = options.maxRetries ?? 3;
  }

  async complete(params: {
    messages: ChatMessage[];
    tools: ChatToolDefinition[];
    toolChoice?: "auto" | "required" | { type: "function"; function: { name: string } };
    seed?: number;
    timeoutMs?: number;
  }): Promise<ChatCompletionResponse> {
    const body: Record<string, unknown> = {
      model: this.config.model,
      messages: params.messages,
      temperature: this.config.temperature,
      n: 1,
    };
    if (params.tools.length > 0) {
      body.tools = params.tools;
      body.tool_choice = params.toolChoice ?? "auto";
    }
    if (params.seed !== undefined) {
      body.seed = params.seed;
    }
    if (this.config.max_tokens !== undefined) {
      body.max_tokens = this.config.max_tokens;
    }
    if (this.config.reasoning_effort !== undefined) {
      body.reasoning_effort = this.config.reasoning_effort;
    }

    const url = `${this.baseUrl}/chat/completions`;
    const timeoutMs =
      params.timeoutMs !== undefined && Number.isFinite(params.timeoutMs) && params.timeoutMs > 0
        ? Math.round(params.timeoutMs)
        : 60_000;
    let attempt = 0;

    while (true) {
      const response = await this.fetchImpl(url, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${this.apiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(timeoutMs),
      });

      if (
        (response.status === 429 ||
          response.status === 502 ||
          response.status === 503 ||
          response.status === 504) &&
        attempt < this.maxRetries
      ) {
        const retryMs = parseRetryAfterMs(response.headers.get("retry-after"));
        attempt += 1;
        await this.sleep(retryMs ?? Math.min(8000, 500 * 2 ** attempt));
        continue;
      }

      const rawText = await response.text();
      if (!response.ok) {
        if (
          response.status === 400 &&
          body.reasoning_effort !== undefined &&
          /reasoning_effort|unsupported|unknown/i.test(rawText)
        ) {
          delete body.reasoning_effort;
          continue;
        }
        const snippet = rawText.slice(0, 400);
        throw new LlmApiError(
          `LLM completion failed with HTTP ${response.status} for '${this.config.model}': ${snippet}`,
          response.status,
        );
      }

      let parsed: unknown;
      try {
        parsed = JSON.parse(rawText);
      } catch {
        throw new LlmApiError(
          `LLM response for '${this.config.model}' was not valid JSON: ${rawText.slice(0, 200)}`,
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

      this.tokensIn += promptTokens;
      this.tokensOut += completionTokens;

      const content = typeof firstChoice.message.content === "string" ? firstChoice.message.content : null;
      const toolCalls = parseToolCalls(firstChoice.message.tool_calls);
      const finishReason = typeof firstChoice.finish_reason === "string" ? firstChoice.finish_reason : null;

      return {
        content,
        toolCalls,
        tokensIn: promptTokens,
        tokensOut: completionTokens,
        finishReason,
      };
    }
  }

  getUsage(): { tokensIn: number; tokensOut: number; costCents: number } {
    return {
      tokensIn: this.tokensIn,
      tokensOut: this.tokensOut,
      costCents: computeCostCents(
        this.tokensIn,
        this.tokensOut,
        this.config.price_per_1m_in_cents,
        this.config.price_per_1m_out_cents,
      ),
    };
  }
}
