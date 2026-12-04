import { type PricingModel, Purchase } from "@arctic/contracts";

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
    offer: {
      pricePerImg: 0.068,
      packImages: 260,
      billingMode: "credits",
    },
    packPriceCents: 1768,
    youPct: 0,
    marginPct: 0,
    profitPerAgentEur: 0,
    iteration: 0,
    swarmExperimentId: null,
    boatStatus: "idle",
    boatNote: null,
    triedHistory: [],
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
    startedAt: row.started_at,
    updatedAt: row.updated_at,
    stoppedAt: row.stopped_at,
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

async function readPrimaryRow(db: D1Database): Promise<DashboardRunDbRow | null> {
  return db
    .prepare("SELECT * FROM dashboard_run WHERE id = ?")
    .bind(PRIMARY_RUN_ID)
    .first<DashboardRunDbRow>();
}

export async function handlePersistentRunRequest(
  request: Request,
  url: URL,
  method: string,
  db: D1Database,
): Promise<Response | null> {
  if (url.pathname !== "/api/run" && !url.pathname.startsWith("/api/run/")) {
    return null;
  }

  if (method === "GET" && url.pathname === "/api/run") {
    try {
      const row = await readPrimaryRow(db);
      return jsonNoStore({ run: row ? rowToRunState(row) : createIdleRunState(), db_live: true });
    } catch {
      return jsonNoStore({ run: createIdleRunState(), db_live: false });
    }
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

    const offer = parseOffer(body.offer) ?? {
      pricePerImg: 0.068,
      packImages: 260,
      billingMode: "credits" as PricingModel,
    };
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
          started_at, updated_at, stopped_at
        ) VALUES (?, 1, 'optimizing', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, NULL, ?, ?, ?, ?, ?, NULL)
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
