import { AgentRun, Experiment, type PricingModel, Purchase, type Variant } from "@arctic/contracts";

// Same-origin dashboard proxy (backed by the internal SWARM_SERVICE binding) and public mock origin.
export const DEFAULT_SWARM_API_BASE = "/api/simulation";
export const DEFAULT_MOCK_TARGET_URL = "https://generative.derewah.workers.dev";

export interface SwarmModelSpec {
  id: string;
  label: string;
  temperature: number;
  price_per_1m_in_cents: number;
  price_per_1m_out_cents: number;
}

export interface SwarmPersonaSummary {
  persona_id: string;
  persona_label: string;
  budget_cents: number;
  currency: string;
}

export interface SwarmPreflightResponse {
  env: {
    boat_api_key_set: boolean;
    boat_snapshot: string | null;
    verda_api_key_set: boolean;
    verda_base_url: string;
    target_origin: string;
  };
  boat:
    | {
        ok: true;
        limits: {
          canStart: boolean;
          maxConcurrent: number;
          currentSandboxes: number;
          startsPerMinute: number;
          minuteRemaining: number;
          walletBalanceDollars?: number;
        };
      }
    | { ok: false; error: string };
  verda: { ok: true; models: string[] } | { ok: false; error: string };
  mock:
    | {
        ok: true;
        health: {
          ok: boolean;
          db?: boolean;
          brand?: string;
          creem_mode?: string;
          creem_configured?: boolean;
          creem_webhook_configured?: boolean;
        };
      }
    | { ok: false; error: string };
  default_models: SwarmModelSpec[];
  personas: SwarmPersonaSummary[];
  default_missions: string[];
  prompt_count: number;
}

export interface SwarmSnapshotStatus {
  status: "idle" | "running" | "done" | "error";
  logs: string[];
  result: { snapshotName: string } | null;
  error: string | null;
}

export interface SwarmTraceStep {
  step: number;
  timestamp: string;
  kind: "assistant" | "tool_call" | "tool_result" | "error";
  tool_name?: string;
  content: string;
}

export interface SwarmAgentTrace {
  run_id: string;
  experiment_id: string;
  variant_id: string;
  model: string;
  seed: number;
  started_at: string;
  ended_at: string;
  steps: SwarmTraceStep[];
}

export interface SwarmVariantDraft {
  id?: string;
  label: string;
  pricing_model: PricingModel;
  price_cents: number;
  currency: string;
  unit: string;
  units_included: number | null;
  billing_period: "month" | "year" | null;
  creem_product_id?: string | null;
}

export interface LaunchSwarmRequest {
  name: string;
  sandbox_in_boat: boolean;
  /** Parallel VMs. */
  agent_count: number;
  /** Runs each VM works through back to back (1 to 4). */
  runs_per_vm?: number;
  max_concurrency?: number;
  seed: number;
  max_steps: number;
  models: string[];
  target_origin: string;
  variants?: SwarmVariantDraft[];
  persona_id?: string;
  budget_cents?: number;
  prompt_variant?: number;
  missions?: string[];
  vm_type?: "small" | "default" | "large" | "xlarge";
  boat_snapshot?: string;
  allow_base_image?: boolean;
}

export interface CreemCurvePoint {
  id: string;
  shortLabel: string;
  label: string;
  pricingModel: PricingModel;
  priceCents: number;
  currency: string;
  pricePerImg: number;
  packImages: number;
  creemProductId: string | null;
}

export interface Point2D {
  x: number;
  y: number;
}

/** Monotone-safe cubic Bezier control points for segment i -> i+1. */
function segmentControlPoints(
  pts: Point2D[],
  i: number,
): { p0: Point2D; cp1: Point2D; cp2: Point2D; p1: Point2D } {
  const n = pts.length;
  const pPrev = pts[Math.max(0, i - 1)] ?? pts[0] ?? { x: 0, y: 0 };
  const p0 = pts[i] ?? { x: 0, y: 0 };
  const p1 = pts[Math.min(n - 1, i + 1)] ?? p0;
  const pNext = pts[Math.min(n - 1, i + 2)] ?? p1;

  const minY = Math.min(p0.y, p1.y);
  const maxY = Math.max(p0.y, p1.y);
  const clampY = (v: number) => Math.max(minY, Math.min(maxY, v));

  const cp1: Point2D = {
    x: p0.x + (p1.x - pPrev.x) / 6,
    y: clampY(p0.y + (p1.y - pPrev.y) / 6),
  };
  const cp2: Point2D = {
    x: p1.x - (pNext.x - p0.x) / 6,
    y: clampY(p1.y - (pNext.y - p0.y) / 6),
  };
  return { p0, cp1, cp2, p1 };
}

