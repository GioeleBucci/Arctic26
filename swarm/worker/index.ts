import { AgentRun, Experiment } from "@arctic/contracts";
import { type AgentRunConfig, type AgentTrace, extractAgentOutputFromStdout } from "../src/agent/config.ts";
import { runBuyerAgent } from "../src/agent/runner.ts";
import { BrowserAgentToolchain } from "../src/agent/tools.ts";
import { BoatClient, type BoatLimits, type BoatVmType, type FetchLike } from "../src/boat/client.ts";
import { buildGoldenSnapshot } from "../src/boat/snapshot.ts";
import { attachLiveReporting, groupRunsByVm, settleLiveRun } from "../src/orchestrator/live.ts";
import {
  checkMockHealth,
  createMockSession,
  DEFAULT_TARGET_ORIGIN,
  registerMockExperiment,
} from "../src/orchestrator/mock-client.ts";
import {
  DEFAULT_MISSIONS,
  DEFAULT_PERSONAS,
  DEFAULT_VERDA_BASE_URL,
  DEFAULT_VERDA_MODELS,
  MASTER_PROMPT_PARAPHRASES,
  type VerdaModelSpec,
} from "../src/orchestrator/prompts.ts";
import { createExperiment, planAgentAssignments, type VariantDraft } from "../src/orchestrator/scheduler.ts";
import { renderWorkbenchHtml } from "../src/server/workbench.ts";
import AGENT_BUNDLE_SOURCES from "./agent-bundle.json" with { type: "json" };
import { SwarmD1Repository } from "./db.ts";

export interface SwarmWorkerEnv {
  DB: D1Database;
  MOCK_SERVICE?: Fetcher;
  SELF_SERVICE?: Fetcher;
  /** Same-account route to arctic26-realtime; a plain fetch to its workers.dev URL fails with 1042. */
  REALTIME_SERVICE?: Fetcher;
  VERDA_API_KEY?: string;
  VERDA_BASE_URL?: string;
  BOAT_API_KEY?: string;
  BOAT_SNAPSHOT?: string;
  MOCK_API_URL?: string;
  MOCK_ADMIN_KEY?: string;
  /** Origin of the realtime Worker that hosts live rooms. */
  REALTIME_URL?: string;
  /** Signs per-run live tokens. Same secret as on arctic26-realtime. */
  REALTIME_INGEST_KEY?: string;
  /**
   * This Worker's public origin, for Boat callbacks when the dashboard that proxies to it runs on
   * localhost (a fork's setup). Unset, callbacks go back through the calling dashboard.
   */
  SWARM_PUBLIC_URL?: string;
}

/** Most runs one Boat VM works through before it is deleted. */
const MAX_RUNS_PER_VM = 4;

/**
 * Routes same-account *.workers.dev requests through Cloudflare Service Bindings
 * to avoid Cloudflare Error 1042, while sending all external traffic over normal fetch.
 */
export function createServiceAwareFetch(
  env: SwarmWorkerEnv,
  mockOrigin: string,
  selfOrigin: string,
  baseFetch: FetchLike,
  realtimeOrigin = "",
): FetchLike {
  const routes: Array<[string, Fetcher | undefined]> = [
    [mockOrigin, env.MOCK_SERVICE],
    [selfOrigin, env.SELF_SERVICE],
    [realtimeOrigin, env.REALTIME_SERVICE],
  ];
  return (input, init) => {
    const rawUrl = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    let origin = "";
    try {
      origin = new URL(rawUrl).origin;
    } catch {
      origin = "";
    }
    const binding = origin ? routes.find(([o, b]) => o && b && o === origin)?.[1] : undefined;
    if (binding) {
      if (input instanceof Request) {
        const req = init ? new Request(input, init) : input;
        return binding.fetch(
          req as unknown as Parameters<Fetcher["fetch"]>[0],
        ) as unknown as Promise<Response>;
      }
      return binding.fetch(rawUrl, init as Parameters<Fetcher["fetch"]>[1]) as unknown as Promise<Response>;
    }
    return baseFetch(input, init);
  };
}

const EXP_ID_RE = /^exp_[A-Za-z0-9]+$/;
const RUN_ID_RE = /^run_[A-Za-z0-9]+$/;
const SAFE_FORWARDED_PREFIX_RE = /^(\/[A-Za-z0-9_-]+)+$/;

function sanitizeForwardedPrefix(raw: string | null): string {
  if (!raw) return "";
  const trimmed = raw.trim().replace(/\/+$/, "");
  if (!trimmed) return "";
  return SAFE_FORWARDED_PREFIX_RE.test(trimmed) ? trimmed : "";
}

const CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      ...CORS_HEADERS,
    },
  });
}

function redactSecret(text: string, secret: string): string {
  if (!secret) return text;
  return text.split(secret).join("[REDACTED]");
}

function resolveModels(rawModels: unknown): readonly VerdaModelSpec[] | undefined {
  if (!Array.isArray(rawModels) || rawModels.length === 0) return undefined;
  const resolved: VerdaModelSpec[] = [];
  for (const item of rawModels) {
    if (typeof item === "string" && item.trim()) {
      const preset = DEFAULT_VERDA_MODELS.find((m) => m.id === item.trim());
      resolved.push(
        preset ?? {
          id: item.trim(),
          label: item.trim(),
          temperature: 0.4,
          reasoning_effort: "none",
          max_tokens: 1024,
          price_per_1m_in_cents: 50,
          price_per_1m_out_cents: 150,
        },
      );
    } else if (isRecord(item) && typeof item.id === "string" && item.id.trim()) {
      const modelId = item.id.trim();
      const preset = DEFAULT_VERDA_MODELS.find((m) => m.id === modelId);
      resolved.push({
        id: modelId,
        label: typeof item.label === "string" ? item.label : (preset?.label ?? modelId),
        temperature: typeof item.temperature === "number" ? item.temperature : (preset?.temperature ?? 0.4),
        reasoning_effort: preset ? preset.reasoning_effort : "none",
        max_tokens: preset?.max_tokens ?? 1024,
        price_per_1m_in_cents:
          typeof item.price_per_1m_in_cents === "number"
            ? Math.round(item.price_per_1m_in_cents)
            : (preset?.price_per_1m_in_cents ?? 50),
        price_per_1m_out_cents:
          typeof item.price_per_1m_out_cents === "number"
            ? Math.round(item.price_per_1m_out_cents)
            : (preset?.price_per_1m_out_cents ?? 150),
      });
    }
  }
  return resolved.length > 0 ? resolved : undefined;
}

