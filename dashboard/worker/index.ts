import { ACTIVE_PRODUCT, ApplyPriceRequest, Experiment, Purchase, type Variant } from "@arctic/contracts";
import {
  CURRENCY,
  formatUnitCount,
  PRODUCT_NAME,
  PRODUCT_SITE_URL,
  START_OFFER,
} from "../src/data/product.ts";
import { buildVariantsForUnitCost, type RunEstimate } from "../src/data/runEstimate.ts";
import {
  applyCreemPrice,
  fetchActiveCreemPrice,
  type PricingAgentDecideInput,
  runPricingDecisionAgent,
} from "./pricingAgent.ts";
import { handleReplaysRequest } from "./replays.ts";
import { handlePersistentRunRequest, type RunHooks, readPrimaryRow } from "./run.ts";

export interface Env {
  DB: D1Database;
  SWARM_SERVICE?: Fetcher;
  MOCK_SERVICE?: Fetcher;
  REALTIME_SERVICE?: Fetcher;
  REALTIME_URL?: string;
  SWARM_DEV_URL?: string;
  VERDA_API_KEY?: string;
  VERDA_BASE_URL?: string;
  VERDA_PRICING_MODEL?: string;
  MOCK_ADMIN_KEY?: string;
}

interface ExperimentDbRow {
  id: string;
  name: string;
  status: string;
  created_at: string;
  seed: number;
  assignment: string;
  parent_experiment_id: string | null;
  notes: string;
}

interface VariantDbRow {
  id: string;
  experiment_id: string;
  label: string;
  pricing_model: string;
  price_cents: number;
  currency: string;
  unit: string;
  units_included: number | null;
  billing_period: string | null;
  creem_product_id: string | null;
}

interface PurchaseDbRow {
  id: string;
  experiment_id: string;
  variant_id: string;
  run_id: string | null;
  creem_checkout_id: string;
  creem_order_id: string | null;
  creem_customer_id: string | null;
  amount_cents: number;
  currency: string;
  status: string;
  verified: number;
  created_at: string;
  paid_at: string | null;
  units_used: number;
}

const MOCK_PUBLIC_ORIGIN = PRODUCT_SITE_URL;
const SIMULATION_PROXY_PREFIX = "/api/simulation";
const DEFAULT_SWARM_DEV_URL = "http://127.0.0.1:4002";

const EXP_ITEM_RE = /^\/experiments\/exp_[A-Za-z0-9]+$/;
const EXP_RUNS_RE = /^\/experiments\/exp_[A-Za-z0-9]+\/runs$/;
const TRACE_ITEM_RE = /^\/traces\/exp_[A-Za-z0-9]+\/run_[A-Za-z0-9]+$/;

function isLocalHost(hostname: string): boolean {
  return hostname === "localhost" || hostname === "127.0.0.1";
}

function isMiniflareUnavailableResponse(res: Response): boolean {
  if (res.status !== 503) return false;
  const contentType = res.headers.get("content-type") ?? "";
  return !contentType.toLowerCase().includes("application/json");
}

function isAllowedSimulationRoute(method: string, strippedPath: string): boolean {
  if (method === "GET") {
    return (
      strippedPath === "/health" ||
      strippedPath === "/api/health" ||
      strippedPath === "/api/preflight" ||
      strippedPath === "/api/snapshot/status" ||
      strippedPath === "/experiments" ||
      EXP_ITEM_RE.test(strippedPath) ||
      EXP_RUNS_RE.test(strippedPath) ||
      TRACE_ITEM_RE.test(strippedPath)
    );
  }
  if (method === "POST") {
    return (
      strippedPath === "/api/snapshot/build" ||
      strippedPath === "/experiments/run" ||
      strippedPath === "/api/boat-callback"
    );
  }
  return false;
}

function withNoStore(res: Response): Response {
  const headers = new Headers(res.headers);
  headers.set("Cache-Control", "no-store");
  return new Response(res.body, {
    status: res.status,
    statusText: res.statusText,
    headers,
  });
}

