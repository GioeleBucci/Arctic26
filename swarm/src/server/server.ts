import { existsSync, readFileSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { Experiment } from "@arctic/contracts";
import { BoatClient, type BoatLimits, type BoatVmType, type FetchLike } from "../boat/client.ts";
import { type BuildSnapshotResult, buildGoldenSnapshot } from "../boat/snapshot.ts";
import { checkMockHealth, DEFAULT_TARGET_ORIGIN } from "../orchestrator/mock-client.ts";
import {
  DEFAULT_MISSIONS,
  DEFAULT_PERSONAS,
  DEFAULT_VERDA_BASE_URL,
  DEFAULT_VERDA_MODELS,
  MASTER_PROMPT_PARAPHRASES,
  type VerdaModelSpec,
} from "../orchestrator/prompts.ts";
import {
  createExperiment,
  type RunExperimentOptions,
  runExperiment,
  type VariantDraft,
} from "../orchestrator/scheduler.ts";
import { SwarmStore } from "./store.ts";
import { renderWorkbenchHtml } from "./workbench.ts";

export interface SwarmServerOptions {
  store?: SwarmStore;
  port?: number;
  host?: string;
  publicBaseUrl?: string;
  envFilePath?: string;
  envOverrides?: Record<string, string | undefined>;
  fetchImpl?: FetchLike;
  executeExperiment?: (options: RunExperimentOptions) => ReturnType<typeof runExperiment>;
  buildSnapshot?: typeof buildGoldenSnapshot;
}

const DEFAULT_REPO_ENV_PATH = fileURLToPath(new URL("../../../.env", import.meta.url));
const EXP_ID_RE = /^exp_[A-Za-z0-9]+$/;
const RUN_ID_RE = /^run_[A-Za-z0-9]+$/;
const MAX_BODY_BYTES = 256 * 1024;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Content-Length": Buffer.byteLength(body),
  });
  res.end(body);
}

function sendHtml(res: ServerResponse, status: number, html: string): void {
  res.writeHead(status, {
    "Content-Type": "text/html; charset=utf-8",
    "Content-Length": Buffer.byteLength(html),
  });
  res.end(html);
}

function parseDotEnv(content: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const eqIdx = line.indexOf("=");
    if (eqIdx <= 0) continue;
    const key = line.slice(0, eqIdx).trim();
    let value = line.slice(eqIdx + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    out[key] = value;
  }
  return out;
}

function resolveRuntimeEnv(options: SwarmServerOptions): Record<string, string> {
  const filePath = options.envFilePath ?? DEFAULT_REPO_ENV_PATH;
  const fromFile = existsSync(filePath) ? parseDotEnv(readFileSync(filePath, "utf8")) : {};
  const resolved: Record<string, string> = {};
  for (const [key, value] of Object.entries(fromFile)) {
    if (value) resolved[key] = value;
  }
  for (const [key, value] of Object.entries(process.env)) {
    if (value) resolved[key] = value;
  }
  if (options.envOverrides) {
    for (const [key, value] of Object.entries(options.envOverrides)) {
      if (value === undefined) {
        delete resolved[key];
      } else {
        resolved[key] = value;
      }
    }
  }
  return resolved;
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

async function readJsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let totalBytes = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk));
    totalBytes += buf.length;
    if (totalBytes > MAX_BODY_BYTES) {
      throw new Error("Request body exceeds 256 KiB limit.");
    }
    chunks.push(buf);
  }
  const text = Buffer.concat(chunks).toString("utf8").trim();
  if (!text) return {};
  const parsed: unknown = JSON.parse(text);
  if (!isRecord(parsed)) {
    throw new Error("Request JSON body must be an object.");
  }
  return parsed;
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
          price_per_1m_in_cents: 50,
          price_per_1m_out_cents: 150,
        },
      );
    } else if (isRecord(item) && typeof item.id === "string" && item.id.trim()) {
      resolved.push({
        id: item.id.trim(),
        label: typeof item.label === "string" ? item.label : item.id.trim(),
        temperature: typeof item.temperature === "number" ? item.temperature : 0.4,
        price_per_1m_in_cents:
          typeof item.price_per_1m_in_cents === "number" ? Math.round(item.price_per_1m_in_cents) : 50,
        price_per_1m_out_cents:
          typeof item.price_per_1m_out_cents === "number" ? Math.round(item.price_per_1m_out_cents) : 150,
      });
    }
  }
  return resolved.length > 0 ? resolved : undefined;
}

