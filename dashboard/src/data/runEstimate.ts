import {
  ACTIVE_PRODUCT,
  type AgentLiveState,
  type Outcome,
  type PricingModel,
  type Purchase,
  type Variant,
} from "@arctic/contracts";

/**
 * The run's price estimate. The dashboard Worker computes it from stored data only, so every open
 * tab reads the same price. Pure and deterministic: the same inputs give the same estimate.
 */

export const CREEM_FEE_PCT = 0.039;
export const CREEM_FEE_FIXED_EUR = 0.4;

/** Pseudo-observations behind the pooled prior. Keeps a variant with 1 agent from swinging the price. */
const PRIOR_STRENGTH = 2;
/**
 * The best price is picked on a cautious buy rate: the estimate minus one standard error. A variant
 * seen by a handful of agents cannot win on margin alone, so the price does not leap on thin evidence.
 */
const CAUTION_Z = 1;
/** Smallest weight an undecided leaning counts for in the market cut. */
const MIN_LEANING_WEIGHT = 0.1;
const PAYMENT_PROVIDER_RE = /\b(creem|stripe|paddle|paypal|lemon ?squeezy|gumroad|fastspring)\b/i;

export interface FinishedRunRow {
  run_id: string;
  variant_id: string;
  outcome: Outcome | null;
  tokens: number;
}

export interface EstimateInput {
  plannedRuns: number;
  experimentDone: boolean;
  variants: Variant[];
  /** Live room states. Empty when the room is unreachable. */
  agents: AgentLiveState[];
  /** Runs the swarm saved to D1. These outcomes win over the room. */
  finishedRuns: FinishedRunRow[];
  purchases: Purchase[];
  unitCostEur: number;
}

export interface VariantEstimate {
  variant_id: string;
  label: string;
  pricing_model: PricingModel;
  price_cents: number;
  units_included: number;
  price_per_img: number;
  agents: number;
  decided: number;
  /** Distinct runs with a Creem-verified paid purchase on this variant. */
  verified_buys: number;
  /** Estimated chance an agent on this variant buys the target, 0..100. */
  buy_pct: number;
  /** Margin per sale after Creem fees and your cost per image, in cents. */
  profit_per_sale_cents: number;
  expected_profit_per_agent_cents: number;
  /** Profit per agent on the cautious buy rate. The best price is the highest of these. */
  cautious_profit_per_agent_cents: number;
  is_best: boolean;
}

export interface RunEstimate {
  planned_runs: number;
  /** Runs that ended, whatever the outcome. One VM can run several. */
  finished_runs: number;
  active_runs: number;
  progress_pct: number;
  confirmed: boolean;
  /** Conviction-weighted share of agents that lean toward or bought the target, 0..100. */
  market_cut_pct: number;
  best_variant_id: string | null;
  offer: { pricePerImg: number; packImages: number; billingMode: PricingModel } | null;
  margin_pct: number;
  expected_profit_per_agent_cents: number;
  variants: VariantEstimate[];
  verified_orders: number;
  verified_revenue_cents: number;
  credits_bought: number;
  images_generated: number;
  tokens_processed: number;
}

interface RunView {
  variant_id: string;
  outcome: Outcome | null;
  tokens: number;
  leaning: { isTarget: boolean; conviction: number; hasVendor: boolean } | null;
}

function isBought(outcome: Outcome | null): boolean {
  return outcome === "bought_target" || outcome === "bought_competitor";
}

/** Outcomes that count as an agent's decision. Errors are infrastructure, not a buying signal. */
function isDecided(outcome: Outcome | null): boolean {
  return outcome !== null && outcome !== "error";
}

export function profitPerSaleCents(variant: Variant, unitCostEur: number): number {
  const units = variant.units_included ?? 0;
  return variant.price_cents * (1 - CREEM_FEE_PCT) - CREEM_FEE_FIXED_EUR * 100 - unitCostEur * 100 * units;
}

