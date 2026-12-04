import { ACTIVE_PRODUCT } from "@arctic/contracts";

export const DEFAULT_KEENABLE_API_URL = "https://api.keenable.ai";
export const DEFAULT_KEENABLE_SELECT_MCP_URL = "https://select.keenable.ai/mcp";
export const KEENABLE_APP_TITLE = "shadow-market-competitor-history";
const WEBHOOK_TOLERANCE_SECONDS = 300;

export type FetchFn = typeof fetch;

export interface KeenableSearchItem {
  title: string;
  url: string;
  snippet?: string;
  published_at?: string | null;
  acquired_at?: string | null;
}

export interface KeenableSearchResponse {
  query: string;
  mode?: string;
  as_of?: string;
  results: KeenableSearchItem[];
}

export interface KeenableFetchPageResult {
  url: string;
  title?: string;
  content?: string;
  structured?: Record<string, unknown> | null;
  published_at?: string | null;
  acquired_at?: string | null;
  status?: string;
  truncated?: boolean;
  total_chars?: number;
  error?: {
    status?: number;
    code?: string;
    message?: string;
    retryable?: boolean;
  };
  answer_error?: {
    code?: string;
    message?: string;
  };
}

export interface KeenableTimeMachineResult<T> {
  enabled: boolean;
  reason?: string;
  requestId?: string | null;
  data: T | null;
}

export interface KeenableMonitorWebhookConfig {
  url: string;
  events: string[];
  secret?: string;
}

export interface KeenableMonitor {
  id: string;
  name: string | null;
  type: "page" | "search";
  status: "active" | "paused" | "disabled" | "completed";
  page: {
    url: string;
    watch_for?: string | null;
    sensitivity?: string | null;
  } | null;
  search: {
    query: string;
  } | null;
  webhook: KeenableMonitorWebhookConfig | null;
  created_at: string;
  updated_at: string;
}

export interface KeenableMonitorPageDiff {
  previous_at: string | null;
  ratio: number | null;
  added: string[];
  removed: string[];
}

export interface KeenableMonitorPageChanges {
  changed: boolean;
  notified: boolean;
  baseline: boolean;
  version: number | null;
  source: "live" | "stream" | null;
  summary: string | null;
  items: string[];
  diff: KeenableMonitorPageDiff | null;
}

export interface KeenableMonitorRun {
  id: string;
  monitor_id: string;
  status: "queued" | "running" | "completed" | "failed" | "cancelled";
  results: Array<{
    url: string;
    title?: string | null;
    summary?: string | null;
    published_at?: string | null;
    matched_at?: string | null;
    importance?: number | null;
    kind?: string | null;
  }> | null;
  output: {
    structured: unknown;
    text: string | null;
    fresh: boolean;
    error: { code: string; message: string } | null;
  } | null;
  changes: KeenableMonitorPageChanges | null;
  error: { code: string; message: string } | null;
  created_at: string | null;
  started_at: string | null;
  ended_at: string | null;
}

export interface KeenableWebhookEvent {
  id: string;
  type: string;
  created_at: string;
  data: {
    monitor_id: string;
    monitor?: Record<string, unknown>;
    run?: KeenableMonitorRun;
    result?: {
      url: string;
      title?: string | null;
      summary?: string | null;
      published_at?: string | null;
      acquired_at?: string | null;
      matched_at?: string | null;
      importance?: number | null;
      kind?: string | null;
      change?: {
        previous_at?: string | null;
        previous_title?: string | null;
        ratio?: number | null;
        added?: string[] | null;
        removed?: string[] | null;
      };
    };
    page?: {
      url: string;
      name?: string | null;
      title?: string | null;
      version?: number | null;
      source?: "live" | "stream" | null;
      summary?: string | null;
      items?: string[];
      change?: KeenableMonitorPageDiff | null;
    };
    reason?: string;
  };
  metadata: Record<string, string> | null;
}

export class KeenableApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly requestId: string | null;
  readonly retryable: boolean;
  readonly retryAfterSeconds: number | null;

  constructor(params: {
    message: string;
    status: number;
    code: string;
    requestId?: string | null;
    retryable?: boolean;
    retryAfterSeconds?: number | null;
  }) {
    super(params.message);
    this.name = "KeenableApiError";
    this.status = params.status;
    this.code = params.code;
    this.requestId = params.requestId ?? null;
    this.retryable = params.retryable ?? false;
    this.retryAfterSeconds = params.retryAfterSeconds ?? null;
  }
}