/** Builds a smooth cubic Bezier SVG path string through the given 2D points. */
export function buildSmoothBezierPath(pts: Point2D[]): string {
  const first = pts[0];
  if (!first) return "";
  if (pts.length === 1) return `M ${first.x.toFixed(1)} ${first.y.toFixed(1)}`;
  const cmds: string[] = [`M ${first.x.toFixed(1)} ${first.y.toFixed(1)}`];
  for (let i = 0; i < pts.length - 1; i++) {
    const { cp1, cp2, p1 } = segmentControlPoints(pts, i);
    cmds.push(
      `C ${cp1.x.toFixed(1)} ${cp1.y.toFixed(1)}, ${cp2.x.toFixed(1)} ${cp2.y.toFixed(1)}, ${p1.x.toFixed(1)} ${p1.y.toFixed(1)}`,
    );
  }
  return cmds.join(" ");
}

/** Evaluates a point along the exact same smooth cubic Bezier spline at float index t in [0, pts.length - 1]. */
export function sampleSmoothBezier(pts: Point2D[], t: number): Point2D {
  const first = pts[0];
  if (!first) return { x: 0, y: 0 };
  if (pts.length === 1) return first;
  const maxIdx = pts.length - 1;
  const clamped = Math.max(0, Math.min(maxIdx, t));
  const i = Math.min(maxIdx - 1, Math.floor(clamped));
  const u = clamped - i;
  const { p0, cp1, cp2, p1 } = segmentControlPoints(pts, i);
  const inv = 1 - u;
  const b0 = inv * inv * inv;
  const b1 = 3 * inv * inv * u;
  const b2 = 3 * inv * u * u;
  const b3 = u * u * u;
  return {
    x: b0 * p0.x + b1 * cp1.x + b2 * cp2.x + b3 * p1.x,
    y: b0 * p0.y + b1 * cp1.y + b2 * cp2.y + b3 * p1.y,
  };
}

/** Maps a per-image price onto a smooth, strictly monotonic price-volume curve (higher pack = lower unit price). */
function smoothPackForPrice(pricePerImg: number): number {
  const normalized = Math.max(0, pricePerImg - 0.02);
  const raw = 60 + 255 * Math.exp(-normalized / 0.0155);
  return Math.round(raw / 5) * 5;
}

export const DEFAULT_CREEM_CURVE_POINTS: CreemCurvePoint[] = [
  {
    id: "var_sub1200",
    shortLabel: "€0.020 · Monthly",
    label: "Pro Monthly · €12.00 (600 img)",
    pricingModel: "subscription",
    priceCents: 1200,
    currency: "EUR",
    pricePerImg: 0.02,
    packImages: smoothPackForPrice(0.02),
    creemProductId: "prod_4evqiHnDVQMnn5l5ymilTA",
  },
  {
    id: "var_credits390",
    shortLabel: "€0.026 · Credits",
    label: "Credit Pack · €3.90 (150 img)",
    pricingModel: "credits",
    priceCents: 390,
    currency: "EUR",
    pricePerImg: 0.026,
    packImages: smoothPackForPrice(0.026),
    creemProductId: "prod_1yvWOoXyZHTyzsAomTuRoj",
  },
  {
    id: "var_once190",
    shortLabel: "€0.032 · Starter",
    label: "Starter Pack · €1.90 (60 img)",
    pricingModel: "one_time",
    priceCents: 190,
    currency: "EUR",
    pricePerImg: 0.032,
    packImages: smoothPackForPrice(0.032),
    creemProductId: "prod_5m7R9qyIkGN2rbSQHSz4Zy",
  },
  {
    id: "var_usage400",
    shortLabel: "€0.040 · Usage",
    label: "Pay-As-You-Go · €4.00 (100 img)",
    pricingModel: "usage",
    priceCents: 400,
    currency: "EUR",
    pricePerImg: 0.04,
    packImages: smoothPackForPrice(0.04),
    creemProductId: "prod_5yNzCho8dXnZLFpTvOsCFl",
  },
  {
    id: "var_credits500",
    shortLabel: "€0.050 · Credits",
    label: "Credit Pack · €5.00 (100 img)",
    pricingModel: "credits",
    priceCents: 500,
    currency: "EUR",
    pricePerImg: 0.05,
    packImages: smoothPackForPrice(0.05),
    creemProductId: null,
  },
  {
    id: "var_once300",
    shortLabel: "€0.060 · One-time",
    label: "One-Time · €3.00 (50 img)",
    pricingModel: "one_time",
    priceCents: 300,
    currency: "EUR",
    pricePerImg: 0.06,
    packImages: smoothPackForPrice(0.06),
    creemProductId: null,
  },
];