function buildSimulationForwardHeaders(incoming: Headers): Headers {
  const headers = new Headers(incoming);
  headers.delete("x-swarm-internal");
  headers.delete("x-forwarded-prefix");
  headers.delete("host");
  headers.delete("connection");
  headers.delete("keep-alive");
  headers.delete("transfer-encoding");
  headers.delete("content-length");
  headers.set("x-forwarded-prefix", SIMULATION_PROXY_PREFIX);
  return headers;
}

function buildForwardInit(
  method: string,
  forwardHeaders: Headers,
  bodyBuffer: ArrayBuffer | undefined,
): RequestInit {
  return {
    method,
    headers: new Headers(forwardHeaders),
    body: bodyBuffer && bodyBuffer.byteLength > 0 ? bodyBuffer.slice(0) : undefined,
  };
}

function rowToVariant(row: VariantDbRow): Variant {
  return {
    id: row.id,
    experiment_id: row.experiment_id,
    label: row.label,
    pricing_model: row.pricing_model as Variant["pricing_model"],
    price_cents: row.price_cents,
    currency: row.currency,
    unit: row.unit,
    units_included: row.units_included,
    billing_period: row.billing_period as Variant["billing_period"],
    creem_product_id: row.creem_product_id,
  };
}

function rowToPurchase(row: PurchaseDbRow): Purchase {
  return Purchase.parse({
    id: row.id,
    experiment_id: row.experiment_id,
    variant_id: row.variant_id,
    run_id: row.run_id,
    creem_checkout_id: row.creem_checkout_id,
    creem_order_id: row.creem_order_id,
    creem_customer_id: row.creem_customer_id,
    amount_cents: row.amount_cents,
    currency: row.currency,
    status: row.status,
    verified: row.verified === 1,
    created_at: row.created_at,
    paid_at: row.paid_at,
    units_used: row.units_used,
  });
}

async function handleSimulationProxy(
  request: Request,
  url: URL,
  method: string,
  env: Env,
  fetchImpl: typeof fetch,
): Promise<Response> {
  const rawSuffix = url.pathname.slice(SIMULATION_PROXY_PREFIX.length);
  const strippedPath = rawSuffix.replace(/\/+$/, "") || "/";

  if (!isAllowedSimulationRoute(method, strippedPath)) {
    return Response.json({ error: "not_found" }, { status: 404, headers: { "Cache-Control": "no-store" } });
  }

  const forwardHeaders = buildSimulationForwardHeaders(request.headers);
  const bodyBuffer = method === "GET" || method === "HEAD" ? undefined : await request.arrayBuffer();

  const local = isLocalHost(url.hostname);
  const upstreamUrl = `${url.origin}${strippedPath}${url.search}`;

  if (env.SWARM_SERVICE) {
    try {
      const boundRes = await env.SWARM_SERVICE.fetch(
        upstreamUrl,
        buildForwardInit(method, forwardHeaders, bodyBuffer),
      );
      if (!(local && isMiniflareUnavailableResponse(boundRes))) {
        return withNoStore(boundRes);
      }
      await boundRes.body?.cancel();
    } catch (err) {
      if (!local) {
        return Response.json(
          {
            error: "swarm_service_unavailable",
            message: err instanceof Error ? err.message : "Swarm service request failed.",
          },
          { status: 502, headers: { "Cache-Control": "no-store" } },
        );
      }
    }
  } else if (!local) {
    return Response.json(
      {
        error: "swarm_service_unavailable",
        message: "SWARM_SERVICE binding is not configured.",
      },
      { status: 502, headers: { "Cache-Control": "no-store" } },
    );
  }

  // Local dev fallback only (localhost / 127.0.0.1) when SWARM_SERVICE is absent or disconnected.
  const devBase = (env.SWARM_DEV_URL?.trim() || DEFAULT_SWARM_DEV_URL).replace(/\/+$/, "");
  const devUrl = `${devBase}${strippedPath}${url.search}`;
  try {
    const devRes = await fetchImpl(devUrl, buildForwardInit(method, forwardHeaders, bodyBuffer));
    return withNoStore(devRes);
  } catch (err) {
    return Response.json(
      {
        error: "swarm_service_unavailable",
        message: err instanceof Error ? err.message : "Local swarm dev server is unreachable.",
      },
      { status: 502, headers: { "Cache-Control": "no-store" } },
    );
  }
}