const UNIT = ACTIVE_PRODUCT.product.unit;

/** Pricing output schema compatible with Keenable's strict JSON Schema subset (no $ref/additionalProperties). */
export const PRICING_EXTRACTION_SCHEMA: Record<string, unknown> = {
  type: "object",
  properties: {
    currency: {
      type: "string",
      description: "Three-letter ISO currency code such as USD or EUR",
    },
    plans: {
      type: "array",
      items: {
        type: "object",
        properties: {
          name: { type: "string" },
          price_amount: {
            type: "number",
            nullable: true,
            description: "Numeric price in major currency units (e.g. 0.04 or 20), null if free or contact",
          },
          unit: {
            type: "string",
            description: `Billing unit such as ${UNIT.singular}, month, or 100 ${UNIT.plural}`,
          },
        },
        required: ["name", "price_amount", "unit"],
      },
    },
    headline_summary: {
      type: "string",
      description: "One concise sentence describing current developer API pricing on this page",
    },
  },
  required: ["currency", "plans", "headline_summary"],
};

function asRecord(value: unknown): Record<string, unknown> | null {
  if (typeof value === "object" && value !== null && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  return null;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export class KeenableClient {
  private readonly baseUrl: string;
  private readonly selectMcpUrl: string;
  private readonly apiKey: string | null;
  private readonly fetchFn: FetchFn;

  constructor(options?: {
    apiUrl?: string;
    selectMcpUrl?: string;
    apiKey?: string;
    fetchFn?: FetchFn;
  }) {
    this.baseUrl = (options?.apiUrl?.trim() || DEFAULT_KEENABLE_API_URL).replace(/\/+$/, "");
    this.selectMcpUrl = options?.selectMcpUrl?.trim() || DEFAULT_KEENABLE_SELECT_MCP_URL;
    this.apiKey = options?.apiKey?.trim() || null;
    // Wrap global fetch so `workerd` never sees `this` bound to `KeenableClient` (Illegal invocation).
    this.fetchFn = options?.fetchFn ?? ((input, init) => fetch(input, init));
  }

  get hasApiKey(): boolean {
    return this.apiKey !== null;
  }

  private buildHeaders(extra?: Record<string, string>, requireKey = false): Record<string, string> {
    if (requireKey && !this.apiKey) {
      throw new KeenableApiError({
        message: "KEENABLE_API_KEY is required for this endpoint.",
        status: 401,
        code: "missing_api_key",
      });
    }
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      "X-Keenable-Title": KEENABLE_APP_TITLE,
      ...extra,
    };
    if (this.apiKey) {
      headers["X-API-Key"] = this.apiKey;
    }
    return headers;
  }

  private async requestJson<T>(
    path: string,
    init: {
      method: "GET" | "POST" | "PATCH" | "DELETE";
      body?: Record<string, unknown>;
      requireKey?: boolean;
      extraHeaders?: Record<string, string>;
    },
  ): Promise<{ data: T; requestId: string | null }> {
    const headers = this.buildHeaders(init.extraHeaders, init.requireKey);
    const url = `${this.baseUrl}${path}`;

    for (let attempt = 0; attempt < 2; attempt += 1) {
      const response = await this.fetchFn(url, {
        method: init.method,
        headers,
        body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
      });

      const requestId = response.headers.get("x-request-id");
      if (response.ok) {
        const parsed = (await response.json()) as T;
        return { data: parsed, requestId };
      }

      let errorBody: Record<string, unknown> = {};
      try {
        errorBody = ((await response.json()) as Record<string, unknown>) ?? {};
      } catch {
        // Non-JSON error body.
      }

      const code = typeof errorBody.code === "string" ? errorBody.code : `http_${response.status}`;
      const message =
        typeof errorBody.message === "string"
          ? errorBody.message
          : `Keenable request failed with status ${response.status}`;
      const retryAfterHeader = Number(response.headers.get("retry-after"));
      const retryAfterBody =
        typeof errorBody.retry_after_seconds === "number" ? errorBody.retry_after_seconds : null;
      const retryAfterSeconds =
        !Number.isNaN(retryAfterHeader) && retryAfterHeader > 0 ? retryAfterHeader : retryAfterBody;

      // Never retry 402 insufficient credits (Keenable production checklist).
      if (response.status === 402) {
        throw new KeenableApiError({
          message,
          status: 402,
          code: "insufficient_credits",
          requestId,
          retryable: false,
        });
      }

      if (response.status === 429 && attempt === 0) {
        const delayMs = Math.min((retryAfterSeconds ?? 1) * 1000, 4000);
        await sleep(delayMs);
        continue;
      }

      throw new KeenableApiError({
        message,
        status: response.status,
        code,
        requestId,
        retryable: Boolean(errorBody.retryable),
        retryAfterSeconds,
      });
    }

    throw new KeenableApiError({
      message: "Keenable retry budget exhausted.",
      status: 429,
      code: "rate_limited",
    });
  }

  /** Searches Keenable using `/v1/search` with a key or `/v1/search/public` keyless. */
  async search(params: {
    query: string;
    maxResults?: number;
    snippetMaxLength?: number;
    publishedAfter?: string;
    publishedBefore?: string;
    includeDomains?: string[];
    excludeDomains?: string[];
    mode?: "pro" | "realtime";
  }): Promise<KeenableSearchResponse> {
    const path = this.apiKey ? "/v1/search" : "/v1/search/public";
    const body: Record<string, unknown> = {
      query: params.query,
      max_results: params.maxResults ?? 5,
    };
    if (params.snippetMaxLength !== undefined) body.snippet_max_length = params.snippetMaxLength;
    if (params.publishedAfter) body.published_after = params.publishedAfter;
    if (params.publishedBefore) body.published_before = params.publishedBefore;
    if (params.includeDomains && params.includeDomains.length > 0) {
      body.include_domains = params.includeDomains;
    }
    if (params.excludeDomains && params.excludeDomains.length > 0) {
      body.exclude_domains = params.excludeDomains;
    }
    if (params.mode) body.mode = params.mode;

    const { data } = await this.requestJson<KeenableSearchResponse>(path, {
      method: "POST",
      body,
    });
    return {
      query: data.query ?? params.query,
      mode: data.mode,
      results: Array.isArray(data.results) ? data.results : [],
    };
  }

  /** Fetches up to 10 (keyless) or 20 (keyed) unique URLs via POST `/v1/fetch` or `/v1/fetch/public`. */
  async fetchPages(params: {
    urls: string[];
    prompt?: string;
    schema?: Record<string, unknown>;
    maxChars?: number;
    maxAgeHours?: number;
  }): Promise<KeenableFetchPageResult[]> {
    const cap = this.apiKey ? 20 : 10;
    const uniqueUrls = Array.from(new Set(params.urls.map((u) => u.trim()).filter(Boolean))).slice(0, cap);
    if (uniqueUrls.length === 0) {
      return [];
    }

    const content: Record<string, unknown> = {};
    if (params.prompt) content.prompt = params.prompt.slice(0, 2000);
    if (params.schema) content.schema = params.schema;
    if (params.maxChars !== undefined) content.max_chars = params.maxChars;

    const body: Record<string, unknown> = { urls: uniqueUrls };
    if (Object.keys(content).length > 0) body.content = content;
    if (params.maxAgeHours !== undefined) {
      body.retrieval = { max_age_hours: params.maxAgeHours };
    }

    const path = this.apiKey ? "/v1/fetch" : "/v1/fetch/public";
    const { data } = await this.requestJson<{ results?: KeenableFetchPageResult[] }>(path, {
      method: "POST",
      body,
    });
    return Array.isArray(data.results) ? data.results : [];
  }

  /** Searches the web as of an RFC 3339 timestamp (`as_of`). Returns `enabled: false` on 403. */
  async timeMachineSearch(params: {
    query: string;
    asOf: string;
    maxResults?: number;
    includeDomain?: string;
    publishedAfter?: string;
    publishedBefore?: string;
  }): Promise<KeenableTimeMachineResult<KeenableSearchResponse>> {
    if (!this.apiKey) {
      return { enabled: false, reason: "missing_api_key", data: null };
    }
    try {
      const body: Record<string, unknown> = {
        query: params.query,
        as_of: params.asOf,
        max_results: params.maxResults ?? 5,
      };
      if (params.includeDomain) body.include_domains = [params.includeDomain];
      if (params.publishedAfter) body.published_after = params.publishedAfter;
      if (params.publishedBefore) body.published_before = params.publishedBefore;

      const { data, requestId } = await this.requestJson<KeenableSearchResponse>("/v1/time-machine/search", {
        method: "POST",
        body,
        requireKey: true,
      });
      return { enabled: true, requestId, data };
    } catch (err) {
      if (err instanceof KeenableApiError && err.status === 403) {
        return {
          enabled: false,
          reason: err.code || "time_machine_not_enabled",
          requestId: err.requestId,
          data: null,
        };
      }
      throw err;
    }
  }

  /** Fetches stored page copies captured at or before `asOf` (`POST /v1/time-machine/fetch`). */
  async timeMachineFetch(params: {
    urls: string[];
    asOf: string;
    maxChars?: number;
  }): Promise<KeenableTimeMachineResult<{ as_of: string; results: KeenableFetchPageResult[] }>> {
    if (!this.apiKey) {
      return { enabled: false, reason: "missing_api_key", data: null };
    }
    const uniqueUrls = Array.from(new Set(params.urls.map((u) => u.trim()).filter(Boolean))).slice(0, 10);
    if (uniqueUrls.length === 0) {
      return { enabled: true, data: { as_of: params.asOf, results: [] } };
    }
    try {
      const { data, requestId } = await this.requestJson<{
        as_of: string;
        results: KeenableFetchPageResult[];
      }>("/v1/time-machine/fetch", {
        method: "POST",
        requireKey: true,
        body: {
          urls: uniqueUrls,
          as_of: params.asOf,
          content: { max_chars: params.maxChars ?? 12000 },
        },
      });
      return { enabled: true, requestId, data };
    } catch (err) {
      if (err instanceof KeenableApiError && err.status === 403) {
        return {
          enabled: false,
          reason: err.code || "time_machine_not_enabled",
          requestId: err.requestId,
          data: null,
        };
      }
      throw err;
    }
  }

  /** Lists historical page capture timestamps (`POST /v1/time-machine/versions`). */
  async timeMachineVersions(params: {
    url: string;
    from?: string;
    to?: string;
    collapse?: "hour" | "day" | "week" | "month" | "year" | "none";
    limit?: number;
  }): Promise<KeenableTimeMachineResult<{ url: string; versions: Array<{ acquired_at: string }> }>> {
    if (!this.apiKey) {
      return { enabled: false, reason: "missing_api_key", data: null };
    }
    try {
      const body: Record<string, unknown> = {
        url: params.url,
        collapse: params.collapse ?? "month",
        limit: params.limit ?? 12,
      };
      if (params.from) body.from = params.from;
      if (params.to) body.to = params.to;

      const { data, requestId } = await this.requestJson<{
        url: string;
        versions: Array<{ acquired_at: string }>;
      }>("/v1/time-machine/versions", {
        method: "POST",
        requireKey: true,
        body,
      });
      return { enabled: true, requestId, data };
    } catch (err) {
      if (err instanceof KeenableApiError && err.status === 403) {
        return {
          enabled: false,
          reason: err.code || "time_machine_not_enabled",
          requestId: err.requestId,
          data: null,
        };
      }
      throw err;
    }
  }

  /** Calls Keenable SELECT over Streamable HTTP MCP (`https://select.keenable.ai/mcp`) when keyed. */
  async selectTable(sqlQuery: string): Promise<{ supported: boolean; text: string | null }> {
    if (!this.apiKey) {
      return { supported: false, text: null };
    }
    try {
      const initRes = await this.fetchFn(this.selectMcpUrl, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json, text/event-stream",
          "X-API-Key": this.apiKey,
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "initialize",
          params: {
            protocolVersion: "2025-03-26",
            capabilities: {},
            clientInfo: { name: "shadow-market", version: "1.0.0" },
          },
        }),
      });
      if (!initRes.ok) {
        return { supported: false, text: null };
      }
      const sessionId = initRes.headers.get("mcp-session-id");
      const callHeaders: Record<string, string> = {
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
        "X-API-Key": this.apiKey,
      };
      if (sessionId) {
        callHeaders["Mcp-Session-Id"] = sessionId;
      }

      const toolRes = await this.fetchFn(this.selectMcpUrl, {
        method: "POST",
        headers: callHeaders,
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 2,
          method: "tools/call",
          params: {
            name: "select",
            arguments: { query: sqlQuery, show_preview: false },
          },
        }),
      });
      if (!toolRes.ok) {
        return { supported: false, text: null };
      }
      const rawText = await toolRes.text();
      return { supported: true, text: rawText };
    } catch {
      return { supported: false, text: null };
    }
  }

  /** Lists existing monitors (`GET /v1/monitors`) so we reuse matching monitors per Keenable rules. */
  async listMonitors(): Promise<KeenableMonitor[]> {
    const { data } = await this.requestJson<{ data?: KeenableMonitor[]; monitors?: KeenableMonitor[] }>(
      "/v1/monitors",
      {
        method: "GET",
        requireKey: true,
      },
    );
    if (Array.isArray(data.data)) return data.data;
    if (Array.isArray(data.monitors)) return data.monitors;
    return [];
  }

  /** Creates a page monitor (`POST /v1/monitors`) and returns it with the one-time `webhook.secret`. */
  async createPageMonitor(params: {
    name: string;
    url: string;
    watchFor: string;
    webhookUrl: string;
    idempotencyKey: string;
    metadata?: Record<string, string>;
    includeOutputSchema?: boolean;
  }): Promise<KeenableMonitor> {
    const body: Record<string, unknown> = {
      name: params.name,
      type: "page",
      page: {
        url: params.url,
        watch_for: params.watchFor,
        sensitivity: "any",
      },
      schedule: {
        type: "interval",
        value: "1h",
      },
      webhook: {
        url: params.webhookUrl,
        events: ["monitor.page.changed", "monitor.run.completed", "monitor.run.failed", "monitor.disabled"],
      },
    };
    if (params.metadata) {
      body.metadata = params.metadata;
    }
    if (params.includeOutputSchema) {
      body.output_schema = PRICING_EXTRACTION_SCHEMA;
    }

    const { data } = await this.requestJson<KeenableMonitor>("/v1/monitors", {
      method: "POST",
      requireKey: true,
      extraHeaders: { "Idempotency-Key": params.idempotencyKey },
      body,
    });
    return data;
  }

  /** Creates a topic search monitor (`POST /v1/monitors`) when page monitors are unavailable or for news. */
  async createSearchMonitor(params: {
    name: string;
    query: string;
    includeDomains?: string[];
    webhookUrl: string;
    idempotencyKey: string;
    metadata?: Record<string, string>;
  }): Promise<KeenableMonitor> {
    const searchObj: Record<string, unknown> = {
      query: params.query,
      max_results: 10,
    };
    if (params.includeDomains && params.includeDomains.length > 0) {
      searchObj.include_domains = params.includeDomains;
    }

    const { data } = await this.requestJson<KeenableMonitor>("/v1/monitors", {
      method: "POST",
      requireKey: true,
      extraHeaders: { "Idempotency-Key": params.idempotencyKey },
      body: {
        name: params.name,
        type: "search",
        search: searchObj,
        webhook: {
          url: params.webhookUrl,
          events: [
            "monitor.result.found",
            "monitor.result.changed",
            "monitor.run.completed",
            "monitor.disabled",
          ],
        },
        metadata: params.metadata ?? null,
      },
    });
    return data;
  }

  /** Triggers an immediate out-of-schedule monitor run (`POST /v1/monitors/{id}/trigger`). */
  async triggerMonitor(monitorId: string): Promise<KeenableMonitorRun> {
    const { data } = await this.requestJson<KeenableMonitorRun>(
      `/v1/monitors/${encodeURIComponent(monitorId)}/trigger`,
      {
        method: "POST",
        requireKey: true,
      },
    );
    return data;
  }

  /** Reads a monitor run's status and changes (`GET /v1/monitors/{id}/runs/{run_id}`). */
  async getMonitorRun(monitorId: string, runId: string): Promise<KeenableMonitorRun> {
    const { data } = await this.requestJson<KeenableMonitorRun>(
      `/v1/monitors/${encodeURIComponent(monitorId)}/runs/${encodeURIComponent(runId)}`,
      {
        method: "GET",
        requireKey: true,
      },
    );
    return data;
  }
}

