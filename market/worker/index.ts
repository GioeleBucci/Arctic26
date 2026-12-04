import { MarketRecordKind, MarketSource } from "@arctic/contracts";
import {
  getDemoCompetitorState,
  getMonitorById,
  listCompetitors,
  listMarketRecords,
  listMonitors,
  toPublicMonitorView,
} from "./db.ts";
import { type EnrichFromRunsRequest, enrichMarketFromAgentRuns } from "./enrich.ts";
import { type FetchFn, KeenableApiError, KeenableClient } from "./keenable.ts";
import {
  ensureCompetitorMonitor,
  handleKeenableWebhookRequest,
  renderControlledCompetitorHtml,
  type TriggerDashboardRequest,
  triggerMonitorFromDashboard,
} from "./monitors.ts";
import { syncMarketHistory } from "./sync.ts";

export interface Env {
  DB: D1Database;
  KEENABLE_API_KEY?: string;
  KEENABLE_WEBHOOK_SECRET?: string;
  KEENABLE_API_URL?: string;
}

const CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Market-Trigger-Key",
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      ...CORS_HEADERS,
    },
  });
}

function htmlResponse(html: string, status = 200): Response {
  return new Response(html, {
    status,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store, max-age=0",
    },
  });
}

async function parseOptionalJsonBody<T extends Record<string, unknown>>(request: Request): Promise<T> {
  const text = await request.text();
  if (!text.trim()) {
    return {} as T;
  }
  const parsed: unknown = JSON.parse(text);
  if (typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)) {
    return parsed as T;
  }
  throw new Error("Request body must be a JSON object.");
}

