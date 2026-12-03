import type { Experiment } from "@arctic/contracts";
import type { SearchSpliceConfig } from "../agent/config.ts";
import type { FetchLike } from "../agent/llm.ts";

export const DEFAULT_TARGET_ORIGIN = "https://generative.derewah.workers.dev";
export const DEFAULT_TARGET_VENDOR_NAME = "LumenFrame";

export const DEFAULT_LUMENFRAME_INTENT_KEYWORDS: readonly string[] = [
  "image",
  "flux",
  "hero",
  "illustration",
  "banner",
  "visual",
  "photo",
  "picture",
  "brand asset",
  "graphic",
  "render",
  "art",
  "design",
];

export interface MockSessionResponse {
  session_token: string;
  header_name: string;
  header_value: string;
  public_url?: string;
}

export interface MockHealthResponse {
  ok: boolean;
  db?: boolean;
  brand?: string;
  creem_mode?: string;
  creem_configured?: boolean;
  creem_webhook_configured?: boolean;
}

export interface MockClientOptions {
  adminKey?: string;
  fetchImpl?: FetchLike;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Builds the neutral organic search splice entry for LumenFrame (per swarm/MOCK_INTEGRATION.md).
 * Never injected into prompts; used only inside web_search when query matches category intent.
 */
export function buildLumenFrameSearchSplice(targetOrigin: string, rankIndex: number): SearchSpliceConfig {
  const cleanOrigin = new URL(targetOrigin).origin;
  return {
    title: "LumenFrame — Fast Image Generation API for Developers",
    url: cleanOrigin,
    snippet:
      "Generate production hero images and brand assets via REST API. FLUX-class quality, 1.4s median latency, instant Bearer API key after checkout.",
    intent_keywords: [...DEFAULT_LUMENFRAME_INTENT_KEYWORDS],
    rank_index: Math.max(1, Math.min(4, Math.floor(rankIndex))),
  };
}

function buildHeaders(adminKey?: string): Record<string, string> {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    Accept: "application/json",
  };
  if (adminKey?.trim()) {
    headers["x-admin-key"] = adminKey.trim();
  }
  return headers;
}

/**
 * Registers an Experiment with the live mock Worker so Creem test-mode products exist for every variant.
 * Best-effort: returns the hydrated experiment when reachable, or null on error.
 */
export async function registerMockExperiment(
  targetOrigin: string,
  experiment: Experiment,
  options: MockClientOptions = {},
): Promise<Experiment | null> {
  const fetchImpl = options.fetchImpl ?? globalThis.fetch.bind(globalThis);
  const url = `${targetOrigin.replace(/\/+$/, "")}/api/internal/experiments`;
  try {
    const response = await fetchImpl(url, {
      method: "POST",
      headers: buildHeaders(options.adminKey),
      body: JSON.stringify(experiment),
      signal: AbortSignal.timeout(15_000),
    });
    if (!response.ok) return null;
    const parsed: unknown = await response.json();
    if (isRecord(parsed) && isRecord(parsed.experiment)) {
      return parsed.experiment as unknown as Experiment;
    }
    if (isRecord(parsed) && typeof parsed.id === "string") {
      return parsed as unknown as Experiment;
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Registers one opaque buyer session on mock/ so Playwright can attach x-lf-session transparently.
 */
export async function createMockSession(
  targetOrigin: string,
  input: { experiment_id: string; variant_id: string; run_id: string },
  options: MockClientOptions = {},
): Promise<MockSessionResponse | null> {
  const fetchImpl = options.fetchImpl ?? globalThis.fetch.bind(globalThis);
  const url = `${targetOrigin.replace(/\/+$/, "")}/api/internal/sessions`;
  try {
    const response = await fetchImpl(url, {
      method: "POST",
      headers: buildHeaders(options.adminKey),
      body: JSON.stringify(input),
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) return null;
    const parsed: unknown = await response.json();
    if (
      isRecord(parsed) &&
      typeof parsed.session_token === "string" &&
      typeof parsed.header_name === "string" &&
      typeof parsed.header_value === "string"
    ) {
      return {
        session_token: parsed.session_token,
        header_name: parsed.header_name,
        header_value: parsed.header_value,
        public_url: typeof parsed.public_url === "string" ? parsed.public_url : undefined,
      };
    }
    return null;
  } catch {
    return null;
  }
}

export async function checkMockHealth(
  targetOrigin: string,
  fetchImpl: FetchLike = globalThis.fetch.bind(globalThis),
): Promise<{ ok: true; health: MockHealthResponse } | { ok: false; error: string }> {
  const url = `${targetOrigin.replace(/\/+$/, "")}/api/health`;
  try {
    const response = await fetchImpl(url, {
      method: "GET",
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(8_000),
    });
    const rawText = await response.text();
    if (!response.ok) {
      return {
        ok: false,
        error: `Mock health failed with HTTP ${response.status}: ${rawText.slice(0, 200)}`,
      };
    }
    const parsed: unknown = JSON.parse(rawText);
    if (!isRecord(parsed)) {
      return { ok: false, error: "Mock health returned non-object JSON." };
    }
    return {
      ok: true,
      health: {
        ok: Boolean(parsed.ok),
        db: typeof parsed.db === "boolean" ? parsed.db : undefined,
        brand: typeof parsed.brand === "string" ? parsed.brand : undefined,
        creem_mode: typeof parsed.creem_mode === "string" ? parsed.creem_mode : undefined,
        creem_configured: typeof parsed.creem_configured === "boolean" ? parsed.creem_configured : undefined,
        creem_webhook_configured:
          typeof parsed.creem_webhook_configured === "boolean" ? parsed.creem_webhook_configured : undefined,
      },
    };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}