export async function handleDashboardRequest(
  request: Request,
  env: Env,
  fetchImpl: typeof fetch = fetch,
): Promise<Response> {
  const url = new URL(request.url);
  const method = request.method.toUpperCase();

  if (url.pathname === "/api/run" || url.pathname.startsWith("/api/run/")) {
    const runRes = await handlePersistentRunRequest(
      request,
      url,
      method,
      env,
      fetchImpl,
      runHooks(env, url.hostname, fetchImpl),
    );
    if (runRes) return runRes;
    return Response.json({ error: "not_found" }, { status: 404, headers: { "Cache-Control": "no-store" } });
  }

  if (url.pathname === "/api/replays" || url.pathname.startsWith("/api/replays/")) {
    const replayRes = await handleReplaysRequest(request, url, method, env, fetchImpl);
    if (replayRes) return replayRes;
    return Response.json({ error: "not_found" }, { status: 404, headers: { "Cache-Control": "no-store" } });
  }

  if (url.pathname === SIMULATION_PROXY_PREFIX || url.pathname.startsWith(`${SIMULATION_PROXY_PREFIX}/`)) {
    return handleSimulationProxy(request, url, method, env, fetchImpl);
  }

  if (method === "GET" && url.pathname === "/api/pricing-agent/active-price") {
    try {
      const active = await fetchActiveCreemPrice({
        env,
        requestHostname: url.hostname,
        fetchImpl,
      });
      return Response.json(active, { headers: { "Cache-Control": "no-store" } });
    } catch (err) {
      return Response.json(
        {
          error: "creem_active_price_unavailable",
          message: err instanceof Error ? err.message : "Failed to fetch active Creem price.",
        },
        { status: 502, headers: { "Cache-Control": "no-store" } },
      );
    }
  }

  if (method === "POST" && url.pathname === "/api/pricing-agent/decide") {
    if (!env.VERDA_API_KEY?.trim()) {
      return Response.json(
        {
          error: "verda_api_key_missing",
          message:
            "VERDA_API_KEY is not configured on arctic26-dashboard. Sync the VERDA_API_KEY GitHub secret to run DeepSeek on Verda.",
        },
        { status: 503, headers: { "Cache-Control": "no-store" } },
      );
    }

    let rawInput: PricingAgentDecideInput = {};
    try {
      const text = await request.text();
      if (text.trim()) {
        rawInput = JSON.parse(text) as PricingAgentDecideInput;
      }
    } catch {
      return Response.json(
        { error: "invalid_json", message: "Request body must be valid JSON." },
        { status: 400, headers: { "Cache-Control": "no-store" } },
      );
    }

    try {
      const result = await runPricingDecisionAgent({
        input: rawInput,
        env,
        requestHostname: url.hostname,
        fetchImpl,
      });
      return Response.json(result, { headers: { "Cache-Control": "no-store" } });
    } catch (err) {
      return Response.json(
        {
          error: "pricing_agent_failed",
          message: err instanceof Error ? err.message : "DeepSeek pricing decision failed.",
        },
        { status: 502, headers: { "Cache-Control": "no-store" } },
      );
    }
  }

  if (method === "POST" && url.pathname === "/api/pricing-agent/apply") {
    let rawBody: unknown;
    try {
      rawBody = await request.json();
    } catch {
      return Response.json(
        { error: "invalid_json", message: "Request body must be valid JSON." },
        { status: 400, headers: { "Cache-Control": "no-store" } },
      );
    }

    const parsed = ApplyPriceRequest.safeParse(rawBody);
    if (!parsed.success) {
      return Response.json(
        { error: "invalid_apply_price_request", details: parsed.error.flatten() },
        { status: 400, headers: { "Cache-Control": "no-store" } },
      );
    }

    try {
      const applied = await applyCreemPrice({
        payload: parsed.data,
        env,
        requestHostname: url.hostname,
        fetchImpl,
      });
      return Response.json(applied, { headers: { "Cache-Control": "no-store" } });
    } catch (err) {
      return Response.json(
        {
          error: "creem_apply_failed",
          message: err instanceof Error ? err.message : `Failed to apply price on Creem and ${PRODUCT_NAME}.`,
        },
        { status: 502, headers: { "Cache-Control": "no-store" } },
      );
    }
  }

  if (method === "GET" && url.pathname === "/api/health") {
    const row = await env.DB.prepare("select 1 as ok").first<{ ok: number }>();
    return Response.json({ ok: true, db: row?.ok === 1 });
  }

  if (method === "GET" && url.pathname === "/api/mock/experiments") {
    try {
      const expRows = await env.DB.prepare(
        "SELECT * FROM mock_experiments ORDER BY created_at DESC",
      ).all<ExperimentDbRow>();
      const varRows = await env.DB.prepare("SELECT * FROM mock_variants").all<VariantDbRow>();

      const byExp = new Map<string, Variant[]>();
      for (const v of varRows.results) {
        const list = byExp.get(v.experiment_id) ?? [];
        list.push(rowToVariant(v));
        byExp.set(v.experiment_id, list);
      }

      const experiments: Experiment[] = [];
      for (const exp of expRows.results) {
        const variants = byExp.get(exp.id) ?? [];
        if (variants.length > 0) {
          const parsed = Experiment.safeParse({ ...exp, variants });
          if (parsed.success) {
            experiments.push(parsed.data);
          }
        }
      }

      return Response.json({ experiments, db_live: true });
    } catch (err) {
      return Response.json(
        {
          experiments: [],
          db_live: false,
          error: err instanceof Error ? err.message : "Failed to read mock_experiments from D1.",
        },
        { status: 200 },
      );
    }
  }

  if (method === "GET" && url.pathname === "/api/mock/purchases") {
    try {
      const verifiedOnly = url.searchParams.get("verified") === "true";
      const expFilter = url.searchParams.get("experiment_id");
      const clauses: string[] = [];
      const params: unknown[] = [];

      if (verifiedOnly) {
        clauses.push("verified = 1");
      }
      if (expFilter) {
        clauses.push("experiment_id = ?");
        params.push(expFilter);
      }

      const where = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
      const stmt = env.DB.prepare(`SELECT * FROM mock_purchases ${where} ORDER BY created_at DESC LIMIT 200`);
      const rows =
        params.length > 0 ? await stmt.bind(...params).all<PurchaseDbRow>() : await stmt.all<PurchaseDbRow>();

      const purchases: Purchase[] = [];
      for (const row of rows.results) {
        try {
          purchases.push(rowToPurchase(row));
        } catch {
          // Skip malformed rows rather than breaking the entire ledger.
        }
      }

      const verified = purchases.filter((p) => p.verified && p.status === "paid");
      const verifiedRevenueCents = verified.reduce((acc, p) => acc + p.amount_cents, 0);

      return Response.json({
        purchases,
        verified_count: verified.length,
        verified_revenue_cents: verifiedRevenueCents,
        db_live: true,
      });
    } catch (err) {
      return Response.json(
        {
          purchases: [],
          verified_count: 0,
          verified_revenue_cents: 0,
          db_live: false,
          error: err instanceof Error ? err.message : "Failed to read mock_purchases from D1.",
        },
        { status: 200 },
      );
    }
  }

  if (method === "GET" && url.pathname === "/api/mock/health") {
    try {
      const target = url.searchParams.get("origin") || MOCK_PUBLIC_ORIGIN;
      const parsedTarget = new URL(target);
      if (parsedTarget.protocol !== "http:" && parsedTarget.protocol !== "https:") {
        throw new Error("Invalid origin protocol.");
      }
      const healthUrl = `${parsedTarget.origin}/api/health`;
      const init: RequestInit = { headers: { Accept: "application/json" } };
      const local = isLocalHost(url.hostname);

      let res: Response | null = null;
      if (parsedTarget.origin === MOCK_PUBLIC_ORIGIN && env.MOCK_SERVICE) {
        try {
          const boundRes = await env.MOCK_SERVICE.fetch(healthUrl, init);
          if (!(local && isMiniflareUnavailableResponse(boundRes))) {
            res = boundRes;
          } else {
            await boundRes.body?.cancel();
          }
        } catch (err) {
          if (!local) {
            throw err;
          }
        }
      }

      if (!res) {
        res = await fetchImpl(healthUrl, init);
      }

      if (!res.ok) {
        await res.body?.cancel();
        return Response.json({ ok: false, status: res.status });
      }
      const data = (await res.json()) as Record<string, unknown>;
      return Response.json(data);
    } catch (err) {
      return Response.json({
        ok: false,
        error: err instanceof Error ? err.message : "Unreachable",
      });
    }
  }

  return Response.json({ error: "not_found" }, { status: 404 });
}