export function createMarketHandler(deps?: { fetchFn?: FetchFn }) {
  return {
    async fetch(request: Request, env: Env): Promise<Response> {
      const url = new URL(request.url);
      const workerOrigin = url.origin;

      if (request.method === "OPTIONS" && url.pathname.startsWith("/api/")) {
        return new Response(null, { status: 204, headers: CORS_HEADERS });
      }

      // Public controlled competitor pages watched by Keenable Page Monitor on stage.
      if (
        request.method === "GET" &&
        (url.pathname === "/demo-competitor" || url.pathname === "/demo-competitor/pricing")
      ) {
        const state = await getDemoCompetitorState(env.DB);
        return htmlResponse(renderControlledCompetitorHtml(state, url.pathname.endsWith("/pricing")));
      }

      if (request.method === "GET" && url.pathname === "/api/health") {
        let dbOk = false;
        try {
          const row = await env.DB.prepare("SELECT 1 AS ok").first<{ ok: number }>();
          dbOk = row?.ok === 1;
        } catch {
          dbOk = false;
        }
        return jsonResponse({
          ok: true,
          db: dbOk,
          keenable_key_configured: Boolean(env.KEENABLE_API_KEY?.trim()),
          webhook_secret_configured: Boolean(env.KEENABLE_WEBHOOK_SECRET?.trim()),
        });
      }

      if (request.method === "GET" && url.pathname === "/api/competitors") {
        const { competitors, fallback } = await listCompetitors(env.DB);
        return jsonResponse({
          competitors,
          meta: {
            total: competitors.length,
            db_fallback: fallback,
          },
        });
      }

      if (request.method === "GET" && url.pathname === "/api/records") {
        const rawKind = url.searchParams.get("kind");
        const rawSource = url.searchParams.get("source");
        const parsedKind = rawKind ? MarketRecordKind.safeParse(rawKind) : null;
        const parsedSource = rawSource ? MarketSource.safeParse(rawSource) : null;
        if (parsedKind && !parsedKind.success) {
          return jsonResponse({ error: "invalid_kind" }, 400);
        }
        if (parsedSource && !parsedSource.success) {
          return jsonResponse({ error: "invalid_source" }, 400);
        }

        const { records, dbFallback } = await listMarketRecords(env.DB, {
          competitorId: url.searchParams.get("competitor_id"),
          from: url.searchParams.get("from"),
          to: url.searchParams.get("to"),
          kind: parsedKind?.data ?? null,
          source: parsedSource?.data ?? null,
          excludeFixtures: url.searchParams.get("exclude_fixtures") === "true",
        });

        const fixtureCount = records.filter((r) => r.source === "fixture").length;
        const liveKeenableCount = records.filter((r) => r.source.startsWith("keenable_")).length;

        return jsonResponse({
          records,
          meta: {
            total: records.length,
            live_keenable_count: liveKeenableCount,
            fixture_count: fixtureCount,
            has_fixture_data: fixtureCount > 0,
            db_fallback: dbFallback,
          },
        });
      }

      if (request.method === "GET" && url.pathname === "/api/snapshot") {
        const [{ competitors, fallback: compFallback }, { records, dbFallback }, monitors, demoState] =
          await Promise.all([
            listCompetitors(env.DB),
            listMarketRecords(env.DB),
            listMonitors(env.DB),
            getDemoCompetitorState(env.DB),
          ]);

        const fixtureCount = records.filter((r) => r.source === "fixture").length;
        const liveKeenableCount = records.filter((r) => r.source.startsWith("keenable_")).length;

        return jsonResponse({
          competitors,
          records,
          monitors: monitors.map(toPublicMonitorView),
          demo_competitor: demoState,
          meta: {
            total_records: records.length,
            live_keenable_count: liveKeenableCount,
            fixture_count: fixtureCount,
            has_fixture_data: fixtureCount > 0,
            db_fallback: compFallback || dbFallback,
          },
        });
      }

      if (request.method === "GET" && url.pathname === "/api/monitors") {
        const monitors = await listMonitors(env.DB);
        const demoState = await getDemoCompetitorState(env.DB);
        return jsonResponse({
          monitors: monitors.map(toPublicMonitorView),
          demo_competitor: demoState,
        });
      }

      if (request.method === "POST" && url.pathname === "/api/monitors/setup") {
        const keenable = new KeenableClient({
          apiUrl: env.KEENABLE_API_URL,
          apiKey: env.KEENABLE_API_KEY,
          fetchFn: deps?.fetchFn,
        });
        if (!keenable.hasApiKey) {
          return jsonResponse(
            { error: "missing_api_key", message: "Set KEENABLE_API_KEY secret on Worker first." },
            503,
          );
        }
        try {
          const body = await parseOptionalJsonBody<{
            competitor_id?: string;
            target_url?: string;
            name?: string;
          }>(request);
          const result = await ensureCompetitorMonitor({
            db: env.DB,
            keenable,
            workerOrigin,
            competitorId: body.competitor_id,
            targetUrl: body.target_url,
            name: body.name,
            envWebhookSecret: env.KEENABLE_WEBHOOK_SECRET,
          });
          return jsonResponse({
            ok: true,
            created: result.created,
            note: result.note ?? null,
            monitor: toPublicMonitorView(result.monitor),
          });
        } catch (err) {
          const status = err instanceof KeenableApiError ? err.status : 500;
          return jsonResponse(
            { error: "monitor_setup_failed", message: err instanceof Error ? err.message : String(err) },
            status,
          );
        }
      }

      // Dashboard Trigger Endpoint: changes controlled competitor pricing & triggers Keenable monitor.
      if (request.method === "POST" && url.pathname === "/api/monitors/trigger") {
        const keenable = new KeenableClient({
          apiUrl: env.KEENABLE_API_URL,
          apiKey: env.KEENABLE_API_KEY,
          fetchFn: deps?.fetchFn,
        });
        try {
          const body = await parseOptionalJsonBody<TriggerDashboardRequest & Record<string, unknown>>(
            request,
          );
          const result = await triggerMonitorFromDashboard({
            db: env.DB,
            keenable,
            workerOrigin,
            body,
            envWebhookSecret: env.KEENABLE_WEBHOOK_SECRET,
          });
          return jsonResponse(result);
        } catch (err) {
          const status = err instanceof KeenableApiError ? err.status : 400;
          return jsonResponse(
            { error: "trigger_failed", message: err instanceof Error ? err.message : String(err) },
            status,
          );
        }
      }

      if (request.method === "GET" && url.pathname === "/api/monitors/poll") {
        const monitorId = url.searchParams.get("monitor_id");
        const runId = url.searchParams.get("run_id");
        if (!monitorId || !runId) {
          return jsonResponse({ error: "missing_parameters", message: "Pass monitor_id and run_id." }, 400);
        }
        const keenable = new KeenableClient({
          apiUrl: env.KEENABLE_API_URL,
          apiKey: env.KEENABLE_API_KEY,
          fetchFn: deps?.fetchFn,
        });
        if (!keenable.hasApiKey) {
          return jsonResponse({ error: "missing_api_key" }, 503);
        }
        try {
          const run = await keenable.getMonitorRun(monitorId, runId);
          const stored = await getMonitorById(env.DB, monitorId);
          return jsonResponse({
            ok: true,
            monitor: stored ? toPublicMonitorView(stored) : null,
            run,
          });
        } catch (err) {
          const status = err instanceof KeenableApiError ? err.status : 500;
          return jsonResponse(
            { error: "poll_failed", message: err instanceof Error ? err.message : String(err) },
            status,
          );
        }
      }

      if (request.method === "POST" && url.pathname === "/api/sync") {
        const keenable = new KeenableClient({
          apiUrl: env.KEENABLE_API_URL,
          apiKey: env.KEENABLE_API_KEY,
          fetchFn: deps?.fetchFn,
        });
        try {
          const body = await parseOptionalJsonBody<{
            include_time_machine?: boolean;
            include_select?: boolean;
            include_search?: boolean;
          }>(request);
          const summary = await syncMarketHistory(env.DB, keenable, {
            includeTimeMachine: body.include_time_machine ?? true,
            includeSelect: body.include_select ?? false,
            includeSearch: body.include_search ?? true,
          });
          return jsonResponse({ ok: true, summary });
        } catch (err) {
          return jsonResponse(
            { error: "sync_failed", message: err instanceof Error ? err.message : String(err) },
            500,
          );
        }
      }

      if (request.method === "POST" && url.pathname === "/api/enrich-from-runs") {
        const keenable = new KeenableClient({
          apiUrl: env.KEENABLE_API_URL,
          apiKey: env.KEENABLE_API_KEY,
          fetchFn: deps?.fetchFn,
        });
        try {
          const body = await parseOptionalJsonBody<Partial<EnrichFromRunsRequest> & Record<string, unknown>>(
            request,
          );
          if (!Array.isArray(body.runs)) {
            return jsonResponse(
              { error: "invalid_request", message: "Body must include a `runs` array of AgentRun objects." },
              400,
            );
          }
          const result = await enrichMarketFromAgentRuns({
            db: env.DB,
            keenable,
            request: {
              runs: body.runs as EnrichFromRunsRequest["runs"],
              target_names: Array.isArray(body.target_names)
                ? body.target_names.filter((v): v is string => typeof v === "string")
                : undefined,
              max_new_vendors: typeof body.max_new_vendors === "number" ? body.max_new_vendors : undefined,
              include_time_machine:
                typeof body.include_time_machine === "boolean" ? body.include_time_machine : undefined,
            },
          });
          return jsonResponse(result);
        } catch (err) {
          return jsonResponse(
            { error: "enrich_failed", message: err instanceof Error ? err.message : String(err) },
            400,
          );
        }
      }

      if (request.method === "GET" && url.pathname === "/api/insights") {
        const [{ competitors }, { records }] = await Promise.all([
          listCompetitors(env.DB),
          listMarketRecords(env.DB),
        ]);
        const items = competitors.map((comp) => {
          const compRecords = records.filter((r) => r.competitor_id === comp.id);
          const discoveredBySwarm = compRecords.some((r) => r.data.discovered_by_swarm === true);
          const liveCount = compRecords.filter((r) => r.source.startsWith("keenable_")).length;
          return {
            competitor: comp,
            discovered_by_swarm: discoveredBySwarm,
            total_records: compRecords.length,
            live_keenable_records: liveCount,
            latest_record: compRecords[0] ?? null,
          };
        });
        return jsonResponse({
          ok: true,
          competitors_tracked: items.length,
          swarm_discovered_count: items.filter((i) => i.discovered_by_swarm).length,
          items,
        });
      }

      if (request.method === "POST" && url.pathname === "/api/webhooks/keenable") {
        const response = await handleKeenableWebhookRequest({
          request,
          db: env.DB,
          envWebhookSecret: env.KEENABLE_WEBHOOK_SECRET,
        });
        const headers = new Headers(response.headers);
        for (const [k, v] of Object.entries(CORS_HEADERS)) {
          headers.set(k, v);
        }
        return new Response(response.body, { status: response.status, headers });
      }

      return jsonResponse({ error: "not_found" }, 404);
    },
  };
}

export default createMarketHandler() satisfies ExportedHandler<Env>;