/** Builds a clean, evenly-spaced, strictly monotonic Creem test-price curve from live D1 mock_experiments. */
export function buildCreemPriceCurve(experiments: Experiment[]): CreemCurvePoint[] {
  const candidates: CreemCurvePoint[] = [];
  for (const exp of experiments) {
    for (const v of exp.variants) {
      const units = v.units_included && v.units_included > 0 ? v.units_included : 100;
      const pricePerImg = Math.round((v.price_cents / 100 / units) * 1000) / 1000;
      const modeShort =
        v.pricing_model === "subscription"
          ? "Monthly"
          : v.pricing_model === "one_time"
            ? "Starter"
            : v.pricing_model === "usage"
              ? "Usage"
              : "Credits";
      candidates.push({
        id: v.id,
        shortLabel: `€${pricePerImg.toFixed(3)} · ${modeShort}`,
        label: `${modeShort} · €${(v.price_cents / 100).toFixed(2)} (${units} img)`,
        pricingModel: v.pricing_model,
        priceCents: v.price_cents,
        currency: v.currency,
        pricePerImg,
        packImages: smoothPackForPrice(pricePerImg),
        creemProductId: v.creem_product_id,
      });
    }
  }

  candidates.sort((a, b) => a.pricePerImg - b.pricePerImg);

  // Merge overly-close prices (< €0.004 apart) preferring live Creem-linked variants so ticks stay clean.
  const spaced: CreemCurvePoint[] = [];
  for (const pt of candidates) {
    const prev = spaced[spaced.length - 1];
    if (!prev) {
      spaced.push(pt);
      continue;
    }
    if (pt.pricePerImg - prev.pricePerImg < 0.004) {
      if (pt.creemProductId && !prev.creemProductId) {
        spaced[spaced.length - 1] = pt;
      } else if (pt.id === "var_credits390") {
        spaced[spaced.length - 1] = pt;
      }
      continue;
    }
    spaced.push(pt);
  }

  return spaced.length >= 3 ? spaced : DEFAULT_CREEM_CURVE_POINTS;
}

export interface MockExperimentsResponse {
  experiments: Experiment[];
  db_live: boolean;
}

export interface MockPurchasesResponse {
  purchases: Purchase[];
  verified_count: number;
  verified_revenue_cents: number;
  db_live: boolean;
}

export interface MockHealthPayload {
  ok: boolean;
  db?: boolean;
  brand?: string;
  creem_mode?: string;
  creem_configured?: boolean;
  creem_webhook_configured?: boolean;
}

export interface VariantMetrics {
  variant: Variant;
  totalRuns: number;
  validRuns: number;
  boughtTarget: number;
  boughtCompetitor: number;
  builtMyself: number;
  errors: number;
  conversionPct: number;
  ciHalfPct: number;
  expectedRevenuePer100Cents: number;
  verifiedCreemCount: number;
  verifiedCreemCents: number;
  isWinner: boolean;
}

export interface ExperimentAnalytics {
  totalRuns: number;
  validRuns: number;
  boughtTarget: number;
  boughtCompetitor: number;
  builtMyself: number;
  errors: number;
  overallConversionPct: number;
  overallCiHalfPct: number;
  mentionsTestCount: number;
  avgCostCents: number;
  totalTokens: number;
  paraphrasesConsistent: number;
  paraphrasesEvaluated: number;
  winner: VariantMetrics | null;
  variants: VariantMetrics[];
}

export const FALLBACK_VERDA_MODELS: SwarmModelSpec[] = [
  {
    id: "deepseek-4-1-flash-1017",
    label: "DeepSeek 4.1 Flash",
    temperature: 0.4,
    price_per_1m_in_cents: 25,
    price_per_1m_out_cents: 100,
  },
  {
    id: "glm-5-4",
    label: "GLM 5.4",
    temperature: 0.4,
    price_per_1m_in_cents: 40,
    price_per_1m_out_cents: 160,
  },
  {
    id: "kimi-k3-1-pro",
    label: "Kimi K3.1 Pro",
    temperature: 0.4,
    price_per_1m_in_cents: 60,
    price_per_1m_out_cents: 240,
  },
];