const PUBLIC_DASHBOARD_ORIGIN = "https://arctic26-dashboard.derewah.workers.dev";

/**
 * A finished run calibrates the price: its winning variant goes live on Creem (test mode) and
 * LumenFrame. With "run hourly" on, this keeps the price calibrated without anyone watching.
 */
function runHooks(env: Env, requestHostname: string, fetchImpl: typeof fetch): RunHooks {
  return {
    async onRunConfirmed(experimentId: string, estimate: RunEstimate) {
      const best = estimate.variants.find((v) => v.is_best);
      if (!best) return;
      const payload = {
        pricing_model: best.pricing_model,
        price_cents: Math.max(100, best.price_cents),
        currency: CURRENCY,
        units_included: best.units_included,
        unit: formatUnitCount(best.units_included),
        billing_period: best.pricing_model === "subscription" ? ("month" as const) : null,
        label: best.label.slice(0, 160),
        rationale: `Calibrated by Calibre run ${experimentId}: ${estimate.market_cut_pct}% of ${estimate.finished_runs} buyer agents chose ${PRODUCT_NAME}.`,
        updated_by: "calibre",
        experiment_id: experimentId,
        creem_strategy: "auto" as const,
        dynamic: true,
      };
      await applyCreemPrice({ payload, env, requestHostname, fetchImpl });
      await notifyPriceHook(ACTIVE_PRODUCT.offer.price_hook_url, payload, estimate, fetchImpl);
    },
  };
}