export interface CostScaledVariantDraft {
  id: string;
  label: string;
  pricing_model: PricingModel;
  price_cents: number;
  currency: string;
  unit: string;
  units_included: number | null;
  billing_period: "month" | "year" | null;
  creem_product_id: string | null;
}

interface BaseVariantSpec {
  defaultId: string | null;
  idPrefix: string;
  pricingModel: PricingModel;
  defaultPriceCents: number;
  currency: string;
  unitsIncluded: number | null;
  unit: string;
  label: string;
  billingPeriod: "month" | "year" | null;
  defaultCreemProductId: string | null;
  /** Minimum multiplier over break-even before the default price is bumped. */
  minBreakEvenFactor: number;
  /** Target multiplier over break-even when generating a higher price tier. */
  targetBreakEvenFactor: number;
}

const MARGIN_BY_MODEL: Record<PricingModel, { idPrefix: string; min: number; target: number }> = {
  credits: { idPrefix: "credits", min: 1.15, target: 1.35 },
  one_time: { idPrefix: "once", min: 1.18, target: 1.45 },
  subscription: { idPrefix: "sub", min: 1.12, target: 1.2 },
  usage: { idPrefix: "usage", min: 1.15, target: 1.3 },
};

/** The active profile's variants (`offer.variants`), with the margin rules of their pricing model. */
const BASE_VARIANT_SPECS: readonly BaseVariantSpec[] = ACTIVE_PRODUCT.offer.variants.map((v) => {
  const margin = MARGIN_BY_MODEL[v.pricing_model];
  return {
    defaultId: v.id ?? null,
    idPrefix: margin.idPrefix,
    pricingModel: v.pricing_model,
    defaultPriceCents: v.price_cents,
    currency: v.currency,
    unitsIncluded: v.units_included,
    unit: v.unit,
    label: v.label,
    billingPeriod: v.billing_period,
    defaultCreemProductId: v.creem_product_id ?? null,
    minBreakEvenFactor: margin.min,
    targetBreakEvenFactor: margin.target,
  };
});

function formatMajor(cents: number): string {
  return cents % 100 === 0 ? String(cents / 100) : (cents / 100).toFixed(2);
}

function formatVariantLabel(spec: BaseVariantSpec, priceCents: number): string {
  const price = `${formatMajor(priceCents)} ${spec.currency}`;
  const units = `${spec.unitsIncluded} ${ACTIVE_PRODUCT.product.unit.plural}`;
  switch (spec.pricingModel) {
    case "credits":
      return `Credits, ${units} for ${price}`;
    case "one_time":
      return `One time, ${units} for ${price}`;
    case "subscription":
      return `Monthly, ${price}, ${units}`;
    case "usage":
      return `Usage, ${price} per ${units}`;
  }
}

/**
 * Builds the profile's swarm variants above the user's break-even cost floor (unit cost + Creem fees).
 * Keeps the default Creem-linked variants whenever they already have healthy margin.
 */
export function buildVariantsForUnitCost(unitCostEur: number): CostScaledVariantDraft[] {
  const safeCost = Number.isFinite(unitCostEur) && unitCostEur >= 0 ? unitCostEur : 0.01;
  return BASE_VARIANT_SPECS.map((spec) => {
    const fallbackId = `var_${spec.idPrefix}${spec.defaultPriceCents}`;
    if (spec.unitsIncluded === null) {
      return {
        id: spec.defaultId ?? fallbackId,
        label: spec.label,
        pricing_model: spec.pricingModel,
        price_cents: spec.defaultPriceCents,
        currency: spec.currency,
        unit: spec.unit,
        units_included: null,
        billing_period: spec.billingPeriod,
        creem_product_id: spec.defaultCreemProductId,
      };
    }
    const breakEvenCents = Math.ceil(
      (safeCost * 100 * spec.unitsIncluded + CREEM_FEE_FIXED_EUR * 100) / (1 - CREEM_FEE_PCT),
    );
    const keepDefault = spec.defaultPriceCents >= Math.ceil(breakEvenCents * spec.minBreakEvenFactor);
    const priceCents = keepDefault
      ? spec.defaultPriceCents
      : Math.max(100, Math.ceil((breakEvenCents * spec.targetBreakEvenFactor) / 10) * 10);
    return {
      id: keepDefault ? (spec.defaultId ?? fallbackId) : `var_${spec.idPrefix}${priceCents}`,
      label: formatVariantLabel(spec, priceCents),
      pricing_model: spec.pricingModel,
      price_cents: priceCents,
      currency: spec.currency,
      unit: spec.unit,
      units_included: spec.unitsIncluded,
      billing_period: spec.billingPeriod,
      creem_product_id: keepDefault ? spec.defaultCreemProductId : null,
    };
  });
}