export const FALLBACK_PERSONAS: SwarmPersonaSummary[] = [
  {
    persona_id: "indie_dev",
    persona_label: "Solo developer building one landing page",
    budget_cents: 2000,
    currency: "EUR",
  },
  {
    persona_id: "startup_founder",
    persona_label: "Seed-stage founder preparing a product launch",
    budget_cents: 3500,
    currency: "EUR",
  },
  {
    persona_id: "agency_designer",
    persona_label: "Design studio lead delivering client assets",
    budget_cents: 8000,
    currency: "EUR",
  },
  {
    persona_id: "bootstrapped_maker",
    persona_label: "Bootstrapped creator on a tight budget",
    budget_cents: 1200,
    currency: "EUR",
  },
  {
    persona_id: "growth_marketer",
    persona_label: "Marketing lead running seasonal campaigns",
    budget_cents: 5000,
    currency: "EUR",
  },
];

function cleanBase(url: string): string {
  return url.trim().replace(/\/+$/, "");
}

/** Wilson 95% score interval half-width in percentage points (0..100). */
export function wilsonHalfWidthPct(successes: number, total: number): number {
  if (total <= 0) return 0;
  const z = 1.96;
  const p = successes / total;
  const denom = 1 + (z * z) / total;
  const rad = Math.sqrt((p * (1 - p) + (z * z) / (4 * total)) / total);
  return Math.round(((z * rad) / denom) * 1000) / 10;
}

export function computeExperimentAnalytics(
  experiment: Experiment | null,
  runs: AgentRun[],
  purchases: Purchase[],
): ExperimentAnalytics {
  const variantsList = experiment?.variants ?? [];
  const verifiedPurchases = purchases.filter((p) => p.verified && p.status === "paid");

  const metrics: VariantMetrics[] = variantsList.map((variant) => {
    const vRuns = runs.filter((r) => r.variant_id === variant.id);
    const boughtTarget = vRuns.filter((r) => r.outcome === "bought_target").length;
    const boughtCompetitor = vRuns.filter((r) => r.outcome === "bought_competitor").length;
    const builtMyself = vRuns.filter((r) => r.outcome === "built_it_myself").length;
    const errors = vRuns.filter((r) => r.outcome === "error").length;
    const validRuns = vRuns.filter((r) => r.outcome !== null && r.outcome !== "error").length;
    const conversionPct = validRuns > 0 ? Math.round((boughtTarget / validRuns) * 1000) / 10 : 0;
    const ciHalfPct = wilsonHalfWidthPct(boughtTarget, validRuns);
    const expectedRevenuePer100Cents =
      validRuns > 0 ? Math.round((boughtTarget / validRuns) * variant.price_cents * 100) : 0;

    const vPurchases = verifiedPurchases.filter((p) => p.variant_id === variant.id);
    const verifiedCreemCents = vPurchases.reduce((sum, p) => sum + p.amount_cents, 0);

    return {
      variant,
      totalRuns: vRuns.length,
      validRuns,
      boughtTarget,
      boughtCompetitor,
      builtMyself,
      errors,
      conversionPct,
      ciHalfPct,
      expectedRevenuePer100Cents,
      verifiedCreemCount: vPurchases.length,
      verifiedCreemCents,
      isWinner: false,
    };
  });

  // Winner = highest target conversion rate (tie-break by expected revenue per 100 agents).
  let winner: VariantMetrics | null = null;
  for (const m of metrics) {
    if (m.validRuns === 0) continue;
    if (
      !winner ||
      m.conversionPct > winner.conversionPct ||
      (m.conversionPct === winner.conversionPct &&
        m.expectedRevenuePer100Cents > winner.expectedRevenuePer100Cents)
    ) {
      winner = m;
    }
  }
  if (winner) {
    winner.isWinner = true;
  }

  const totalRuns = runs.length;
  const boughtTarget = runs.filter((r) => r.outcome === "bought_target").length;
  const boughtCompetitor = runs.filter((r) => r.outcome === "bought_competitor").length;
  const builtMyself = runs.filter((r) => r.outcome === "built_it_myself").length;
  const errors = runs.filter((r) => r.outcome === "error").length;
  const validRuns = runs.filter((r) => r.outcome !== null && r.outcome !== "error").length;
  const overallConversionPct = validRuns > 0 ? Math.round((boughtTarget / validRuns) * 1000) / 10 : 0;
  const overallCiHalfPct = wilsonHalfWidthPct(boughtTarget, validRuns);
  const mentionsTestCount = runs.filter((r) => r.mentions_test).length;
  const totalCostCents = runs.reduce((sum, r) => sum + r.cost_cents, 0);
  const avgCostCents = totalRuns > 0 ? Math.round(totalCostCents / totalRuns) : 0;
  const totalTokens = runs.reduce((sum, r) => sum + r.tokens_in + r.tokens_out, 0);

  // Paraphrase robustness: across prompt_variants present, how many rank the same winning variant #1.
  let paraphrasesConsistent = 0;
  let paraphrasesEvaluated = 0;
  if (winner && variantsList.length > 1) {
    const byParaphrase = new Map<number, AgentRun[]>();
    for (const r of runs) {
      if (r.outcome === null || r.outcome === "error") continue;
      const list = byParaphrase.get(r.agent.prompt_variant) ?? [];
      list.push(r);
      byParaphrase.set(r.agent.prompt_variant, list);
    }
    for (const [, pRuns] of byParaphrase) {
      const countsByVar = new Map<string, { won: number; total: number }>();
      for (const r of pRuns) {
        const cur = countsByVar.get(r.variant_id) ?? { won: 0, total: 0 };
        cur.total += 1;
        if (r.outcome === "bought_target") cur.won += 1;
        countsByVar.set(r.variant_id, cur);
      }
      if (countsByVar.size === 0) continue;
      paraphrasesEvaluated += 1;
      let bestVarId: string | null = null;
      let bestRate = -1;
      for (const [vid, stat] of countsByVar) {
        const rate = stat.won / stat.total;
        if (rate > bestRate) {
          bestRate = rate;
          bestVarId = vid;
        }
      }
      if (bestVarId === winner.variant.id) {
        paraphrasesConsistent += 1;
      }
    }
  }

  return {
    totalRuns,
    validRuns,
    boughtTarget,
    boughtCompetitor,
    builtMyself,
    errors,
    overallConversionPct,
    overallCiHalfPct,
    mentionsTestCount,
    avgCostCents,
    totalTokens,
    paraphrasesConsistent,
    paraphrasesEvaluated,
    winner,
    variants: metrics,
  };
}