/**
 * Sends the calibrated price to the seller's own endpoint (`offer.price_hook_url` in the profile), so a
 * real product can update its price. Best effort: a failing hook never blocks the run.
 */
export async function notifyPriceHook(
  hookUrl: string | null,
  payload: { experiment_id: string; pricing_model: string; price_cents: number; currency: string },
  estimate: Pick<RunEstimate, "market_cut_pct" | "finished_runs">,
  fetchImpl: typeof fetch,
): Promise<boolean> {
  if (!hookUrl) return false;
  try {
    const res = await fetchImpl(hookUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        product: ACTIVE_PRODUCT.slug,
        ...payload,
        market_cut_pct: estimate.market_cut_pct,
        finished_runs: estimate.finished_runs,
        decided_at: new Date().toISOString(),
      }),
      signal: AbortSignal.timeout(10_000),
    });
    return res.ok;
  } catch {
    return false;
  }
}

const HOURLY_START_OFFER = START_OFFER;

/**
 * The hourly cron. With "run hourly" on and no run in progress, it closes a finished run (which saves
 * its replay), starts a new one with the last swarm size and unit cost, and launches the Boat swarm.
 */
export async function runHourlyTick(env: Env, fetchImpl: typeof fetch = fetch): Promise<string> {
  if ((await readPrimaryRow(env.DB))?.run_hourly !== 1) return "hourly_off";
  // Nobody may be watching: read the run once so a finished run gets confirmed, saved and calibrated.
  const hostname = new URL(PUBLIC_DASHBOARD_ORIGIN).hostname;
  const refresh = new URL(`${PUBLIC_DASHBOARD_ORIGIN}/api/run`);
  await handlePersistentRunRequest(
    new Request(refresh),
    refresh,
    "GET",
    env,
    fetchImpl,
    runHooks(env, hostname, fetchImpl),
  );
  const row = await readPrimaryRow(env.DB);
  if (!row) return "hourly_off";
  if (row.active === 1 && row.phase !== "confirmed") return "run_in_progress";
  if (!env.SWARM_SERVICE) return "swarm_unavailable";

  const call = (path: string, method: string, body?: unknown) => {
    const url = new URL(`${PUBLIC_DASHBOARD_ORIGIN}${path}`);
    const request = new Request(url, {
      method,
      headers: { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return handlePersistentRunRequest(
      request,
      url,
      method,
      env,
      fetchImpl,
      runHooks(env, hostname, fetchImpl),
    );
  };

  if (row.active === 1) await call("/api/run/stop", "POST");
  const agentCount = Math.max(1, Math.min(50, row.agent_target || 25));
  const unitCostEur =
    typeof row.unit_cost_micro_eur === "number" ? row.unit_cost_micro_eur / 1_000_000 : 0.01;
  await call("/api/run/start", "POST", {
    dataMode: "market",
    agentTarget: agentCount,
    day: row.day,
    offer: HOURLY_START_OFFER,
    youPct: 0,
    marginPct: 0,
    profitPerAgentEur: 0,
    boatStatus: "launching",
    boatNote: "Hourly run",
    unitCostEur,
  });

  try {
    const res = await env.SWARM_SERVICE.fetch(`${PUBLIC_DASHBOARD_ORIGIN}/experiments/run`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-forwarded-prefix": SIMULATION_PROXY_PREFIX },
      body: JSON.stringify({
        name: `Calibre hourly run (${agentCount} VMs)`,
        sandbox_in_boat: true,
        boat_snapshot: "shadow-market-buyer-v1",
        vm_type: "small",
        agent_count: agentCount,
        runs_per_vm: 1,
        max_concurrency: Math.min(10, agentCount),
        seed: Math.floor(Date.now() % 1_000_000),
        max_steps: 30,
        target_origin: MOCK_PUBLIC_ORIGIN,
        variants: buildVariantsForUnitCost(unitCostEur),
      }),
    });
    const json = (await res.json().catch(() => ({}))) as { experiment?: { id?: string } };
    const experimentId = json.experiment?.id;
    if (!res.ok || !experimentId) throw new Error(`swarm launch HTTP ${res.status}`);
    await call("/api/run", "PATCH", {
      swarmExperimentId: experimentId,
      boatStatus: "running",
      boatNote: `Hourly run live (${experimentId})`,
    });
    return `started ${experimentId}`;
  } catch (err) {
    await call("/api/run", "PATCH", {
      boatStatus: "error",
      boatNote: err instanceof Error ? err.message.slice(0, 300) : "Hourly swarm launch failed.",
    });
    return "launch_failed";
  }
}

export default {
  async fetch(request, env) {
    return handleDashboardRequest(request, env);
  },
  async scheduled(_controller, env, ctx) {
    ctx.waitUntil(runHourlyTick(env));
  },
} satisfies ExportedHandler<Env>;