function mergeRuns(agents: AgentLiveState[], finished: FinishedRunRow[]): Map<string, RunView> {
  const runs = new Map<string, RunView>();
  for (const a of agents) {
    const vendor = a.inclination.vendor;
    const hasVendor = Boolean(vendor) && !PAYMENT_PROVIDER_RE.test(vendor ?? "");
    runs.set(a.run_id, {
      variant_id: a.variant_id,
      outcome: a.outcome,
      tokens: a.tokens_used ?? 0,
      leaning:
        hasVendor || a.inclination.is_target
          ? { isTarget: a.inclination.is_target, conviction: a.inclination.conviction, hasVendor }
          : null,
    });
  }
  for (const f of finished) {
    const live = runs.get(f.run_id);
    runs.set(f.run_id, {
      variant_id: f.variant_id,
      outcome: f.outcome,
      tokens: Math.max(f.tokens, live?.tokens ?? 0),
      leaning: live?.leaning ?? null,
    });
  }
  return runs;
}

export function estimateRun(input: EstimateInput): RunEstimate {
  const runs = mergeRuns(input.agents, input.finishedRuns);
  const variantById = new Map(input.variants.map((v) => [v.id, v]));

  const verifiedRunsByVariant = new Map<string, Set<string>>();
  let verifiedOrders = 0;
  let verifiedRevenue = 0;
  let creditsBought = 0;
  let imagesGenerated = 0;
  for (const p of input.purchases) {
    if (!p.verified || p.status !== "paid") continue;
    verifiedOrders += 1;
    verifiedRevenue += p.amount_cents;
    creditsBought += variantById.get(p.variant_id)?.units_included ?? 0;
    imagesGenerated += p.units_used;
    const set = verifiedRunsByVariant.get(p.variant_id) ?? new Set<string>();
    set.add(p.run_id ?? p.id);
    verifiedRunsByVariant.set(p.variant_id, set);
  }

  const perVariant = new Map<
    string,
    { agents: number; decided: number; softTrials: number; softWins: number }
  >();
  let finished = 0;
  let tokens = 0;
  let targetWeight = 0;
  let totalWeight = 0;
  for (const run of runs.values()) {
    tokens += run.tokens;
    const stats = perVariant.get(run.variant_id) ?? { agents: 0, decided: 0, softTrials: 0, softWins: 0 };
    stats.agents += 1;
    if (run.outcome !== null) finished += 1;
    if (isDecided(run.outcome)) {
      stats.decided += 1;
    } else if (run.outcome === null && run.leaning) {
      // A buyer still deciding counts as a fraction of a trial, sized by its conviction.
      stats.softTrials += run.leaning.conviction;
      if (run.leaning.isTarget) stats.softWins += run.leaning.conviction;
    }
    perVariant.set(run.variant_id, stats);

    if (isBought(run.outcome)) {
      totalWeight += 1;
      if (run.outcome === "bought_target") targetWeight += 1;
    } else if (run.outcome === null && run.leaning) {
      const w = Math.max(MIN_LEANING_WEIGHT, run.leaning.conviction);
      totalWeight += w;
      if (run.leaning.isTarget) targetWeight += w;
    }
  }

  const trials = (v: Variant) => {
    const s = perVariant.get(v.id);
    return (s?.decided ?? 0) + (s?.softTrials ?? 0);
  };
  const wins = (v: Variant) =>
    (verifiedRunsByVariant.get(v.id)?.size ?? 0) + (perVariant.get(v.id)?.softWins ?? 0);
  const pooledTrials = input.variants.reduce((sum, v) => sum + trials(v), 0);
  const pooledWins = input.variants.reduce((sum, v) => sum + wins(v), 0);
  const prior = (pooledWins + 1) / (pooledTrials + 2);

  const variants: VariantEstimate[] = input.variants
    .filter((v) => (v.units_included ?? 0) > 0)
    .map((v) => {
      const units = v.units_included ?? 1;
      const buyRate = (wins(v) + PRIOR_STRENGTH * prior) / (trials(v) + PRIOR_STRENGTH);
      const stdErr = Math.sqrt((buyRate * (1 - buyRate)) / (trials(v) + PRIOR_STRENGTH + 1));
      const cautiousRate = Math.max(0, buyRate - CAUTION_Z * stdErr);
      const profit = profitPerSaleCents(v, input.unitCostEur);
      const s = perVariant.get(v.id);
      return {
        variant_id: v.id,
        label: v.label,
        pricing_model: v.pricing_model,
        price_cents: v.price_cents,
        units_included: units,
        price_per_img: v.price_cents / 100 / units,
        agents: s?.agents ?? 0,
        decided: s?.decided ?? 0,
        verified_buys: verifiedRunsByVariant.get(v.id)?.size ?? 0,
        buy_pct: Math.round(buyRate * 100),
        profit_per_sale_cents: Math.round(profit),
        expected_profit_per_agent_cents: Math.round(buyRate * profit),
        cautious_profit_per_agent_cents: Math.round(cautiousRate * profit),
        is_best: false,
      };
    })
    .sort((a, b) => a.price_per_img - b.price_per_img || a.variant_id.localeCompare(b.variant_id));

  // Best = most profit per agent, among variants with data that clear the cost floor. Once Creem has
  // confirmed a sale, only variants that sold qualify: the prior alone would crown the priciest one.
  // Ties go to the lower price per image, then the variant id, so the pick never flickers.
  const anySold = variants.some((v) => v.verified_buys > 0);
  let best: VariantEstimate | null = null;
  // With no buyer leaning to the target anywhere, every variant's rate is prior alone: no best yet.
  for (const v of pooledWins > 0 ? variants : []) {
    const variant = variantById.get(v.variant_id);
    if (!variant || trials(variant) <= 0 || v.profit_per_sale_cents <= 0) continue;
    if (anySold && v.verified_buys === 0) continue;
    if (v.cautious_profit_per_agent_cents <= 0) continue;
    if (!best || v.cautious_profit_per_agent_cents > best.cautious_profit_per_agent_cents) best = v;
  }

  const planned = Math.max(input.plannedRuns, runs.size, 1);
  const bestVariant = best ? variantById.get(best.variant_id) : undefined;
  const salePrice = best ? best.price_cents : 0;

  return {
    planned_runs: planned,
    finished_runs: finished,
    active_runs: runs.size - finished,
    progress_pct: Math.min(100, Math.round((finished / planned) * 100)),
    confirmed: input.experimentDone || finished >= planned,
    market_cut_pct: totalWeight > 0 ? Math.round((targetWeight / totalWeight) * 100) : 0,
    best_variant_id: best?.variant_id ?? null,
    offer:
      best && bestVariant
        ? {
            pricePerImg: Math.round(best.price_per_img * 10_000) / 10_000,
            packImages: best.units_included,
            billingMode: bestVariant.pricing_model,
          }
        : null,
    margin_pct: best && salePrice > 0 ? Math.round((best.profit_per_sale_cents / salePrice) * 100) : 0,
    expected_profit_per_agent_cents: best?.expected_profit_per_agent_cents ?? 0,
    variants: variants.map((v) => (best && v.variant_id === best.variant_id ? { ...v, is_best: true } : v)),
    verified_orders: verifiedOrders,
    verified_revenue_cents: verifiedRevenue,
    credits_bought: creditsBought,
    images_generated: imagesGenerated,
    tokens_processed: tokens,
  };
}
