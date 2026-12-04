import { type PricingModel, Purchase } from "@arctic/contracts";
import { DEFAULT_UNIT_COST, PRICE_AXIS, START_OFFER } from "../src/data/product.ts";
import type { RunEstimate } from "../src/data/runEstimate.ts";
import { type EstimateEnv, loadRunEstimate } from "./estimate.ts";
import { saveReplayForExperiment } from "./replays.ts";

export type PersistentRunPhase = "idle" | "optimizing" | "confirmed";
export type PersistentDataMode = "market" | "mock";
export type BoatRunStatus = "idle" | "launching" | "running" | "done" | "offline" | "error";

export interface StoredTriedPricePoint {
  step: number;
  pricePerImg: number;
  packImages: number;
  youPct: number;
  profitPerAgentEur: number;
  noiseDelta: number;
  timestamp: string;
}

export interface PersistentRunOffer {
  pricePerImg: number;
  packImages: number;
  billingMode: PricingModel;
}

export interface PersistentRunState {
  active: boolean;
  phase: PersistentRunPhase;
  dataMode: PersistentDataMode;
  agentTarget: number;
  day: number;
  offer: PersistentRunOffer;
  packPriceCents: number;
  youPct: number;
  marginPct: number;
  profitPerAgentEur: number;
  iteration: number;
  swarmExperimentId: string | null;
  boatStatus: BoatRunStatus;
  boatNote: string | null;
  triedHistory: StoredTriedPricePoint[];
  /** Your cost to generate one image, in EUR. Set before the run. */
  unitCostEur: number;
  /** When on, the dashboard Worker starts a new run every hour (cron in wrangler.jsonc). */
  runHourly: boolean;
  startedAt: string | null;
  updatedAt: string | null;
  stoppedAt: string | null;
}