function base64ToBytes(base64: string): Uint8Array | null {
  try {
    const normalized = base64.replace(/-/g, "+").replace(/_/g, "/");
    const padded = normalized + "=".repeat((4 - (normalized.length % 4)) % 4);
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  } catch {
    return null;
  }
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary);
}

function constantTimeEqualBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) {
    return false;
  }
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= (a[i] ?? 0) ^ (b[i] ?? 0);
  }
  return diff === 0;
}

/**
 * Verifies Keenable's Standard Webhooks signature (`webhook-id`, `webhook-timestamp`, `webhook-signature`)
 * on the raw request body using Web Crypto HMAC-SHA256 and a 5-minute replay tolerance.
 */
export async function verifyKeenableWebhookSignature(params: {
  rawBody: string;
  headers: Headers;
  secret: string;
  nowUnixSeconds?: number;
}): Promise<boolean> {
  const webhookId = params.headers.get("webhook-id")?.trim();
  const webhookTimestamp = params.headers.get("webhook-timestamp")?.trim();
  const webhookSignature = params.headers.get("webhook-signature")?.trim();
  const rawSecret = params.secret.trim();

  if (!webhookId || !webhookTimestamp || !webhookSignature || !rawSecret) {
    return false;
  }

  const tsSeconds = Number(webhookTimestamp);
  if (!Number.isInteger(tsSeconds)) {
    return false;
  }

  const nowSeconds = params.nowUnixSeconds ?? Math.floor(Date.now() / 1000);
  if (Math.abs(nowSeconds - tsSeconds) > WEBHOOK_TOLERANCE_SECONDS) {
    return false;
  }

  const base64Secret = rawSecret.startsWith("whsec_") ? rawSecret.slice("whsec_".length) : rawSecret;
  const keyBytes = base64ToBytes(base64Secret);
  if (!keyBytes || keyBytes.length === 0) {
    return false;
  }

  const encoder = new TextEncoder();
  const cryptoKey = await crypto.subtle.importKey("raw", keyBytes, { name: "HMAC", hash: "SHA-256" }, false, [
    "sign",
  ]);
  const signedContent = `${webhookId}.${webhookTimestamp}.${params.rawBody}`;
  const expectedBuffer = await crypto.subtle.sign("HMAC", cryptoKey, encoder.encode(signedContent));
  const expectedBytes = new Uint8Array(expectedBuffer);

  const entries = webhookSignature.split(/\s+/).filter(Boolean);
  for (const entry of entries) {
    const commaIdx = entry.indexOf(",");
    if (commaIdx <= 0) continue;
    const version = entry.slice(0, commaIdx);
    const sigBase64 = entry.slice(commaIdx + 1);
    if (version !== "v1" || !sigBase64) continue;
    const candidateBytes = base64ToBytes(sigBase64);
    if (candidateBytes && constantTimeEqualBytes(expectedBytes, candidateBytes)) {
      return true;
    }
  }

  return false;
}