export function createSwarmServer(options: SwarmServerOptions = {}): {
  server: Server;
  store: SwarmStore;
} {
  const store = options.store ?? new SwarmStore();
  const executeExperiment = options.executeExperiment ?? runExperiment;
  const runBuildSnapshot = options.buildSnapshot ?? buildGoldenSnapshot;
  const fetchImpl = options.fetchImpl ?? globalThis.fetch.bind(globalThis);
  const activeJobs = new Map<string, Promise<void>>();
  let lastBuiltSnapshot: string | undefined;
  let snapshotJob: {
    status: "idle" | "running" | "done" | "error";
    logs: string[];
    result: BuildSnapshotResult | null;
    error: string | null;
  } = {
    status: "idle",
    logs: [],
    result: null,
    error: null,
  };

  const server = createServer(async (req, res) => {
    try {
      const method = req.method ?? "GET";
      if (method === "OPTIONS") {
        res.writeHead(204, {
          "Access-Control-Allow-Origin": "*",
          "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
          "Access-Control-Allow-Headers": "Content-Type",
        });
        res.end();
        return;
      }

      const hostHeader = req.headers.host ?? "127.0.0.1:4002";
      const parsedUrl = new URL(req.url ?? "/", `http://${hostHeader}`);
      const pathname = parsedUrl.pathname.replace(/\/+$/, "") || "/";

      if (method === "GET" && pathname === "/") {
        sendHtml(res, 200, renderWorkbenchHtml());
        return;
      }

      if (method === "GET" && pathname === "/api/preflight") {
        const env = resolveRuntimeEnv(options);
        const boatApiKey = env.BOAT_API_KEY ?? "";
        const verdaApiKey = env.VERDA_API_KEY ?? "";
        const verdaBaseUrl = env.VERDA_BASE_URL ?? DEFAULT_VERDA_BASE_URL;
        const boatSnapshot = env.BOAT_SNAPSHOT || lastBuiltSnapshot || null;

        let boatStatus: { ok: true; limits: Omit<BoatLimits, "raw"> } | { ok: false; error: string };
        if (!boatApiKey) {
          boatStatus = { ok: false, error: "BOAT_API_KEY is missing in .env." };
        } else {
          try {
            const client = new BoatClient({ apiKey: boatApiKey, fetchImpl });
            const limits = await client.getLimits();
            boatStatus = {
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
            boatStatus = {
              ok: false,
              error: err instanceof Error ? err.message : String(err),
            };
          }
        }

        const verdaStatus = verdaApiKey
          ? await fetchVerdaModels(verdaBaseUrl, verdaApiKey, fetchImpl)
          : { ok: false as const, error: "VERDA_API_KEY is missing in .env." };

        const targetOrigin = env.MOCK_API_URL || DEFAULT_TARGET_ORIGIN;
        const mockStatus = await checkMockHealth(targetOrigin, fetchImpl);

        sendJson(res, 200, {
          env: {
            local_only: env.SWARM_LOCAL_ONLY === "1",
            realtime_url: env.REALTIME_URL || null,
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
        return;
      }

      if (method === "GET" && pathname === "/api/snapshot/status") {
        sendJson(res, 200, snapshotJob);
        return;
      }

      if (method === "POST" && pathname === "/api/snapshot/build") {
        if (snapshotJob.status === "running") {
          sendJson(res, 409, { error: "A snapshot build is already running." });
          return;
        }
        let body: Record<string, unknown>;
        try {
          body = await readJsonBody(req);
        } catch (err) {
          sendJson(res, 400, { error: err instanceof Error ? err.message : "Invalid JSON body." });
          return;
        }
        const env = resolveRuntimeEnv(options);
        const boatApiKey = env.BOAT_API_KEY ?? "";
        if (!boatApiKey) {
          sendJson(res, 400, { error: "Missing BOAT_API_KEY in .env." });
          return;
        }
        const snapshotName =
          typeof body.name === "string" && body.name.trim()
            ? body.name.trim()
            : env.BOAT_SNAPSHOT || "shadow-market-buyer-v1";
        const vmTypeRaw = body.vm_type;
        if (
          vmTypeRaw !== undefined &&
          vmTypeRaw !== "small" &&
          vmTypeRaw !== "default" &&
          vmTypeRaw !== "large" &&
          vmTypeRaw !== "xlarge"
        ) {
          sendJson(res, 400, { error: "vm_type must be one of small, default, large, or xlarge." });
          return;
        }
        const vmType: BoatVmType = vmTypeRaw ?? "small";

        snapshotJob = { status: "running", logs: [], result: null, error: null };
        const client = new BoatClient({ apiKey: boatApiKey, fetchImpl });
        void runBuildSnapshot({
          client,
          snapshotName,
          vmType,
          log: (line) => {
            snapshotJob.logs.push(line);
          },
        })
          .then((result) => {
            lastBuiltSnapshot = result.snapshotName;
            snapshotJob = {
              status: "done",
              logs: [...snapshotJob.logs, `Golden snapshot ready: ${result.snapshotName}`],
              result,
              error: null,
            };
          })
          .catch((err) => {
            snapshotJob = {
              status: "error",
              logs: snapshotJob.logs,
              result: null,
              error: err instanceof Error ? err.message : String(err),
            };
          });

        sendJson(res, 202, { status: "running", name: snapshotName, vm_type: vmType });
        return;
      }

      if (method === "GET" && pathname === "/health") {
        sendJson(res, 200, {
          ok: true,
          service: "swarm",
          fixture_mode: store.fixtureMode,
          active_jobs: [...activeJobs.keys()],
        });
        return;
      }

      if (method === "GET" && pathname === "/experiments") {
        const result = store.listExperiments();
        sendJson(res, 200, result);
        return;
      }

      const expMatch = /^\/experiments\/([^/]+)$/.exec(pathname);
      if (method === "GET" && expMatch?.[1]) {
        const expId = decodeURIComponent(expMatch[1]);
        if (!EXP_ID_RE.test(expId)) {
          sendJson(res, 400, { error: `Invalid experiment id '${expId}'.` });
          return;
        }
        const found = store.getExperiment(expId);
        if (!found) {
          sendJson(res, 404, { error: `Experiment '${expId}' not found.` });
          return;
        }
        sendJson(res, 200, found);
        return;
      }

      const expRunsMatch = /^\/experiments\/([^/]+)\/runs$/.exec(pathname);
      if (method === "GET" && expRunsMatch?.[1]) {
        const expId = decodeURIComponent(expRunsMatch[1]);
        if (!EXP_ID_RE.test(expId)) {
          sendJson(res, 400, { error: `Invalid experiment id '${expId}'.` });
          return;
        }
        const found = store.listRunsForExperiment(expId);
        if (!found) {
          sendJson(res, 404, { error: `Experiment '${expId}' not found.` });
          return;
        }
        sendJson(res, 200, { experiment_id: expId, ...found });
        return;
      }

      if (method === "GET" && pathname === "/runs") {
        const expIdFilter = parsedUrl.searchParams.get("experiment_id");
        if (expIdFilter) {
          if (!EXP_ID_RE.test(expIdFilter)) {
            sendJson(res, 400, { error: `Invalid experiment_id '${expIdFilter}'.` });
            return;
          }
          const found = store.listRunsForExperiment(expIdFilter);
          if (!found) {
            sendJson(res, 404, { error: `Experiment '${expIdFilter}' not found.` });
            return;
          }
          sendJson(res, 200, found);
          return;
        }
        sendJson(res, 200, store.listAllRuns());
        return;
      }

      const traceMatch = /^\/traces\/([^/]+)\/([^/]+)$/.exec(pathname);
      if (method === "GET" && traceMatch?.[1] && traceMatch[2]) {
        const expId = decodeURIComponent(traceMatch[1]);
        const runId = decodeURIComponent(traceMatch[2]);
        if (!EXP_ID_RE.test(expId) || !RUN_ID_RE.test(runId)) {
          sendJson(res, 400, { error: "Invalid experiment_id or run_id." });
          return;
        }
        const trace = store.readTrace(expId, runId);
        if (!trace) {
          sendJson(res, 404, { error: `Trace not found for ${expId}/${runId}.` });
          return;
        }
        sendJson(res, 200, trace);
        return;
      }

      if (method === "POST" && pathname === "/experiments/run") {
        let body: Record<string, unknown>;
        try {
          body = await readJsonBody(req);
        } catch (err) {
          sendJson(res, 400, { error: err instanceof Error ? err.message : "Invalid JSON body." });
          return;
        }

        const rawMode = body.mode;
        if (rawMode !== undefined && rawMode !== "boat" && rawMode !== "local") {
          sendJson(res, 400, { error: "mode must be 'boat' or 'local'." });
          return;
        }
        const rawSandboxInBoat = body.sandbox_in_boat;
        if (rawSandboxInBoat !== undefined && typeof rawSandboxInBoat !== "boolean") {
          sendJson(res, 400, { error: "sandbox_in_boat must be a boolean." });
          return;
        }
        const runtimeEnv = resolveRuntimeEnv(options);
        // SWARM_LOCAL_ONLY=1 (set by `mise run local`) keeps every run on this machine and caps the
        // agent count, so a dashboard click never starts Boat VMs or a large Verda bill by accident.
        const localOnly = runtimeEnv.SWARM_LOCAL_ONLY === "1";
        const requestedMode: "boat" | "local" = rawMode ?? (rawSandboxInBoat === true ? "boat" : "local");
        const mode: "boat" | "local" = localOnly ? "local" : requestedMode;
        const requestedAgents = typeof body.agent_count === "number" ? body.agent_count : 3;
        if (!Number.isInteger(requestedAgents) || requestedAgents < 1 || requestedAgents > 200) {
          sendJson(res, 400, { error: "agent_count must be an integer between 1 and 200." });
          return;
        }
        const localMax = Math.max(1, Number(runtimeEnv.SWARM_LOCAL_MAX_AGENTS ?? 1) || 1);
        const agentCount = localOnly ? Math.min(requestedAgents, localMax) : requestedAgents;

        const seed =
          typeof body.seed === "number" && Number.isInteger(body.seed)
            ? body.seed
            : Math.floor(Date.now() % 1_000_000);
        const name =
          typeof body.name === "string" && body.name.trim()
            ? body.name.trim()
            : `Pricing experiment (${mode})`;
        const vmTypeRaw = body.vm_type;
        if (
          vmTypeRaw !== undefined &&
          vmTypeRaw !== "small" &&
          vmTypeRaw !== "default" &&
          vmTypeRaw !== "large" &&
          vmTypeRaw !== "xlarge"
        ) {
          sendJson(res, 400, { error: "vm_type must be one of small, default, large, or xlarge." });
          return;
        }
        const vmType: BoatVmType = vmTypeRaw ?? "small";

        if (
          body.max_concurrency !== undefined &&
          (typeof body.max_concurrency !== "number" ||
            !Number.isInteger(body.max_concurrency) ||
            body.max_concurrency < 1)
        ) {
          sendJson(res, 400, { error: "max_concurrency must be a positive integer." });
          return;
        }

        const env = resolveRuntimeEnv(options);
        let targetOrigin: string | undefined;
        if (body.target_origin === undefined) {
          targetOrigin = env.MOCK_API_URL || DEFAULT_TARGET_ORIGIN;
        } else if (body.target_origin === null || body.target_origin === "") {
          targetOrigin = undefined;
        } else {
          if (typeof body.target_origin !== "string") {
            sendJson(res, 400, {
              error: "target_origin must be an http(s) URL string, empty string, or null.",
            });
            return;
          }
          try {
            const parsedOrigin = new URL(body.target_origin);
            if (parsedOrigin.protocol !== "http:" && parsedOrigin.protocol !== "https:") {
              throw new Error("invalid protocol");
            }
            targetOrigin = parsedOrigin.origin;
          } catch {
            sendJson(res, 400, { error: `Invalid target_origin URL '${body.target_origin}'.` });
            return;
          }
        }

        const verdaApiKey = env.VERDA_API_KEY ?? "";
        const verdaBaseUrl = env.VERDA_BASE_URL ?? DEFAULT_VERDA_BASE_URL;
        if (!verdaApiKey && !options.executeExperiment) {
          sendJson(res, 400, {
            error: "Missing VERDA_API_KEY in server environment. Add VERDA_API_KEY to .env.",
          });
          return;
        }

        let personasOverride: typeof DEFAULT_PERSONAS | undefined;
        if (body.persona_id !== undefined) {
          if (typeof body.persona_id !== "string") {
            sendJson(res, 400, { error: "persona_id must be a string." });
            return;
          }
          const matchedPersona = DEFAULT_PERSONAS.find((p) => p.persona_id === body.persona_id);
          if (!matchedPersona) {
            sendJson(res, 400, { error: `Unknown persona_id '${body.persona_id}'.` });
            return;
          }
          personasOverride = [matchedPersona];
        }

        let budgetCentsOverride: number | undefined;
        if (body.budget_cents !== undefined) {
          if (
            typeof body.budget_cents !== "number" ||
            !Number.isInteger(body.budget_cents) ||
            body.budget_cents < 0
          ) {
            sendJson(res, 400, { error: "budget_cents must be a non-negative integer." });
            return;
          }
          budgetCentsOverride = body.budget_cents;
        }

        let promptVariantOverride: number | undefined;
        if (body.prompt_variant !== undefined) {
          if (
            typeof body.prompt_variant !== "number" ||
            !Number.isInteger(body.prompt_variant) ||
            body.prompt_variant < 0
          ) {
            sendJson(res, 400, { error: "prompt_variant must be a non-negative integer." });
            return;
          }
          promptVariantOverride = body.prompt_variant;
        }

        let maxStepsOverride: number | undefined;
        if (body.max_steps !== undefined) {
          if (
            typeof body.max_steps !== "number" ||
            !Number.isInteger(body.max_steps) ||
            body.max_steps < 1 ||
            body.max_steps > 30
          ) {
            sendJson(res, 400, { error: "max_steps must be an integer between 1 and 30." });
            return;
          }
          maxStepsOverride = body.max_steps;
        }

        let boatClient: BoatClient | undefined;
        let boatSnapshot: string | undefined;
        if (mode === "boat" && !options.executeExperiment) {
          const boatApiKey = env.BOAT_API_KEY ?? "";
          boatSnapshot =
            typeof body.boat_snapshot === "string" && body.boat_snapshot.trim()
              ? body.boat_snapshot.trim()
              : env.BOAT_SNAPSHOT?.trim() || lastBuiltSnapshot || undefined;
          if (!boatApiKey) {
            sendJson(res, 400, {
              error: "Missing BOAT_API_KEY in server environment. Use mode='local' or set BOAT_API_KEY.",
            });
            return;
          }
          if (!boatSnapshot && body.allow_base_image !== true) {
            sendJson(res, 400, {
              error:
                "Missing BOAT_SNAPSHOT. Build one with `pnpm --filter @arctic/swarm snapshot:build`, pass boat_snapshot, or set allow_base_image=true.",
            });
            return;
          }
          boatClient = new BoatClient({ apiKey: boatApiKey, fetchImpl });
        }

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
          sendJson(res, 400, {
            error: err instanceof Error ? err.message : "Invalid experiment parameters.",
          });
          return;
        }
        const runningExp = store.saveExperiment({ ...experiment, status: "running" });

        const traceBaseUrl = options.publicBaseUrl ?? `http://${hostHeader}`;
        const runOptions: RunExperimentOptions = {
          experiment: runningExp,
          mode,
          agentCount,
          models: resolveModels(body.models),
          personas: personasOverride,
          promptVariant: promptVariantOverride,
          budgetCentsOverride,
          maxSteps: maxStepsOverride,
          verdaBaseUrl,
          missions: Array.isArray(body.missions)
            ? body.missions.filter((m): m is string => typeof m === "string" && m.trim().length > 0)
            : undefined,
          boatClient,
          boatSnapshot,
          vmType,
          verdaApiKey,
          maxConcurrency: typeof body.max_concurrency === "number" ? body.max_concurrency : undefined,
          targetOrigin,
          mockAdminKey: env.MOCK_ADMIN_KEY,
          mockFetchImpl: fetchImpl,
          targetVendorNames: Array.isArray(body.target_vendor_names)
            ? body.target_vendor_names.filter((v): v is string => typeof v === "string")
            : undefined,
          headless: mode === "local",
          traceBaseUrl,
          live:
            env.REALTIME_URL && env.REALTIME_INGEST_KEY
              ? { realtimeUrl: env.REALTIME_URL, ingestKey: env.REALTIME_INGEST_KEY, verdaBaseUrl, fetchImpl }
              : null,
          onRunComplete: (run, trace) => {
            store.saveTrace(runningExp.id, run.id, trace);
            store.appendRun(runningExp.id, run);
          },
        };

        const syncMode = body.sync === true;
        if (syncMode) {
          try {
            const result = await executeExperiment(runOptions);
            store.saveExperiment(result.experiment);
            store.saveRuns(result.experiment.id, result.runs);
            sendJson(res, 200, {
              experiment: result.experiment,
              runs: result.runs,
              cleanup_errors: result.cleanupErrors,
            });
          } catch (err) {
            store.saveExperiment({
              ...runningExp,
              status: "done",
              notes: `${runningExp.notes} (stopped with error)`,
            });
            throw err;
          }
          return;
        }

        const job = executeExperiment(runOptions)
          .then((result) => {
            store.saveExperiment(result.experiment);
            store.saveRuns(result.experiment.id, result.runs);
          })
          .catch((err) => {
            console.error(`Experiment ${runningExp.id} failed:`, err);
            const rawMsg = err instanceof Error ? err.message : String(err);
            const safeMsg = verdaApiKey ? rawMsg.split(verdaApiKey).join("[REDACTED]") : rawMsg;
            store.saveExperiment({
              ...runningExp,
              status: "done",
              notes: `${runningExp.notes} (stopped with error: ${safeMsg.slice(0, 400)})`,
            });
          })
          .finally(() => {
            activeJobs.delete(runningExp.id);
          });

        activeJobs.set(runningExp.id, job);
        sendJson(res, 202, {
          experiment: runningExp,
          status: "running",
          planned_runs: agentCount,
          mode,
        });
        return;
      }

      sendJson(res, 404, { error: `Route not found: ${method} ${pathname}` });
    } catch (err) {
      const message = err instanceof Error ? err.message : "Internal server error.";
      sendJson(res, 500, { error: message });
    }
  });

  return { server, store };
}

async function main(): Promise<void> {
  const port = Number(process.env.SWARM_PORT ?? process.env.PORT ?? 4002);
  const host = process.env.SWARM_HOST ?? "127.0.0.1";
  const { server, store } = createSwarmServer({ port, host });
  server.listen(port, host, () => {
    console.log(`Swarm HTTP server listening at http://${host}:${port} (data: ${store.dataDir})`);
  });
}

const isMain = process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  await main();
}