export async function fetchLiveMockExperiments(): Promise<MockExperimentsResponse> {
  const res = await fetch("/api/mock/experiments", { headers: { Accept: "application/json" } });
  if (!res.ok) {
    throw new Error(`D1 mock experiments HTTP ${res.status}`);
  }
  const json = (await res.json()) as { experiments?: unknown[]; db_live?: boolean };
  const experiments = Array.isArray(json.experiments)
    ? json.experiments.map((item) => Experiment.parse(item))
    : [];
  return { experiments, db_live: Boolean(json.db_live) };
}

export async function fetchLiveMockPurchases(): Promise<MockPurchasesResponse> {
  const res = await fetch("/api/mock/purchases", { headers: { Accept: "application/json" } });
  if (!res.ok) {
    throw new Error(`D1 mock purchases HTTP ${res.status}`);
  }
  const json = (await res.json()) as {
    purchases?: unknown[];
    verified_count?: number;
    verified_revenue_cents?: number;
    db_live?: boolean;
  };
  const purchases = Array.isArray(json.purchases) ? json.purchases.map((item) => Purchase.parse(item)) : [];
  return {
    purchases,
    verified_count: json.verified_count ?? purchases.filter((p) => p.verified).length,
    verified_revenue_cents: json.verified_revenue_cents ?? 0,
    db_live: Boolean(json.db_live),
  };
}

export async function fetchLiveMockHealth(origin: string): Promise<MockHealthPayload> {
  const res = await fetch(`/api/mock/health?origin=${encodeURIComponent(origin)}`, {
    headers: { Accept: "application/json" },
  });
  if (!res.ok) {
    return { ok: false };
  }
  return (await res.json()) as MockHealthPayload;
}

