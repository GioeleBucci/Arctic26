import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { pathToFileURL } from "node:url";
import type { Experiment } from "@arctic/contracts";
import { BoatClient, type BoatVmType } from "../boat/client.ts";
import { DEFAULT_VERDA_MODELS, type VerdaModelSpec } from "../orchestrator/prompts.ts";
import {
  createExperiment,
  type RunExperimentOptions,
  runExperiment,
  type VariantDraft,
} from "../orchestrator/scheduler.ts";
import { SwarmStore } from "./store.ts";

export interface SwarmServerOptions {
  store?: SwarmStore;
  port?: number;
  host?: string;
  publicBaseUrl?: string;
  executeExperiment?: (options: RunExperimentOptions) => ReturnType<typeof runExperiment>;
}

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
  const activeJobs = new Map<string, Promise<void>>();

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
        const mode: "boat" | "local" = rawMode ?? "boat";
        const agentCount = typeof body.agent_count === "number" ? body.agent_count : 3;
        if (!Number.isInteger(agentCount) || agentCount < 1 || agentCount > 200) {
          sendJson(res, 400, { error: "agent_count must be an integer between 1 and 200." });
          return;
        }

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

        let targetOrigin: string | undefined;
        if (body.target_origin !== undefined) {
          if (typeof body.target_origin !== "string") {
            sendJson(res, 400, { error: "target_origin must be an http(s) URL string." });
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

        const verdaApiKey = process.env.VERDA_API_KEY ?? "";
        if (!verdaApiKey && !options.executeExperiment) {
          sendJson(res, 400, {
            error: "Missing VERDA_API_KEY in server environment. Add VERDA_API_KEY to .env.",
          });
          return;
        }

        let boatClient: BoatClient | undefined;
        let boatSnapshot: string | undefined;
        if (mode === "boat" && !options.executeExperiment) {
          const boatApiKey = process.env.BOAT_API_KEY ?? "";
          boatSnapshot =
            typeof body.boat_snapshot === "string" && body.boat_snapshot.trim()
              ? body.boat_snapshot.trim()
              : process.env.BOAT_SNAPSHOT?.trim() || undefined;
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
          boatClient = new BoatClient({ apiKey: boatApiKey });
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
          missions: Array.isArray(body.missions)
            ? body.missions.filter((m): m is string => typeof m === "string" && m.trim().length > 0)
            : undefined,
          boatClient,
          boatSnapshot,
          vmType,
          verdaApiKey,
          maxConcurrency: typeof body.max_concurrency === "number" ? body.max_concurrency : undefined,
          targetOrigin,
          targetVendorNames: Array.isArray(body.target_vendor_names)
            ? body.target_vendor_names.filter((v): v is string => typeof v === "string")
            : undefined,
          headless: mode === "local",
          traceBaseUrl,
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
            store.saveExperiment({
              ...runningExp,
              status: "done",
              notes: `${runningExp.notes} (stopped with error)`,
            });
          })
          .finally(() => {
            activeJobs.delete(runningExp.id);
          });

        activeJobs.set(runningExp.id, job);
        sendJson(res, 202, {
          experiment: runningExp,
          status: "running",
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