async function fetchVerdaModels(
  baseUrl: string,
  apiKey: string,
  fetchImpl: FetchLike,
): Promise<{ ok: true; models: string[] } | { ok: false; error: string }> {
  const url = `${baseUrl.replace(/\/+$/, "")}/models`;
  try {
    const response = await fetchImpl(url, {
      method: "GET",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        Accept: "application/json",
      },
      signal: AbortSignal.timeout(12_000),
    });
    const rawText = await response.text();
    if (!response.ok) {
      return {
        ok: false,
        error: `Verda GET /models failed with HTTP ${response.status}: ${rawText.slice(0, 300)}`,
      };
    }
    const parsed: unknown = JSON.parse(rawText);
    const list = isRecord(parsed) && Array.isArray(parsed.data) ? parsed.data : [];
    const ids = list
      .map((item) => (isRecord(item) && typeof item.id === "string" ? item.id.trim() : ""))
      .filter(Boolean);
    return { ok: true, models: ids };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

async function computeInternalToken(verdaApiKey: string): Promise<string> {
  const data = new TextEncoder().encode(`arctic26-swarm-internal:${verdaApiKey}`);
  const hash = await crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(hash))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

async function computeCallbackToken(verdaApiKey: string, runId: string): Promise<string> {
  const data = new TextEncoder().encode(`arctic26-boat-callback:${verdaApiKey}:${runId}`);
  const hash = await crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(hash))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

const DETACHED_BOAT_RUNNER_SCRIPT = `import { readFileSync } from "node:fs";
import { runBuyerAgent } from "./runner.ts";

// One VM works through its planned runs in order. Each run gets a fresh browser (runner closes it),
// its own signed callback, and only the last callback asks the swarm to delete the sandbox.
const payload = JSON.parse(readFileSync("/home/user/buyer-agent/run-payload.json", "utf8"));
const { runs, callback_url, sandbox_id } = payload;

for (let i = 0; i < runs.length; i += 1) {
  const { config, callback_token, trace_url } = runs[i];
  const startedAt = new Date().toISOString();
  let run;
  let trace;
  try {
    const output = await runBuyerAgent(config);
    run = { ...output.run, sandbox_id, trace_url };
    trace = output.trace;
  } catch (err) {
    const endedAt = new Date().toISOString();
    const reason = (err instanceof Error ? err.message : String(err)).slice(0, 500);
    run = {
      id: config.run_id,
      experiment_id: config.experiment_id,
      variant_id: config.variant_id,
      agent: {
        persona_id: config.persona.persona_id,
        persona_label: config.persona.persona_label,
        prompt_variant: config.persona.prompt_variant,
        model: config.llm.model,
        budget_cents: config.persona.budget_cents,
      },
      mission: config.mission,
      sandbox_id,
      started_at: startedAt,
      ended_at: endedAt,
      outcome: "error",
      chosen_vendor: null,
      reason,
      vendors_seen: [],
      mentions_test: false,
      tokens_in: 0,
      tokens_out: 0,
      cost_cents: 0,
      trace_url,
    };
    trace = {
      run_id: config.run_id,
      experiment_id: config.experiment_id,
      variant_id: config.variant_id,
      model: config.llm.model,
      seed: config.seed,
      started_at: startedAt,
      ended_at: endedAt,
      steps: [{ step: 1, timestamp: endedAt, kind: "error", content: reason }],
    };
  }

  const body = JSON.stringify({
    callback_token,
    sandbox_id,
    run,
    trace,
    delete_sandbox: i === runs.length - 1,
  });
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      const res = await fetch(callback_url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body,
        signal: AbortSignal.timeout(20_000),
      });
      if (res.ok) break;
    } catch {
      // Retry transient network errors.
    }
    await new Promise((r) => setTimeout(r, 1500 * (attempt + 1)));
  }
}
`;

function buildErrorRecord(
  config: AgentRunConfig,
  sandboxId: string | null,
  startedAt: string,
  endedAt: string,
  reason: string,
  traceUrl: string | null,
): { run: AgentRun; trace: AgentTrace } {
  const run = AgentRun.parse({
    id: config.run_id,
    experiment_id: config.experiment_id,
    variant_id: config.variant_id,
    agent: {
      persona_id: config.persona.persona_id,
      persona_label: config.persona.persona_label,
      prompt_variant: config.persona.prompt_variant,
      model: config.llm.model,
      budget_cents: config.persona.budget_cents,
    },
    mission: config.mission,
    sandbox_id: sandboxId,
    started_at: startedAt,
    ended_at: endedAt,
    outcome: "error",
    chosen_vendor: null,
    reason,
    vendors_seen: [],
    mentions_test: false,
    tokens_in: 0,
    tokens_out: 0,
    cost_cents: 0,
    trace_url: traceUrl,
  });
  const trace: AgentTrace = {
    run_id: config.run_id,
    experiment_id: config.experiment_id,
    variant_id: config.variant_id,
    model: config.llm.model,
    seed: config.seed,
    started_at: startedAt,
    ended_at: endedAt,
    steps: [{ step: 1, timestamp: endedAt, kind: "error", content: reason }],
  };
  return { run, trace };
}

type CompletedRun = { run: AgentRun; trace: AgentTrace };

/**
 * Runs one VM slot: a list of planned runs that share a sandbox.
 * Boat + callback: launches them detached and returns at once; the VM reports each run by callback.
 * Otherwise runs them in order here and returns every result.
 */
async function executeVmRuns(params: {
  configs: AgentRunConfig[];
  traceUrls: string[];
  mode: "boat" | "local";
  vmType: BoatVmType;
  boatSnapshot?: string;
  verdaApiKey: string;
  boatApiKey: string;
  callbackUrl?: string;
  fetchImpl: FetchLike;
}): Promise<{ launched: true; sandboxId: string } | { launched: false; results: CompletedRun[] }> {
  const { configs, traceUrls, mode, vmType, boatSnapshot, verdaApiKey, boatApiKey, callbackUrl, fetchImpl } =
    params;
  const startedAt = new Date().toISOString();
  const traceUrlAt = (idx: number): string => traceUrls[idx] ?? traceUrls[0] ?? "";
  const errorAll = (sandboxId: string | null, reason: string, fromIdx = 0): CompletedRun[] =>
    configs
      .slice(fromIdx)
      .map((config, offset) =>
        buildErrorRecord(
          config,
          sandboxId,
          startedAt,
          new Date().toISOString(),
          reason,
          traceUrlAt(fromIdx + offset),
        ),
      );

  if (mode === "local") {
    const results: CompletedRun[] = [];
    for (const [idx, config] of configs.entries()) {
      try {
        const httpConfig: AgentRunConfig = {
          ...config,
          browser: { ...config.browser, mode: "http", headless: true },
        };
        const toolchain = new BrowserAgentToolchain({
          browserConfig: httpConfig.browser,
          searchEndpoint: httpConfig.search_endpoint,
          searchSplice: httpConfig.search_splice,
          fetchImpl,
        });
        const output = await runBuyerAgent(httpConfig, { apiKey: verdaApiKey, toolchain });
        results.push({
          run: AgentRun.parse({ ...output.run, sandbox_id: null, trace_url: traceUrlAt(idx) }),
          trace: output.trace,
        });
      } catch (err) {
        const msg = redactSecret(err instanceof Error ? err.message : String(err), verdaApiKey);
        results.push(
          buildErrorRecord(
            config,
            null,
            startedAt,
            new Date().toISOString(),
            msg.slice(0, 500),
            traceUrlAt(idx),
          ),
        );
      }
    }
    return { launched: false, results };
  }

  // Boat VM sandbox execution via Boat REST API (detached launch + signed callback avoids Worker wall-time limits)
  const boatClient = new BoatClient({ apiKey: boatApiKey, fetchImpl });
  let sandboxId: string | null = null;
  let detachedRunning = false;
  try {
    const created = await boatClient.createSandboxes({
      from: boatSnapshot,
      type: vmType,
      count: 1,
      // Each run gets up to 12 minutes; the TTL is the last-resort cleanup if a VM never reports back.
      ttlSeconds: Math.min(3600, 720 * configs.length),
      noEnv: true,
    });
    const sandbox = created[0];
    if (!sandbox) {
      throw new Error("Boat did not return a sandbox.");
    }
    sandboxId = sandbox.id;
    await boatClient.waitUntilReady(sandbox.id);

    await Promise.all(
      AGENT_BUNDLE_SOURCES.map((file) =>
        boatClient.writeFile(sandbox.id, `/home/user/buyer-agent/${file.filename}`, file.content),
      ),
    );

    const vmConfigs: AgentRunConfig[] = configs.map((config) => ({
      ...config,
      sandbox_id: sandbox.id,
      browser: { ...config.browser, mode: "playwright", headless: false },
    }));

    if (callbackUrl) {
      const runs = await Promise.all(
        vmConfigs.map(async (config, idx) => ({
          config,
          callback_token: await computeCallbackToken(verdaApiKey, config.run_id),
          trace_url: traceUrlAt(idx),
        })),
      );
      await Promise.all([
        boatClient.writeFile(
          sandbox.id,
          "/home/user/buyer-agent/run-detached.mjs",
          DETACHED_BOAT_RUNNER_SCRIPT,
        ),
        boatClient.writeFile(
          sandbox.id,
          "/home/user/buyer-agent/run-payload.json",
          JSON.stringify({ runs, callback_url: callbackUrl, sandbox_id: sandbox.id }),
        ),
      ]);

      await boatClient.startDetachedCommand(sandbox.id, {
        command: "node /home/user/buyer-agent/run-detached.mjs",
        cwd: "/home/user/buyer-agent",
        env: {
          VERDA_API_KEY: verdaApiKey,
          DISPLAY: ":0",
        },
      });

      detachedRunning = true;
      return { launched: true, sandboxId: sandbox.id };
    }

    const results: CompletedRun[] = [];
    for (const [idx, vmConfig] of vmConfigs.entries()) {
      const timeoutSeconds = Math.min(600, Math.max(30, Math.ceil(vmConfig.timeout_ms / 1000) + 30));
      const cmdResult = await boatClient.runCommand(sandbox.id, {
        command: "node /home/user/buyer-agent/runner.ts --stdin",
        cwd: "/home/user/buyer-agent",
        env: {
          VERDA_API_KEY: verdaApiKey,
          DISPLAY: ":0",
        },
        stdin: JSON.stringify(vmConfig),
        timeoutSeconds,
      });
      if (cmdResult.timedOut || !cmdResult.ok) {
        const reason = cmdResult.timedOut
          ? `Boat command timed out after ${timeoutSeconds}s.`
          : redactSecret(
              cmdResult.stderr.trim() || `Agent exited with code ${String(cmdResult.exitCode)}.`,
              verdaApiKey,
            );
        results.push(
          buildErrorRecord(
            vmConfig,
            sandbox.id,
            startedAt,
            new Date().toISOString(),
            reason.slice(0, 500),
            traceUrlAt(idx),
          ),
        );
        continue;
      }
      const output = extractAgentOutputFromStdout(cmdResult.stdout);
      results.push({
        run: AgentRun.parse({ ...output.run, sandbox_id: sandbox.id, trace_url: traceUrlAt(idx) }),
        trace: output.trace,
      });
    }
    return { launched: false, results };
  } catch (err) {
    const msg = redactSecret(err instanceof Error ? err.message : String(err), verdaApiKey);
    return { launched: false, results: errorAll(sandboxId, msg.slice(0, 500)) };
  } finally {
    if (sandboxId && !detachedRunning) {
      try {
        await boatClient.deleteSandbox(sandboxId);
      } catch {
        // Retry once on transient teardown error.
        try {
          await boatClient.deleteSandbox(sandboxId);
        } catch {
          // TTL acts as final safety net.
        }
      }
    }
  }
}

export async function handleSwarmWorkerRequest(
  request: Request,
  env: SwarmWorkerEnv,
  ctx?: ExecutionContext,
  rawFetchImpl: FetchLike = globalThis.fetch.bind(globalThis),
): Promise<Response> {
  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }

  const url = new URL(request.url);
  const pathname = url.pathname.replace(/\/+$/, "") || "/";
  const method = request.method.toUpperCase();
  const repo = new SwarmD1Repository(env.DB);
  const defaultMockOrigin = new URL(env.MOCK_API_URL?.trim() || DEFAULT_TARGET_ORIGIN).origin;
  const realtimeOrigin = (() => {
    try {
      return new URL(env.REALTIME_URL?.trim() ?? "").origin;
    } catch {
      return "";
    }
  })();
  const fetchImpl = createServiceAwareFetch(env, defaultMockOrigin, url.origin, rawFetchImpl, realtimeOrigin);
  const liveOptions = {
    realtimeUrl: env.REALTIME_URL?.trim() ?? "",
    ingestKey: env.REALTIME_INGEST_KEY?.trim() ?? "",
    fetchImpl,
  };
  const saveRun = async (run: AgentRun, trace: AgentTrace): Promise<void> => {
    await repo.saveRunAndCheckCompletion(run, trace);
    await settleLiveRun(run, liveOptions);
  };

  try {
    if (method === "GET" && pathname === "/") {
      return new Response(renderWorkbenchHtml(), {
        status: 200,
        headers: { "Content-Type": "text/html; charset=utf-8" },
      });
    }

    if (method === "GET" && (pathname === "/health" || pathname === "/api/health")) {
      const dbOk = await repo.ping();
      return jsonResponse({
        ok: true,
        db: dbOk,
        service: "swarm",
        fixture_mode: false,
        active_jobs: [],
      });
    }

    if (method === "GET" && pathname === "/api/preflight") {
      const boatApiKey = env.BOAT_API_KEY?.trim() ?? "";
      const verdaApiKey = env.VERDA_API_KEY?.trim() ?? "";
      const verdaBaseUrl = env.VERDA_BASE_URL?.trim() || DEFAULT_VERDA_BASE_URL;
      const snapshotJob = await repo.getSnapshotJob();
      const boatSnapshot = env.BOAT_SNAPSHOT?.trim() || snapshotJob.result?.snapshotName || null;
      const targetOrigin = env.MOCK_API_URL?.trim() || DEFAULT_TARGET_ORIGIN;

      const checkBoatStatus = async (): Promise<
        { ok: true; limits: Omit<BoatLimits, "raw"> } | { ok: false; error: string }
      > => {
        if (!boatApiKey) {
          return { ok: false, error: "BOAT_API_KEY is not configured on this Worker." };
        }
        try {
          const client = new BoatClient({ apiKey: boatApiKey, fetchImpl });
          const limits = await client.getLimits();
          return {
            ok: true,
            limits: {
              canStart: limits.canStart,
              maxConcurrent: limits.maxConcurrent,
              currentSandboxes: limits.currentSandboxes,
              startsPerMinute: limits.startsPerMinute,
              minuteRemaining: limits.minuteRemaining,
              hourLimit: limits.hourLimit,
              dayLimit: limits.dayLimit,
              walletBalanceDollars: limits.walletBalanceDollars,
            },
          };
        } catch (err) {
          return { ok: false, error: err instanceof Error ? err.message : String(err) };
        }
      };

      const [boatStatus, verdaStatus, mockStatus] = await Promise.all([
        checkBoatStatus(),
        verdaApiKey
          ? fetchVerdaModels(verdaBaseUrl, verdaApiKey, fetchImpl)
          : Promise.resolve({ ok: false as const, error: "VERDA_API_KEY is not configured on this Worker." }),
        checkMockHealth(targetOrigin, fetchImpl),
      ]);

      return jsonResponse({
        env: {
          boat_api_key_set: Boolean(boatApiKey),
          boat_snapshot: boatSnapshot,
          verda_api_key_set: Boolean(verdaApiKey),
          verda_base_url: verdaBaseUrl,
          target_origin: targetOrigin,
        },
        boat: boatStatus,
        verda: verdaStatus,
        mock: mockStatus,
        default_models: DEFAULT_VERDA_MODELS,
        personas: DEFAULT_PERSONAS,
        default_missions: DEFAULT_MISSIONS,
        prompt_count: MASTER_PROMPT_PARAPHRASES.length,
      });
    }

    if (method === "GET" && pathname === "/api/snapshot/status") {
      return jsonResponse(await repo.getSnapshotJob());
    }

    if (method === "POST" && pathname === "/api/snapshot/build") {
      const currentJob = await repo.getSnapshotJob();
      if (currentJob.status === "running") {
        return jsonResponse({ error: "A snapshot build is already running." }, 409);
      }
      const boatApiKey = env.BOAT_API_KEY?.trim() ?? "";
      if (!boatApiKey) {
        return jsonResponse({ error: "Missing BOAT_API_KEY Worker secret." }, 400);
      }
      let body: Record<string, unknown> = {};
      try {
        const parsed: unknown = await request.json();
        if (isRecord(parsed)) body = parsed;
      } catch {
        // Empty body is fine.
      }
      const snapshotName =
        typeof body.name === "string" && body.name.trim()
          ? body.name.trim()
          : env.BOAT_SNAPSHOT?.trim() || "shadow-market-buyer-v1";
      const vmTypeRaw = body.vm_type;
      const vmType: BoatVmType =
        vmTypeRaw === "small" || vmTypeRaw === "default" || vmTypeRaw === "large" || vmTypeRaw === "xlarge"
          ? vmTypeRaw
          : "small";

      const logs: string[] = [];
      await repo.saveSnapshotJob({ status: "running", logs, result: null, error: null });
      const client = new BoatClient({ apiKey: boatApiKey, fetchImpl });

      const task = buildGoldenSnapshot({
        client,
        snapshotName,
        vmType,
        log: (line) => {
          logs.push(line);
          void repo.saveSnapshotJob({ status: "running", logs: [...logs], result: null, error: null });
        },
      })
        .then(async (result) => {
          await repo.saveSnapshotJob({
            status: "done",
            logs: [...logs, `Golden snapshot ready: ${result.snapshotName}`],
            result,
            error: null,
          });
        })
        .catch(async (err) => {
          await repo.saveSnapshotJob({
            status: "error",
            logs: [...logs],
            result: null,
            error: err instanceof Error ? err.message : String(err),
          });
        });

      if (ctx) {
        ctx.waitUntil(task);
      } else {
        await task;
      }
      return jsonResponse({ status: "running", name: snapshotName, vm_type: vmType }, 202);
    }

    if (method === "GET" && pathname === "/experiments") {
      return jsonResponse(await repo.listExperiments());
    }

    const expMatch = /^\/experiments\/([^/]+)$/.exec(pathname);
    if (method === "GET" && expMatch?.[1]) {
      const expId = decodeURIComponent(expMatch[1]);
      if (!EXP_ID_RE.test(expId)) {
        return jsonResponse({ error: `Invalid experiment id '${expId}'.` }, 400);
      }
      const found = await repo.getExperiment(expId);
      if (!found) {
        return jsonResponse({ error: `Experiment '${expId}' not found.` }, 404);
      }
      return jsonResponse({ experiment: found.experiment, source: found.source });
    }

    const expRunsMatch = /^\/experiments\/([^/]+)\/runs$/.exec(pathname);
    if (method === "GET" && expRunsMatch?.[1]) {
      const expId = decodeURIComponent(expRunsMatch[1]);
      if (!EXP_ID_RE.test(expId)) {
        return jsonResponse({ error: `Invalid experiment id '${expId}'.` }, 400);
      }
      const found = await repo.listRunsForExperiment(expId);
      if (!found) {
        return jsonResponse({ error: `Experiment '${expId}' not found.` }, 404);
      }
      return jsonResponse({ experiment_id: expId, ...found });
    }

    if (method === "GET" && pathname === "/runs") {
      const expIdFilter = url.searchParams.get("experiment_id");
      if (expIdFilter) {
        if (!EXP_ID_RE.test(expIdFilter)) {
          return jsonResponse({ error: `Invalid experiment_id '${expIdFilter}'.` }, 400);
        }
        const found = await repo.listRunsForExperiment(expIdFilter);
        if (!found) {
          return jsonResponse({ error: `Experiment '${expIdFilter}' not found.` }, 404);
        }
        return jsonResponse(found);
      }
      return jsonResponse(await repo.listAllRuns());
    }

    const traceMatch = /^\/traces\/([^/]+)\/([^/]+)$/.exec(pathname);
    if (method === "GET" && traceMatch?.[1] && traceMatch[2]) {
      const expId = decodeURIComponent(traceMatch[1]);
      const runId = decodeURIComponent(traceMatch[2]);
      if (!EXP_ID_RE.test(expId) || !RUN_ID_RE.test(runId)) {
        return jsonResponse({ error: "Invalid experiment_id or run_id." }, 400);
      }
      const trace = await repo.readTrace(expId, runId);
      if (!trace) {
        return jsonResponse({ error: `Trace not found for ${expId}/${runId}.` }, 404);
      }
      return jsonResponse(trace);
    }

    // Signed callback invoked by detached Boat VM buyer agents upon completion.
    if (method === "POST" && pathname === "/api/boat-callback") {
      let body: Record<string, unknown>;
      try {
        const parsed: unknown = await request.json();
        if (!isRecord(parsed)) {
          return jsonResponse({ error: "Request JSON body must be an object." }, 400);
        }
        body = parsed;
      } catch {
        return jsonResponse({ error: "Invalid JSON body." }, 400);
      }

      let parsedRun: AgentRun;
      try {
        parsedRun = AgentRun.parse(body.run);
      } catch (err) {
        return jsonResponse({ error: err instanceof Error ? err.message : "Invalid AgentRun payload." }, 400);
      }

      const verdaApiKey = env.VERDA_API_KEY?.trim() ?? "";
      const expectedToken = await computeCallbackToken(verdaApiKey, parsedRun.id);
      if (typeof body.callback_token !== "string" || body.callback_token !== expectedToken) {
        return jsonResponse({ error: "Unauthorized Boat callback token." }, 401);
      }

      const trace: AgentTrace = isRecord(body.trace)
        ? (body.trace as unknown as AgentTrace)
        : {
            run_id: parsedRun.id,
            experiment_id: parsedRun.experiment_id,
            variant_id: parsedRun.variant_id,
            model: parsedRun.agent.model,
            seed: 0,
            started_at: parsedRun.started_at,
            ended_at: parsedRun.ended_at ?? new Date().toISOString(),
            steps: [],
          };

      await saveRun(parsedRun, trace);

      const sandboxId =
        typeof body.sandbox_id === "string" && body.sandbox_id.trim()
          ? body.sandbox_id.trim()
          : parsedRun.sandbox_id;
      const boatApiKey = env.BOAT_API_KEY?.trim() ?? "";
      let deletedSandbox: string | null = null;
      // A VM that still has planned runs left sends delete_sandbox: false.
      if (sandboxId && boatApiKey && body.delete_sandbox !== false) {
        const boatClient = new BoatClient({ apiKey: boatApiKey, fetchImpl });
        try {
          await boatClient.deleteSandbox(sandboxId);
          deletedSandbox = sandboxId;
        } catch {
          try {
            await boatClient.deleteSandbox(sandboxId);
            deletedSandbox = sandboxId;
          } catch {
            // TTL acts as final safety net.
          }
        }
      }

      return jsonResponse({
        ok: true,
        run_id: parsedRun.id,
        outcome: parsedRun.outcome,
        deleted_sandbox: deletedSandbox,
      });
    }

    // Internal per-agent Worker fan-out endpoint (1 fresh Worker invocation per agent).
    if (method === "POST" && pathname === "/api/internal/run-agent") {
      const verdaApiKey = env.VERDA_API_KEY?.trim() ?? "";
      const expectedToken = await computeInternalToken(verdaApiKey);
      if (request.headers.get("x-swarm-internal") !== expectedToken) {
        return jsonResponse({ error: "Unauthorized internal worker call." }, 401);
      }
      const payload = (await request.json()) as {
        configs: AgentRunConfig[];
        mode: "boat" | "local";
        vm_type: BoatVmType;
        boat_snapshot?: string;
        trace_urls: string[];
        callback_url?: string;
      };
      if (!Array.isArray(payload.configs) || payload.configs.length === 0) {
        return jsonResponse({ error: "configs must be a non-empty array." }, 400);
      }
      const result = await executeVmRuns({
        configs: payload.configs,
        traceUrls: Array.isArray(payload.trace_urls) ? payload.trace_urls : [],
        mode: payload.mode,
        vmType: payload.vm_type,
        boatSnapshot: payload.boat_snapshot,
        verdaApiKey,
        boatApiKey: env.BOAT_API_KEY?.trim() ?? "",
        callbackUrl: payload.callback_url,
        fetchImpl,
      });
      const runIds = payload.configs.map((c) => c.run_id);
      if (result.launched) {
        return jsonResponse({ ok: true, launched: true, run_ids: runIds, sandbox_id: result.sandboxId }, 202);
      }
      for (const item of result.results) {
        await saveRun(item.run, item.trace);
      }
      return jsonResponse({ ok: true, run_ids: runIds, outcomes: result.results.map((r) => r.run.outcome) });
    }

    if (method === "POST" && pathname === "/experiments/run") {
      let body: Record<string, unknown>;
      try {
        const parsed: unknown = await request.json();
        if (!isRecord(parsed)) {
          return jsonResponse({ error: "Request JSON body must be an object." }, 400);
        }
        body = parsed;
      } catch {
        return jsonResponse({ error: "Invalid JSON body." }, 400);
      }

      const rawMode = body.mode;
      if (rawMode !== undefined && rawMode !== "boat" && rawMode !== "local") {
        return jsonResponse({ error: "mode must be 'boat' or 'local'." }, 400);
      }
      const rawSandboxInBoat = body.sandbox_in_boat;
      if (rawSandboxInBoat !== undefined && typeof rawSandboxInBoat !== "boolean") {
        return jsonResponse({ error: "sandbox_in_boat must be a boolean." }, 400);
      }
      const mode: "boat" | "local" = rawMode ?? (rawSandboxInBoat === true ? "boat" : "local");

      const agentCount = typeof body.agent_count === "number" ? body.agent_count : 3;
      if (!Number.isInteger(agentCount) || agentCount < 1 || agentCount > 100) {
        return jsonResponse({ error: "agent_count must be an integer between 1 and 100." }, 400);
      }
      // agent_count = parallel VMs; each VM works through runs_per_vm runs back to back.
      const runsPerVm = typeof body.runs_per_vm === "number" ? body.runs_per_vm : 1;
      if (!Number.isInteger(runsPerVm) || runsPerVm < 1 || runsPerVm > MAX_RUNS_PER_VM) {
        return jsonResponse(
          { error: `runs_per_vm must be an integer between 1 and ${MAX_RUNS_PER_VM}.` },
          400,
        );
      }
      const plannedRuns = agentCount * runsPerVm;

      const seed =
        typeof body.seed === "number" && Number.isInteger(body.seed)
          ? body.seed
          : Math.floor(Date.now() % 1_000_000);
      const name =
        typeof body.name === "string" && body.name.trim() ? body.name.trim() : `Pricing experiment (${mode})`;
      const vmTypeRaw = body.vm_type;
      const vmType: BoatVmType =
        vmTypeRaw === "small" || vmTypeRaw === "default" || vmTypeRaw === "large" || vmTypeRaw === "xlarge"
          ? vmTypeRaw
          : "small";

      const verdaApiKey = env.VERDA_API_KEY?.trim() ?? "";
      const verdaBaseUrl = env.VERDA_BASE_URL?.trim() || DEFAULT_VERDA_BASE_URL;
      if (!verdaApiKey) {
        return jsonResponse({ error: "Missing VERDA_API_KEY secret on swarm Worker." }, 400);
      }

      const boatApiKey = env.BOAT_API_KEY?.trim() ?? "";
      let boatSnapshot: string | undefined;
      if (mode === "boat") {
        if (!boatApiKey) {
          return jsonResponse({ error: "Missing BOAT_API_KEY secret on swarm Worker." }, 400);
        }
        const snapJob = await repo.getSnapshotJob();
        boatSnapshot =
          typeof body.boat_snapshot === "string" && body.boat_snapshot.trim()
            ? body.boat_snapshot.trim()
            : env.BOAT_SNAPSHOT?.trim() || snapJob.result?.snapshotName || undefined;
        if (!boatSnapshot && body.allow_base_image !== true) {
          return jsonResponse(
            { error: "Missing BOAT_SNAPSHOT. Build one or pass boat_snapshot / allow_base_image=true." },
            400,
          );
        }
      }

      let targetOrigin: string | undefined;
      if (body.target_origin === undefined) {
        targetOrigin = env.MOCK_API_URL?.trim() || DEFAULT_TARGET_ORIGIN;
      } else if (body.target_origin === null || body.target_origin === "") {
        targetOrigin = undefined;
      } else if (typeof body.target_origin === "string") {
        try {
          targetOrigin = new URL(body.target_origin).origin;
        } catch {
          return jsonResponse({ error: `Invalid target_origin URL '${body.target_origin}'.` }, 400);
        }
      } else {
        return jsonResponse(
          { error: "target_origin must be an http(s) URL string, empty string, or null." },
          400,
        );
      }

      let personasOverride: typeof DEFAULT_PERSONAS | undefined;
      if (typeof body.persona_id === "string" && body.persona_id.trim()) {
        const matched = DEFAULT_PERSONAS.find((p) => p.persona_id === body.persona_id);
        if (!matched) {
          return jsonResponse({ error: `Unknown persona_id '${body.persona_id}'.` }, 400);
        }
        personasOverride = [matched];
      }

      const budgetCentsOverride =
        typeof body.budget_cents === "number" && Number.isInteger(body.budget_cents) && body.budget_cents >= 0
          ? body.budget_cents
          : undefined;
      const promptVariantOverride =
        typeof body.prompt_variant === "number" &&
        Number.isInteger(body.prompt_variant) &&
        body.prompt_variant >= 0
          ? body.prompt_variant
          : undefined;
      const maxStepsOverride =
        typeof body.max_steps === "number" &&
        Number.isInteger(body.max_steps) &&
        body.max_steps >= 1 &&
        body.max_steps <= 30
          ? body.max_steps
          : 12;

      let experiment: Experiment;
      try {
        experiment = createExperiment({
          id: typeof body.id === "string" ? body.id : undefined,
          name,
          seed,
          variants: Array.isArray(body.variants) ? (body.variants as VariantDraft[]) : undefined,
          parent_experiment_id:
            typeof body.parent_experiment_id === "string" ? body.parent_experiment_id : null,
          notes: typeof body.notes === "string" ? body.notes : undefined,
        });
      } catch (err) {
        return jsonResponse(
          { error: err instanceof Error ? err.message : "Invalid experiment parameters." },
          400,
        );
      }

      if (targetOrigin) {
        const hydrated = await registerMockExperiment(targetOrigin, experiment, {
          adminKey: env.MOCK_ADMIN_KEY,
          fetchImpl,
        });
        if (hydrated) {
          try {
            experiment = Experiment.parse({ ...hydrated, status: "running" });
          } catch {
            // Keep locally validated experiment if mock returned a partial shape.
          }
        }
      }

      const runningExp = await repo.saveExperiment({ ...experiment, status: "running" }, plannedRuns);
      const requestedModels = resolveModels(body.models);
      const plans = planAgentAssignments(runningExp, {
        agentCount: plannedRuns,
        models: requestedModels,
        fallbackModelPool:
          requestedModels && requestedModels.length > 1
            ? requestedModels
            : [...(requestedModels ?? []), ...DEFAULT_VERDA_MODELS],
        personas: personasOverride,
        promptVariant: promptVariantOverride,
        budgetCentsOverride,
        maxSteps: maxStepsOverride,
        verdaBaseUrl,
        browserMode: mode === "local" ? "http" : "playwright",
        headless: mode === "local",
        missions: Array.isArray(body.missions)
          ? body.missions.filter((m): m is string => typeof m === "string" && m.trim().length > 0)
          : undefined,
        targetOrigin,
        targetVendorNames: Array.isArray(body.target_vendor_names)
          ? body.target_vendor_names.filter((v): v is string => typeof v === "string")
          : undefined,
      });

      if (targetOrigin) {
        await Promise.all(
          plans.map(async (plan) => {
            const session = await createMockSession(
              targetOrigin,
              {
                experiment_id: runningExp.id,
                variant_id: plan.variant.id,
                run_id: plan.runId,
              },
              { adminKey: env.MOCK_ADMIN_KEY, fetchImpl },
            );
            if (session) {
              const existing = plan.config.browser.extra_headers_by_origin?.[targetOrigin] ?? {};
              plan.config.browser.extra_headers_by_origin = {
                ...plan.config.browser.extra_headers_by_origin,
                [targetOrigin]: {
                  ...existing,
                  [session.header_name]: session.header_value,
                },
              };
            }
          }),
        );
      }

      const origin = url.origin;
      const publicPrefix = sanitizeForwardedPrefix(request.headers.get("x-forwarded-prefix"));
      const callbackBase = env.SWARM_PUBLIC_URL?.trim().replace(/\/+$/, "") || `${origin}${publicPrefix}`;
      const callbackUrl = mode === "boat" ? `${callbackBase}/api/boat-callback` : undefined;
      const internalToken = await computeInternalToken(verdaApiKey);
      const maxConcurrency =
        typeof body.max_concurrency === "number" &&
        Number.isInteger(body.max_concurrency) &&
        body.max_concurrency >= 1
          ? Math.min(mode === "boat" ? 10 : 25, body.max_concurrency)
          : mode === "local"
            ? 12
            : 8;

      await attachLiveReporting(plans, runningExp, agentCount, { ...liveOptions, verdaBaseUrl });
      const vmGroups = groupRunsByVm(plans, agentCount);
      const traceUrlFor = (runId: string): string =>
        `${origin}${publicPrefix}/traces/${encodeURIComponent(runningExp.id)}/${encodeURIComponent(runId)}`;

      const dispatchAll = async (): Promise<void> => {
        // Respect Boat's starts-per-minute quota (typically 30/min) when dispatching large Boat batches
        // so VMs 31..50 are paced cleanly instead of failing with HTTP 429 or stranding the experiment.
        let boatLaunchSpacingMs = 0;
        if (mode === "boat" && vmGroups.length > 15 && boatApiKey) {
          try {
            const limits = await new BoatClient({ apiKey: boatApiKey, fetchImpl }).getLimits();
            const safeRate = Math.max(1, limits.startsPerMinute - 3);
            if (vmGroups.length > Math.max(1, limits.minuteRemaining - 2)) {
              boatLaunchSpacingMs = Math.ceil(60_000 / safeRate);
            }
          } catch {
            boatLaunchSpacingMs = 2_200;
          }
        }
        let nextLaunchSlotAt = Date.now();
        const acquireBoatLaunchSlot = async (): Promise<void> => {
          if (boatLaunchSpacingMs <= 0) return;
          const nowMs = Date.now();
          const waitMs = Math.max(0, nextLaunchSlotAt - nowMs);
          nextLaunchSlotAt = Math.max(nowMs, nextLaunchSlotAt) + boatLaunchSpacingMs;
          if (waitMs > 0) {
            await new Promise((resolve) => setTimeout(resolve, waitMs));
          }
        };

        const recordGroupError = async (group: typeof plans, reason: string): Promise<void> => {
          for (const plan of group) {
            const errItem = buildErrorRecord(
              plan.config,
              null,
              new Date().toISOString(),
              new Date().toISOString(),
              reason,
              traceUrlFor(plan.runId),
            );
            await saveRun(errItem.run, errItem.trace);
          }
        };

        let nextIdx = 0;
        const workerCount = Math.min(vmGroups.length, maxConcurrency);
        const runWorker = async (): Promise<void> => {
          while (true) {
            const idx = nextIdx;
            if (idx >= vmGroups.length) return;
            nextIdx += 1;
            const group = vmGroups[idx];
            if (!group || group.length === 0) continue;
            await acquireBoatLaunchSlot();
            try {
              // Fan out each VM slot to its own Worker invocation so subrequest limits apply per VM.
              const resp = await fetchImpl(`${origin}/api/internal/run-agent`, {
                method: "POST",
                headers: {
                  "Content-Type": "application/json",
                  "x-swarm-internal": internalToken,
                },
                body: JSON.stringify({
                  configs: group.map((plan) => plan.config),
                  trace_urls: group.map((plan) => traceUrlFor(plan.runId)),
                  mode,
                  vm_type: vmType,
                  boat_snapshot: boatSnapshot,
                  callback_url: callbackUrl,
                }),
              });
              if (!resp.ok) {
                const errText = await resp.text();
                await recordGroupError(
                  group,
                  `Worker fan-out failed (HTTP ${resp.status}): ${errText.slice(0, 300)}`,
                );
              }
            } catch (err) {
              const errMsg = redactSecret(err instanceof Error ? err.message : String(err), verdaApiKey);
              await recordGroupError(group, errMsg.slice(0, 400));
            }
          }
        };
        await Promise.all(Array.from({ length: workerCount }, () => runWorker()));
        if (mode === "local") {
          const latest = await repo.getExperiment(runningExp.id);
          if (latest && latest.source === "live" && latest.experiment.status !== "done") {
            await repo.saveExperiment({ ...latest.experiment, status: "done" }, plans.length);
          }
        }
      };

      if (ctx) {
        ctx.waitUntil(dispatchAll());
      } else {
        await dispatchAll();
      }

      return jsonResponse(
        { experiment: runningExp, status: "running", planned_runs: plans.length, runs_per_vm: runsPerVm },
        202,
      );
    }

    return jsonResponse({ error: `Route not found: ${method} ${pathname}` }, 404);
  } catch (err) {
    const message = err instanceof Error ? err.message : "Internal server error.";
    return jsonResponse({ error: message }, 500);
  }
}

export default {
  async fetch(request: Request, env: SwarmWorkerEnv, ctx: ExecutionContext): Promise<Response> {
    return handleSwarmWorkerRequest(request, env, ctx);
  },
};