/** Signs a payload under the Standard Webhooks v1 scheme (used for deterministic unit tests). */
export async function signKeenableWebhookForTest(params: {
  rawBody: string;
  webhookId: string;
  timestampSeconds: number;
  secret: string;
}): Promise<string> {
  const base64Secret = params.secret.startsWith("whsec_")
    ? params.secret.slice("whsec_".length)
    : params.secret;
  const keyBytes = base64ToBytes(base64Secret);
  if (!keyBytes || keyBytes.length === 0) {
    throw new Error("Invalid test webhook secret");
  }
  const cryptoKey = await crypto.subtle.importKey("raw", keyBytes, { name: "HMAC", hash: "SHA-256" }, false, [
    "sign",
  ]);
  const signedContent = `${params.webhookId}.${params.timestampSeconds}.${params.rawBody}`;
  const sigBuffer = await crypto.subtle.sign("HMAC", cryptoKey, new TextEncoder().encode(signedContent));
  return `v1,${bytesToBase64(new Uint8Array(sigBuffer))}`;
}

export function parseKeenableWebhookEvent(rawBody: string): KeenableWebhookEvent | null {
  try {
    const parsed: unknown = JSON.parse(rawBody);
    const root = asRecord(parsed);
    if (!root) return null;
    const id = typeof root.id === "string" ? root.id : null;
    const type = typeof root.type === "string" ? root.type : null;
    const createdAt = typeof root.created_at === "string" ? root.created_at : null;
    const data = asRecord(root.data);
    const monitorId = data && typeof data.monitor_id === "string" ? data.monitor_id : null;
    if (!id || !type || !createdAt || !data || !monitorId) {
      return null;
    }
    const metadataRaw = asRecord(root.metadata);
    const metadata: Record<string, string> | null = metadataRaw ? {} : null;
    if (metadata && metadataRaw) {
      for (const [k, v] of Object.entries(metadataRaw)) {
        if (typeof v === "string") metadata[k] = v;
      }
    }
    return {
      id,
      type,
      created_at: createdAt,
      data: data as KeenableWebhookEvent["data"],
      metadata,
    };
  } catch {
    return null;
  }
}