interface DashboardRunDbRow {
  id: string;
  active: number;
  phase: string;
  data_mode: string;
  agent_target: number;
  billing_mode: string;
  day: number;
  price_per_img_milli_eur: number;
  pack_images: number;
  pack_price_cents: number;
  you_pct: number;
  margin_pct: number;
  profit_per_agent_cents: number;
  iteration: number;
  swarm_experiment_id: string | null;
  boat_status: string;
  boat_note: string | null;
  tried_history_json: string;
  unit_cost_micro_eur?: number | null;
  run_hourly?: number | null;
  started_at: string | null;
  updated_at: string;
  stopped_at: string | null;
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

const PRIMARY_RUN_ID = "primary";
const DEFAULT_UNIT_COST_EUR = DEFAULT_UNIT_COST;
/** A unit cost above the top of the price axis is a typo, never a real cost. */
const MAX_UNIT_COST = Math.max(1, PRICE_AXIS.maxPrice);
const EXP_ID_RE = /^exp_[A-Za-z0-9]+$/;

const VALID_PHASES = new Set<PersistentRunPhase>(["idle", "optimizing", "confirmed"]);
const VALID_DATA_MODES = new Set<PersistentDataMode>(["market", "mock"]);
const VALID_BILLING_MODES = new Set<PricingModel>(["credits", "subscription", "one_time", "usage"]);
const VALID_BOAT_STATUSES = new Set<BoatRunStatus>([
  "idle",
  "launching",
  "running",
  "done",
  "offline",
  "error",
]);

function jsonNoStore(body: unknown, status = 200): Response {
  return Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

export function createIdleRunState(): PersistentRunState {
  return {
    active: false,
    phase: "idle",
    dataMode: "market",
    agentTarget: 25,
    day: 90,
    offer: { ...START_OFFER },
    packPriceCents: Math.round(START_OFFER.pricePerImg * START_OFFER.packImages * 100),
    youPct: 0,
    marginPct: 0,
    profitPerAgentEur: 0,
    iteration: 0,
    swarmExperimentId: null,
    boatStatus: "idle",
    boatNote: null,
    triedHistory: [],
    unitCostEur: DEFAULT_UNIT_COST_EUR,
    runHourly: false,
    startedAt: null,
    updatedAt: null,
    stoppedAt: null,
  };
}

function clampInt(value: unknown, min: number, max: number, fallback: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  return Math.max(min, Math.min(max, Math.round(value)));
}

function sanitizeTriedHistory(raw: unknown): StoredTriedPricePoint[] {
  if (!Array.isArray(raw)) return [];
  const out: StoredTriedPricePoint[] = [];
  for (const item of raw.slice(0, 24)) {
    if (!item || typeof item !== "object") continue;
    const rec = item as Record<string, unknown>;
    if (
      typeof rec.step === "number" &&
      typeof rec.pricePerImg === "number" &&
      typeof rec.packImages === "number" &&
      typeof rec.youPct === "number"
    ) {
      out.push({
        step: Math.max(1, Math.round(rec.step)),
        pricePerImg: Math.round(rec.pricePerImg * 1000) / 1000,
        packImages: Math.max(1, Math.round(rec.packImages)),
        youPct: Math.max(0, Math.min(100, Math.round(rec.youPct))),
        profitPerAgentEur:
          typeof rec.profitPerAgentEur === "number" && Number.isFinite(rec.profitPerAgentEur)
            ? Math.round(rec.profitPerAgentEur * 100) / 100
            : 0,
        noiseDelta:
          typeof rec.noiseDelta === "number" && Number.isFinite(rec.noiseDelta)
            ? Math.round(rec.noiseDelta * 10000) / 10000
            : 0,
        timestamp: typeof rec.timestamp === "string" ? rec.timestamp.slice(0, 32) : "",
      });
    }
  }
  return out;
}

function parseOffer(raw: unknown): PersistentRunOffer | null {
  if (!raw || typeof raw !== "object") return null;
  const rec = raw as Record<string, unknown>;
  if (
    typeof rec.pricePerImg !== "number" ||
    !Number.isFinite(rec.pricePerImg) ||
    rec.pricePerImg <= 0 ||
    typeof rec.packImages !== "number" ||
    !Number.isFinite(rec.packImages) ||
    rec.packImages <= 0 ||
    typeof rec.billingMode !== "string" ||
    !VALID_BILLING_MODES.has(rec.billingMode as PricingModel)
  ) {
    return null;
  }
  return {
    pricePerImg: Math.round(rec.pricePerImg * 1000) / 1000,
    packImages: Math.max(1, Math.round(rec.packImages)),
    billingMode: rec.billingMode as PricingModel,
  };
}

function rowToRunState(row: DashboardRunDbRow): PersistentRunState {
  let triedHistory: StoredTriedPricePoint[] = [];
  try {
    triedHistory = sanitizeTriedHistory(JSON.parse(row.tried_history_json));
  } catch {
    triedHistory = [];
  }

  const billingMode = VALID_BILLING_MODES.has(row.billing_mode as PricingModel)
    ? (row.billing_mode as PricingModel)
    : "credits";
  const phase = VALID_PHASES.has(row.phase as PersistentRunPhase)
    ? (row.phase as PersistentRunPhase)
    : row.active === 1
      ? "optimizing"
      : "idle";
  const dataMode = VALID_DATA_MODES.has(row.data_mode as PersistentDataMode)
    ? (row.data_mode as PersistentDataMode)
    : "market";
  const boatStatus = VALID_BOAT_STATUSES.has(row.boat_status as BoatRunStatus)
    ? (row.boat_status as BoatRunStatus)
    : "idle";

  return {
    active: row.active === 1,
    phase,
    dataMode,
    agentTarget: row.agent_target,
    day: row.day,
    offer: {
      pricePerImg: row.price_per_img_milli_eur / 1000,
      packImages: row.pack_images,
      billingMode,
    },
    packPriceCents: row.pack_price_cents,
    youPct: row.you_pct,
    marginPct: row.margin_pct,
    profitPerAgentEur: row.profit_per_agent_cents / 100,
    iteration: row.iteration,
    swarmExperimentId: row.swarm_experiment_id,
    boatStatus,
    boatNote: row.boat_note,
    triedHistory,
    unitCostEur: unitCostOf(row),
    runHourly: row.run_hourly === 1,
    startedAt: row.started_at,
    updatedAt: row.updated_at,
    stoppedAt: row.stopped_at,
  };
}

function unitCostOf(row: DashboardRunDbRow): number {
  const micro = row.unit_cost_micro_eur;
  return typeof micro === "number" && micro >= 0 ? micro / 1_000_000 : DEFAULT_UNIT_COST_EUR;
}

function clockStamp(iso: string): string {
  return iso.slice(11, 19);
}

/**
 * Writes the backend's price into the run row when it changes, so every tab and the landing card
 * show the same offer. The WHERE on the old price stops two tabs from recording the same step twice.
 */
async function syncRunFromEstimate(
  db: D1Database,
  row: DashboardRunDbRow,
  estimate: RunEstimate,
): Promise<DashboardRunDbRow> {
  // A confirmed run keeps its result: agents still finishing in their VMs cannot move the price.
  if (row.phase === "confirmed") return row;
  const offer = estimate.offer;
  const priceMilli = offer ? Math.max(1, Math.round(offer.pricePerImg * 1000)) : row.price_per_img_milli_eur;
  const packImages = offer?.packImages ?? row.pack_images;
  const billingMode = offer?.billingMode ?? row.billing_mode;
  const offerChanged =
    priceMilli !== row.price_per_img_milli_eur ||
    packImages !== row.pack_images ||
    billingMode !== row.billing_mode;
  const phase = row.phase === "confirmed" || estimate.confirmed ? "confirmed" : "optimizing";
  if (!offerChanged && phase === row.phase && estimate.market_cut_pct === row.you_pct) return row;

  const now = new Date().toISOString();
  let triedJson = row.tried_history_json;
  if (offerChanged && offer) {
    let history: StoredTriedPricePoint[] = [];
    try {
      history = sanitizeTriedHistory(JSON.parse(row.tried_history_json));
    } catch {
      history = [];
    }
    triedJson = JSON.stringify(
      [
        {
          step: row.iteration + 1,
          pricePerImg: offer.pricePerImg,
          packImages,
          youPct: estimate.market_cut_pct,
          profitPerAgentEur: estimate.expected_profit_per_agent_cents / 100,
          noiseDelta: 0,
          timestamp: clockStamp(now),
        },
        ...history,
      ].slice(0, 12),
    );
  }

  await db
    .prepare(
      `UPDATE dashboard_run
       SET price_per_img_milli_eur = ?, pack_images = ?, pack_price_cents = ?, billing_mode = ?,
           you_pct = ?, margin_pct = ?, profit_per_agent_cents = ?, iteration = ?, phase = ?,
           boat_status = CASE WHEN ? = 'confirmed' THEN 'done' ELSE boat_status END,
           tried_history_json = ?, updated_at = ?
       WHERE id = ? AND active = 1 AND swarm_experiment_id = ?
         AND price_per_img_milli_eur = ? AND pack_images = ? AND billing_mode = ?`,
    )
    .bind(
      priceMilli,
      packImages,
      offer?.packImages ? Math.round(offer.pricePerImg * offer.packImages * 100) : row.pack_price_cents,
      billingMode,
      estimate.market_cut_pct,
      Math.max(-100, Math.min(100, estimate.margin_pct)),
      estimate.expected_profit_per_agent_cents,
      offerChanged ? row.iteration + 1 : row.iteration,
      phase,
      phase,
      triedJson,
      now,
      PRIMARY_RUN_ID,
      row.swarm_experiment_id,
      row.price_per_img_milli_eur,
      row.pack_images,
      row.billing_mode,
    )
    .run();
  return (await readPrimaryRow(db)) ?? row;
}

/**
 * Applies a fresh estimate to the run row. On the step into "confirmed" it saves the replay and runs
 * the confirm hooks (price calibration) once; nobody has to press a button.
 */
async function settleRun(
  env: EstimateEnv,
  row: DashboardRunDbRow,
  estimate: RunEstimate,
  hooks: RunHooks,
  fetchImpl: typeof fetch,
): Promise<DashboardRunDbRow> {
  const wasConfirmed = row.phase === "confirmed";
  const next = await syncRunFromEstimate(env.DB, row, estimate);
  if (!wasConfirmed && next.phase === "confirmed" && next.swarm_experiment_id) {
    await autoSaveReplay(env, next, fetchImpl);
    try {
      await hooks.onRunConfirmed?.(next.swarm_experiment_id, estimate);
    } catch {
      // The run stays confirmed; the price can be calibrated by the next run.
    }
  }
  return next;
}

/** Saves the run's replay unless it already has one. A failed save never blocks the run itself. */
async function autoSaveReplay(
  env: EstimateEnv,
  row: DashboardRunDbRow,
  fetchImpl: typeof fetch,
): Promise<void> {
  try {
    await saveReplayForExperiment(
      env,
      {
        experimentId: row.swarm_experiment_id,
        unitCostEur: unitCostOf(row),
        agentTarget: row.agent_target,
        onlyIfAbsent: true,
      },
      fetchImpl,
    );
  } catch {
    // The run carries on; the replay can still be rebuilt later from the saved runs.
  }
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

export async function readPrimaryRow(db: D1Database): Promise<DashboardRunDbRow | null> {
  return db
    .prepare("SELECT * FROM dashboard_run WHERE id = ?")
    .bind(PRIMARY_RUN_ID)
    .first<DashboardRunDbRow>();
}

export interface RunHooks {
  /** Called once when a live run becomes confirmed, after its replay is saved. */
  onRunConfirmed?: (experimentId: string, estimate: RunEstimate) => Promise<void>;
}

export async function handlePersistentRunRequest(
  request: Request,
  url: URL,
  method: string,
  env: EstimateEnv,
  fetchImpl: typeof fetch = fetch,
  hooks: RunHooks = {},
): Promise<Response | null> {
  const db = env.DB;
  if (url.pathname !== "/api/run" && !url.pathname.startsWith("/api/run/")) {
    return null;
  }

  if (method === "GET" && url.pathname === "/api/run") {
    let row: DashboardRunDbRow | null;
    try {
      row = await readPrimaryRow(db);
    } catch {
      return jsonNoStore({ run: createIdleRunState(), estimate: null, db_live: false });
    }
    let estimate: RunEstimate | null = null;
    if (row?.active === 1 && row.data_mode === "market" && row.swarm_experiment_id) {
      try {
        estimate = await loadRunEstimate(env, row.swarm_experiment_id, unitCostOf(row), fetchImpl);
        if (estimate) row = await settleRun(env, row, estimate, hooks, fetchImpl);
      } catch {
        estimate = null;
      }
    }
    return jsonNoStore({ run: row ? rowToRunState(row) : createIdleRunState(), estimate, db_live: true });
  }

  // Stop a live run early: confirm it now with the results so far, exactly like a natural finish
  // (replay saved, price calibrated). Agents still running in their VMs no longer change the result.
  if (method === "POST" && url.pathname === "/api/run/finish") {
    let row = await readPrimaryRow(db);
    if (row?.active !== 1)
      return jsonNoStore({ error: "run_not_active", message: "No active run to stop." }, 409);
    let estimate: RunEstimate | null = null;
    if (row.data_mode === "market" && row.swarm_experiment_id && row.phase !== "confirmed") {
      estimate = await loadRunEstimate(env, row.swarm_experiment_id, unitCostOf(row), fetchImpl);
      if (estimate) row = await settleRun(env, row, { ...estimate, confirmed: true }, hooks, fetchImpl);
    }
    if (row.phase !== "confirmed") {
      await db
        .prepare(
          "UPDATE dashboard_run SET phase = 'confirmed', boat_status = 'done', updated_at = ? WHERE id = ? AND active = 1",
        )
        .bind(new Date().toISOString(), PRIMARY_RUN_ID)
        .run();
      row = (await readPrimaryRow(db)) ?? row;
    }
    return jsonNoStore({ run: rowToRunState(row), estimate });
  }

  // Read-only estimate for any experiment, for checking a past run. Never writes.
  if (method === "GET" && url.pathname === "/api/run/estimate") {
    const experimentId = url.searchParams.get("experiment_id") ?? "";
    if (!EXP_ID_RE.test(experimentId)) return jsonNoStore({ error: "experiment_id must be exp_..." }, 400);
    const rawCost = Number(url.searchParams.get("unit_cost_eur"));
    const unitCost =
      Number.isFinite(rawCost) && rawCost >= 0 && rawCost < MAX_UNIT_COST ? rawCost : DEFAULT_UNIT_COST_EUR;
    const estimate = await loadRunEstimate(env, experimentId, unitCost, fetchImpl);
    return jsonNoStore({ experiment_id: experimentId, estimate });
  }

  if (method === "POST" && url.pathname === "/api/run/start") {
    let body: Record<string, unknown> = {};
    try {
      const text = await request.text();
      if (text.trim()) {
        body = JSON.parse(text) as Record<string, unknown>;
      }
    } catch {
      return jsonNoStore({ error: "invalid_json" }, 400);
    }

    const existing = await readPrimaryRow(db);
    if (existing && existing.active === 1) {
      return jsonNoStore(
        {
          error: "run_already_active",
          message: "A run is already active. Stop it before starting a new one.",
          run: rowToRunState(existing),
        },
        409,
      );
    }

    const offer = parseOffer(body.offer) ?? { ...START_OFFER };
    const dataMode: PersistentDataMode = VALID_DATA_MODES.has(body.dataMode as PersistentDataMode)
      ? (body.dataMode as PersistentDataMode)
      : "market";
    const agentTarget = clampInt(body.agentTarget, 1, 500, 25);
    const day = clampInt(body.day, 0, 365, 90);
    const youPct = clampInt(body.youPct, 0, 100, 0);
    const marginPct = clampInt(body.marginPct, -100, 100, 0);
    const profitPerAgentCents =
      typeof body.profitPerAgentEur === "number" && Number.isFinite(body.profitPerAgentEur)
        ? Math.round(body.profitPerAgentEur * 100)
        : 0;
    const boatStatus: BoatRunStatus = VALID_BOAT_STATUSES.has(body.boatStatus as BoatRunStatus)
      ? (body.boatStatus as BoatRunStatus)
      : "idle";
    const boatNote = typeof body.boatNote === "string" ? body.boatNote.slice(0, 400) : null;
    const triedHistory = sanitizeTriedHistory(body.triedHistory);
    const unitCostMicro =
      typeof body.unitCostEur === "number" && Number.isFinite(body.unitCostEur) && body.unitCostEur >= 0
        ? Math.min(Math.round(MAX_UNIT_COST * 1_000_000), Math.round(body.unitCostEur * 1_000_000))
        : Math.round(DEFAULT_UNIT_COST_EUR * 1_000_000);

    const now = new Date().toISOString();
    const priceMilli = Math.max(1, Math.round(offer.pricePerImg * 1000));
    const packPriceCents = Math.max(0, Math.round(offer.pricePerImg * offer.packImages * 100));

    await db
      .prepare(
        `INSERT INTO dashboard_run (
          id, active, phase, data_mode, agent_target, billing_mode, day,
          price_per_img_milli_eur, pack_images, pack_price_cents,
          you_pct, margin_pct, profit_per_agent_cents, iteration,
          swarm_experiment_id, boat_status, boat_note, tried_history_json,
          unit_cost_micro_eur, started_at, updated_at, stopped_at
        ) VALUES (?, 1, 'optimizing', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, NULL, ?, ?, ?, ?, ?, ?, NULL)
        ON CONFLICT(id) DO UPDATE SET
          active = 1,
          phase = 'optimizing',
          data_mode = excluded.data_mode,
          agent_target = excluded.agent_target,
          billing_mode = excluded.billing_mode,
          day = excluded.day,
          price_per_img_milli_eur = excluded.price_per_img_milli_eur,
          pack_images = excluded.pack_images,
          pack_price_cents = excluded.pack_price_cents,
          you_pct = excluded.you_pct,
          margin_pct = excluded.margin_pct,
          profit_per_agent_cents = excluded.profit_per_agent_cents,
          iteration = 1,
          swarm_experiment_id = NULL,
          boat_status = excluded.boat_status,
          boat_note = excluded.boat_note,
          tried_history_json = excluded.tried_history_json,
          unit_cost_micro_eur = excluded.unit_cost_micro_eur,
          started_at = excluded.started_at,
          updated_at = excluded.updated_at,
          stopped_at = NULL`,
      )
      .bind(
        PRIMARY_RUN_ID,
        dataMode,
        agentTarget,
        offer.billingMode,
        day,
        priceMilli,
        offer.packImages,
        packPriceCents,
        youPct,
        marginPct,
        profitPerAgentCents,
        boatStatus,
        boatNote,
        JSON.stringify(triedHistory),
        unitCostMicro,
        now,
        now,
      )
      .run();

    const started = await readPrimaryRow(db);
    return jsonNoStore({ run: started ? rowToRunState(started) : createIdleRunState() }, 200);
  }

  if (method === "PATCH" && url.pathname === "/api/run") {
    const existing = await readPrimaryRow(db);
    if (existing?.active !== 1) {
      return jsonNoStore({ error: "run_not_active", message: "No active run to update." }, 409);
    }

    let body: Record<string, unknown>;
    try {
      body = (await request.json()) as Record<string, unknown>;
    } catch {
      return jsonNoStore({ error: "invalid_json" }, 400);
    }

    // A live Market DB run takes its price, cut, steps and phase from the run estimate only. A stale
    // browser tab must not overwrite them.
    if (existing.data_mode === "market" && existing.swarm_experiment_id) {
      for (const key of [
        "offer",
        "youPct",
        "marginPct",
        "profitPerAgentEur",
        "iteration",
        "triedHistory",
        "phase",
      ]) {
        delete body[key];
      }
    }

    const nextOffer = parseOffer(body.offer) ?? {
      pricePerImg: existing.price_per_img_milli_eur / 1000,
      packImages: existing.pack_images,
      billingMode: existing.billing_mode as PricingModel,
    };
    const nextPhase: PersistentRunPhase =
      body.phase === "optimizing" || body.phase === "confirmed"
        ? body.phase
        : (existing.phase as PersistentRunPhase);
    const nextDataMode: PersistentDataMode = VALID_DATA_MODES.has(body.dataMode as PersistentDataMode)
      ? (body.dataMode as PersistentDataMode)
      : (existing.data_mode as PersistentDataMode);
    const nextDay = body.day !== undefined ? clampInt(body.day, 0, 365, existing.day) : existing.day;
    const nextYouPct =
      body.youPct !== undefined ? clampInt(body.youPct, 0, 100, existing.you_pct) : existing.you_pct;
    const nextMarginPct =
      body.marginPct !== undefined
        ? clampInt(body.marginPct, -100, 100, existing.margin_pct)
        : existing.margin_pct;
    const nextProfitCents =
      typeof body.profitPerAgentEur === "number" && Number.isFinite(body.profitPerAgentEur)
        ? Math.round(body.profitPerAgentEur * 100)
        : existing.profit_per_agent_cents;
    const nextIteration =
      body.iteration !== undefined ? clampInt(body.iteration, 1, 99, existing.iteration) : existing.iteration;

    let nextSwarmExpId = existing.swarm_experiment_id;
    if (body.swarmExperimentId === null) {
      nextSwarmExpId = null;
    } else if (typeof body.swarmExperimentId === "string" && EXP_ID_RE.test(body.swarmExperimentId)) {
      nextSwarmExpId = body.swarmExperimentId;
    }

    const nextBoatStatus: BoatRunStatus = VALID_BOAT_STATUSES.has(body.boatStatus as BoatRunStatus)
      ? (body.boatStatus as BoatRunStatus)
      : (existing.boat_status as BoatRunStatus);
    const nextBoatNote =
      body.boatNote === null
        ? null
        : typeof body.boatNote === "string"
          ? body.boatNote.slice(0, 400)
          : existing.boat_note;
    const nextTriedJson =
      body.triedHistory !== undefined
        ? JSON.stringify(sanitizeTriedHistory(body.triedHistory))
        : existing.tried_history_json;

    const now = new Date().toISOString();
    const priceMilli = Math.max(1, Math.round(nextOffer.pricePerImg * 1000));
    const packPriceCents = Math.max(0, Math.round(nextOffer.pricePerImg * nextOffer.packImages * 100));

    await db
      .prepare(
        `UPDATE dashboard_run
         SET phase = ?, data_mode = ?, billing_mode = ?, day = ?,
             price_per_img_milli_eur = ?, pack_images = ?, pack_price_cents = ?,
             you_pct = ?, margin_pct = ?, profit_per_agent_cents = ?, iteration = ?,
             swarm_experiment_id = ?, boat_status = ?, boat_note = ?,
             tried_history_json = ?, updated_at = ?
         WHERE id = ? AND active = 1`,
      )
      .bind(
        nextPhase,
        nextDataMode,
        nextOffer.billingMode,
        nextDay,
        priceMilli,
        nextOffer.packImages,
        packPriceCents,
        nextYouPct,
        nextMarginPct,
        nextProfitCents,
        nextIteration,
        nextSwarmExpId,
        nextBoatStatus,
        nextBoatNote,
        nextTriedJson,
        now,
        PRIMARY_RUN_ID,
      )
      .run();

    const updated = await readPrimaryRow(db);
    return jsonNoStore({ run: updated ? rowToRunState(updated) : createIdleRunState() });
  }

  if (method === "POST" && url.pathname === "/api/run/stop") {
    const now = new Date().toISOString();
    const existing = await readPrimaryRow(db);
    if (existing?.active === 1 && existing.data_mode === "market" && existing.swarm_experiment_id) {
      await autoSaveReplay(env, existing, fetchImpl);
    }
    if (existing) {
      await db
        .prepare(
          `UPDATE dashboard_run
           SET active = 0, phase = 'idle', updated_at = ?, stopped_at = ?
           WHERE id = ?`,
        )
        .bind(now, now, PRIMARY_RUN_ID)
        .run();
    } else {
      await db
        .prepare(
          `INSERT INTO dashboard_run (id, active, phase, updated_at, stopped_at)
           VALUES (?, 0, 'idle', ?, ?)`,
        )
        .bind(PRIMARY_RUN_ID, now, now)
        .run();
    }
    const stopped = await readPrimaryRow(db);
    return jsonNoStore({ run: stopped ? rowToRunState(stopped) : createIdleRunState() });
  }

  // The "run hourly" switch lives on the row whether or not a run is active.
  if (method === "POST" && url.pathname === "/api/run/hourly") {
    let enabled = false;
    try {
      enabled = ((await request.json()) as { enabled?: unknown }).enabled === true;
    } catch {
      return jsonNoStore({ error: "invalid_json" }, 400);
    }
    const now = new Date().toISOString();
    const existing = await readPrimaryRow(db);
    if (existing) {
      await db
        .prepare("UPDATE dashboard_run SET run_hourly = ?, updated_at = ? WHERE id = ?")
        .bind(enabled ? 1 : 0, now, PRIMARY_RUN_ID)
        .run();
    } else {
      await db
        .prepare(
          "INSERT INTO dashboard_run (id, active, phase, run_hourly, updated_at) VALUES (?, 0, 'idle', ?, ?)",
        )
        .bind(PRIMARY_RUN_ID, enabled ? 1 : 0, now)
        .run();
    }
    const row = await readPrimaryRow(db);
    return jsonNoStore({ run: row ? rowToRunState(row) : createIdleRunState() });
  }

  if (method === "GET" && url.pathname === "/api/run/purchases") {
    const existing = await readPrimaryRow(db);
    if (existing?.active !== 1 || !existing.swarm_experiment_id) {
      return jsonNoStore({
        purchases: [],
        verified_count: 0,
        verified_revenue_cents: 0,
        db_live: true,
      });
    }

    try {
      const rows = await db
        .prepare("SELECT * FROM mock_purchases WHERE experiment_id = ? ORDER BY created_at DESC LIMIT 200")
        .bind(existing.swarm_experiment_id)
        .all<PurchaseDbRow>();
      const purchases: Purchase[] = [];
      for (const row of rows.results) {
        try {
          purchases.push(rowToPurchase(row));
        } catch {
          // Skip malformed rows rather than breaking the ledger.
        }
      }
      const verified = purchases.filter((p) => p.verified && p.status === "paid");
      const verifiedRevenueCents = verified.reduce((acc, p) => acc + p.amount_cents, 0);
      return jsonNoStore({
        purchases,
        verified_count: verified.length,
        verified_revenue_cents: verifiedRevenueCents,
        db_live: true,
      });
    } catch (err) {
      return jsonNoStore({
        purchases: [],
        verified_count: 0,
        verified_revenue_cents: 0,
        db_live: false,
        error: err instanceof Error ? err.message : "Failed to read mock_purchases.",
      });
    }
  }

  return jsonNoStore({ error: "not_found" }, 404);
}
