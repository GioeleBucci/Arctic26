import {
  type AgentLiveState,
  type LiveRoomInit,
  LiveServerMessage,
  type Outcome,
  Purchase,
  Variant,
} from "@arctic/contracts";
import { estimateRun, type FinishedRunRow, type RunEstimate } from "../src/data/runEstimate.ts";

export interface EstimateEnv {
  DB: D1Database;
  /** Same-account route to arctic26-realtime. A plain fetch to its workers.dev URL fails with 1042. */
  REALTIME_SERVICE?: Fetcher;
  /** Used when the binding is absent, for example in local dev. */
  REALTIME_URL?: string;
}

const DEFAULT_REALTIME_URL = "https://arctic26-realtime.derewah.workers.dev";
const OUTCOMES = new Set<Outcome>([
  "bought_target",
  "bought_competitor",
  "built_it_myself",
  "gave_up",
  "error",
]);

interface VariantRow {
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

interface PurchaseRow {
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

interface SwarmRunRow {
  id: string;
  variant_id: string;
  outcome: string | null;
  tokens_in: number | null;
  tokens_out: number | null;
}

function experimentVariants(payloadJson: string | undefined): unknown[] {
  if (!payloadJson) return [];
  try {
    const parsed = JSON.parse(payloadJson) as { variants?: unknown };
    return Array.isArray(parsed.variants) ? parsed.variants : [];
  } catch {
    return [];
  }
}

async function fetchRoom(
  env: EstimateEnv,
  experimentId: string,
  fetchImpl: typeof fetch,
): Promise<{ init: LiveRoomInit | null; agents: AgentLiveState[] } | null> {
  const path = `/parties/swarm-room/${encodeURIComponent(experimentId)}`;
  const attempts: Array<() => Promise<Response>> = [];
  if (env.REALTIME_SERVICE) {
    const binding = env.REALTIME_SERVICE;
    attempts.push(() => binding.fetch(`https://realtime${path}`) as unknown as Promise<Response>);
  }
  const base = (env.REALTIME_URL?.trim() || DEFAULT_REALTIME_URL).replace(/\/+$/, "");
  attempts.push(() => fetchImpl(`${base}${path}`, { signal: AbortSignal.timeout(4_000) }));
  for (const attempt of attempts) {
    try {
      const res = await attempt();
      if (!res.ok) continue;
      const parsed = LiveServerMessage.safeParse(await res.json());
      if (parsed.success && parsed.data.type === "room.snapshot") {
        return { init: parsed.data.init, agents: parsed.data.agents };
      }
    } catch {
      // Try the next route.
    }
  }
  return null;
}

/** Reads everything the estimate needs for one experiment. Null when the experiment has no variants yet. */
export async function loadRunEstimate(
  env: EstimateEnv,
  experimentId: string,
  unitCostEur: number,
  fetchImpl: typeof fetch = fetch,
): Promise<RunEstimate | null> {
  const db = env.DB;
  const [room, expRow, variantRows, purchaseRows, runRows] = await Promise.all([
    fetchRoom(env, experimentId, fetchImpl),
    db
      .prepare("SELECT status, expected_runs, payload_json FROM swarm_experiments WHERE id = ?")
      .bind(experimentId)
      .first<{ status: string; expected_runs: number; payload_json: string }>()
      .catch(() => null),
    db
      .prepare("SELECT * FROM mock_variants WHERE experiment_id = ?")
      .bind(experimentId)
      .all<VariantRow>()
      .then((r) => r.results)
      .catch(() => [] as VariantRow[]),
    db
      .prepare("SELECT * FROM mock_purchases WHERE experiment_id = ?")
      .bind(experimentId)
      .all<PurchaseRow>()
      .then((r) => r.results)
      .catch(() => [] as PurchaseRow[]),
    db
      .prepare(
        `SELECT id, variant_id, outcome,
                json_extract(payload_json, '$.tokens_in') AS tokens_in,
                json_extract(payload_json, '$.tokens_out') AS tokens_out
         FROM swarm_runs WHERE experiment_id = ?`,
      )
      .bind(experimentId)
      .all<SwarmRunRow>()
      .then((r) => r.results)
      .catch(() => [] as SwarmRunRow[]),
  ]);

  // The swarm's experiment record is the source of truth. Variant ids repeat across experiments, so a
  // later experiment re-registers them in mock_variants under its own id.
  const variants: Variant[] = [];
  for (const raw of experimentVariants(expRow?.payload_json)) {
    const parsed = Variant.safeParse(raw);
    if (parsed.success) variants.push(parsed.data);
  }
  if (variants.length === 0) {
    for (const row of variantRows) {
      const parsed = Variant.safeParse(row);
      if (parsed.success) variants.push(parsed.data);
    }
  }
  if (variants.length === 0 && room?.init) variants.push(...room.init.variants);
  if (variants.length === 0) return null;

  const purchases: Purchase[] = [];
  for (const row of purchaseRows) {
    const parsed = Purchase.safeParse({ ...row, verified: row.verified === 1 });
    if (parsed.success) purchases.push(parsed.data);
  }

  const finishedRuns: FinishedRunRow[] = runRows.map((r) => ({
    run_id: r.id,
    variant_id: r.variant_id,
    outcome: r.outcome && OUTCOMES.has(r.outcome as Outcome) ? (r.outcome as Outcome) : null,
    tokens: (Number(r.tokens_in) || 0) + (Number(r.tokens_out) || 0),
  }));

  return estimateRun({
    plannedRuns: expRow?.expected_runs || room?.init?.planned_runs || 0,
    experimentDone: expRow?.status === "done",
    variants,
    agents: room?.agents ?? [],
    finishedRuns,
    purchases,
    unitCostEur,
  });
}