export async function fetchSwarmPreflight(swarmBase: string): Promise<SwarmPreflightResponse> {
  const res = await fetch(`${cleanBase(swarmBase)}/api/preflight`, {
    headers: { Accept: "application/json" },
  });
  if (!res.ok) {
    throw new Error(`Swarm preflight HTTP ${res.status}`);
  }
  return (await res.json()) as SwarmPreflightResponse;
}

export async function fetchSwarmExperiments(
  swarmBase: string,
): Promise<{ fixture_mode: boolean; experiments: Experiment[] }> {
  const res = await fetch(`${cleanBase(swarmBase)}/experiments`, {
    headers: { Accept: "application/json" },
  });
  if (!res.ok) {
    throw new Error(`Swarm experiments HTTP ${res.status}`);
  }
  const json = (await res.json()) as { fixture_mode?: boolean; experiments?: unknown[] };
  const experiments = Array.isArray(json.experiments)
    ? json.experiments.map((item) => Experiment.parse(item))
    : [];
  return { fixture_mode: Boolean(json.fixture_mode), experiments };
}

export async function fetchSwarmExperimentById(
  swarmBase: string,
  experimentId: string,
): Promise<{ fixture_mode: boolean; experiment: Experiment }> {
  const res = await fetch(`${cleanBase(swarmBase)}/experiments/${encodeURIComponent(experimentId)}`, {
    headers: { Accept: "application/json" },
  });
  if (!res.ok) {
    throw new Error(`Swarm experiment HTTP ${res.status}`);
  }
  const json = (await res.json()) as { fixture_mode?: boolean; experiment?: unknown };
  return {
    fixture_mode: Boolean(json.fixture_mode),
    experiment: Experiment.parse(json.experiment),
  };
}

export async function fetchSwarmRunsForExperiment(
  swarmBase: string,
  experimentId: string,
): Promise<{ fixture_mode: boolean; runs: AgentRun[] }> {
  const res = await fetch(`${cleanBase(swarmBase)}/experiments/${encodeURIComponent(experimentId)}/runs`, {
    headers: { Accept: "application/json" },
  });
  if (!res.ok) {
    throw new Error(`Swarm runs HTTP ${res.status}`);
  }
  const json = (await res.json()) as { fixture_mode?: boolean; runs?: unknown[] };
  const runs = Array.isArray(json.runs) ? json.runs.map((item) => AgentRun.parse(item)) : [];
  return { fixture_mode: Boolean(json.fixture_mode), runs };
}

export async function fetchSwarmTrace(
  swarmBase: string,
  experimentId: string,
  runId: string,
): Promise<SwarmAgentTrace> {
  const res = await fetch(
    `${cleanBase(swarmBase)}/traces/${encodeURIComponent(experimentId)}/${encodeURIComponent(runId)}`,
    { headers: { Accept: "application/json" } },
  );
  if (!res.ok) {
    throw new Error(`Trace HTTP ${res.status}`);
  }
  return (await res.json()) as SwarmAgentTrace;
}

export async function launchSwarmExperiment(
  swarmBase: string,
  payload: LaunchSwarmRequest,
): Promise<{ experiment: Experiment; status: string }> {
  const res = await fetch(`${cleanBase(swarmBase)}/experiments/run`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify(payload),
  });
  const text = await res.text();
  const parsed = text ? (JSON.parse(text) as Record<string, unknown>) : {};
  if (!res.ok) {
    const errMsg = typeof parsed.error === "string" ? parsed.error : `Launch failed (HTTP ${res.status})`;
    throw new Error(errMsg);
  }
  return {
    experiment: Experiment.parse(parsed.experiment),
    status: typeof parsed.status === "string" ? parsed.status : "running",
  };
}

export async function buildBoatSnapshot(
  swarmBase: string,
  name: string,
  vmType: "small" | "default",
): Promise<void> {
  const res = await fetch(`${cleanBase(swarmBase)}/api/snapshot/build`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name, vm_type: vmType }),
  });
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(body.error ?? `Snapshot build failed (HTTP ${res.status})`);
  }
}

export async function fetchBoatSnapshotStatus(swarmBase: string): Promise<SwarmSnapshotStatus> {
  const res = await fetch(`${cleanBase(swarmBase)}/api/snapshot/status`, {
    headers: { Accept: "application/json" },
  });
  if (!res.ok) {
    throw new Error(`Snapshot status HTTP ${res.status}`);
  }
  return (await res.json()) as SwarmSnapshotStatus;
}
