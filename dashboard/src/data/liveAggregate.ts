import type { AgentLiveState, AgentRun, LiveRoomInit } from "@arctic/contracts";
import type { CheckoutPhase, LiveAgentTicket, LiveTelemetry } from "./liveOptimizer.ts";
import type { CompetitorSpec } from "./marketField.ts";
import { UNITS_AXIS } from "./product.ts";
import type { RunEstimate } from "./runEstimate.ts";

/** Smallest weight an undecided leaning counts for, so early leanings still show on the map. */
const MIN_LEANING_WEIGHT = 0.1;
/** Share of planned runs that must be decided before the price is called confirmed. */
const CONFIRM_SHARE = 0.6;
const MAX_MAP_PACK = UNITS_AXIS.max;

export interface LiveAggregate {
  planned: number;
  total: number;
  active: number;
  decided: number;
  errored: number;
  /** True once any agent leans toward a vendor. Before that the screen shows loading states. */
  hasSignal: boolean;
  /** Conviction-weighted share of agents leaning toward or buying the target, 0..100. */
  targetPct: number;
  /** Same weighting per competitor id, 0..100. */
  rivalPct: Record<string, number>;
  /** Vendors the map does not know. */
  otherPct: number;
  avgConviction: number;
  /** Where target demand concentrates over the experiment's variants. Null until an agent leans to the target. */
  markerTarget: { pricePerImg: number; packImages: number } | null;
  converged: boolean;
  phaseCounts: Record<CheckoutPhase, number>;
  rivalDiverted: number;
  /** Agents that decided on the target. */
  targetBuyers: number;
  /** Of those, how many reached checkout through the agent-ready API. */
  agentApiBuyers: number;
  /** Of those, how many credit the agent-ready checkout in their reasoning. */
  agentReadyCites: number;
}

const PAYMENT_PROVIDER_RE = /\b(creem|stripe|paddle|paypal|lemon ?squeezy|gumroad|fastspring)\b/i;

/** Payment processors are where a buyer pays the merchant, never a vendor of their own. */
export function isPaymentProvider(vendor: string | null | undefined): boolean {
  return Boolean(vendor && PAYMENT_PROVIDER_RE.test(vendor));
}

/** Matches a vendor name or host to a map competitor by the first word of its name. */
export function matchCompetitorId(vendor: string, competitors: CompetitorSpec[]): string | null {
  if (isPaymentProvider(vendor)) return null;
  const lower = vendor.toLowerCase();
  for (const c of competitors) {
    const token = c.name.toLowerCase().split(/[\s.]/)[0] ?? "";
    if (token.length >= 3 && lower.includes(token)) return c.id;
  }
  return null;
}

function variantPosition(
  init: LiveRoomInit | null,
  variantId: string,
): { pricePerImg: number; packImages: number } | null {
  const v = init?.variants.find((x) => x.id === variantId);
  if (!v?.units_included || v.units_included <= 0) return null;
  return {
    pricePerImg: v.price_cents / 100 / v.units_included,
    packImages: Math.min(MAX_MAP_PACK, v.units_included),
  };
}

/** Where an agent sits in the checkout pipeline. The pipeline counts, its filter and the map agree on this. */
export function pipelinePhase(a: AgentLiveState): CheckoutPhase | "rival" | "error" {
  if (a.phase === "error" || a.outcome === "error") return "error";
  if (a.phase === "starting" || a.phase === "searching") return "searching";
  if (a.phase === "reading" || a.phase === "comparing") return "comparing";
  if (a.phase === "deciding") return "considering";
  if (a.phase === "checkout") return "buying";
  if (a.outcome === "bought_target") return "confirmed";
  return "rival";
}

function isDecided(a: AgentLiveState): boolean {
  return a.outcome === "bought_target" || a.outcome === "bought_competitor";
}

export function aggregateLive(
  agents: AgentLiveState[],
  init: LiveRoomInit | null,
  competitors: CompetitorSpec[],
): LiveAggregate {
  const phaseCounts: Record<CheckoutPhase, number> = {
    searching: 0,
    comparing: 0,
    considering: 0,
    buying: 0,
    confirmed: 0,
    rebuying: 0,
  };
  const rivalWeight: Record<string, number> = {};
  let targetWeight = 0;
  let otherWeight = 0;
  let convictionSum = 0;
  let leaningCount = 0;
  let decided = 0;
  let errored = 0;
  let rivalDiverted = 0;
  let targetBuyers = 0;
  let agentApiBuyers = 0;
  let agentReadyCites = 0;
  const markerAcc = { w: 0, p: 0, v: 0 };

  for (const a of agents) {
    const stage = pipelinePhase(a);
    if (stage === "error") {
      errored += 1;
      continue;
    }
    const done = isDecided(a);
    if (done) decided += 1;
    if (stage === "rival") {
      if (done) rivalDiverted += 1;
    } else {
      phaseCounts[stage] += 1;
    }

    const named = done ? a.chosen_vendor : a.inclination.vendor;
    const vendor = isPaymentProvider(named) ? null : named;
    const isTarget = done ? a.outcome === "bought_target" : a.inclination.is_target;
    if (!vendor && !isTarget) continue;
    const weight = done ? 1 : Math.max(MIN_LEANING_WEIGHT, a.inclination.conviction);
    leaningCount += 1;
    convictionSum += done ? 1 : a.inclination.conviction;

    if (isTarget) {
      targetWeight += weight;
      const pos = variantPosition(init, a.variant_id);
      if (pos) {
        markerAcc.w += weight;
        markerAcc.p += pos.pricePerImg * weight;
        markerAcc.v += pos.packImages * weight;
      }
      if (done) {
        targetBuyers += 1;
        if (a.checkout_path === "agent_api") agentApiBuyers += 1;
        if (a.cites_agent_ready) agentReadyCites += 1;
      }
      continue;
    }
    const compId = vendor ? matchCompetitorId(vendor, competitors) : null;
    if (compId) rivalWeight[compId] = (rivalWeight[compId] ?? 0) + weight;
    else otherWeight += weight;
  }

  const totalWeight = targetWeight + otherWeight + Object.values(rivalWeight).reduce((s, w) => s + w, 0);
  const pct = (w: number) => (totalWeight > 0 ? Math.round((w / totalWeight) * 100) : 0);
  const rivalPct: Record<string, number> = {};
  for (const c of competitors) rivalPct[c.id] = pct(rivalWeight[c.id] ?? 0);

  const planned = init?.planned_runs ?? agents.length;
  const finished = decided + errored;
  const converged =
    planned > 0 && (finished >= planned || decided >= Math.max(3, Math.ceil(planned * CONFIRM_SHARE)));

  return {
    planned,
    total: agents.length,
    active: agents.length - finished,
    decided,
    errored,
    hasSignal: totalWeight > 0,
    targetPct: pct(targetWeight),
    rivalPct,
    otherPct: pct(otherWeight),
    avgConviction: leaningCount > 0 ? convictionSum / leaningCount : 0,
    markerTarget:
      markerAcc.w > 0
        ? { pricePerImg: markerAcc.p / markerAcc.w, packImages: Math.round(markerAcc.v / markerAcc.w) }
        : null,
    converged,
    phaseCounts,
    rivalDiverted,
    targetBuyers,
    agentApiBuyers,
    agentReadyCites,
  };
}

function ticketPhase(a: AgentLiveState): CheckoutPhase {
  if (a.outcome === "bought_target") return "confirmed";
  if (a.phase === "checkout") return "buying";
  if (a.phase === "deciding" || a.outcome) return "considering";
  if (a.phase === "reading" || a.phase === "comparing") return "comparing";
  return "searching";
}

/** Pipeline and buyer-feed numbers from the live room. */
export function telemetryFromLive(
  agg: LiveAggregate,
  agents: AgentLiveState[],
  pricePerImg: number,
  iteration: number,
  estimate: RunEstimate | null,
): LiveTelemetry {
  const tickets: LiveAgentTicket[] = [...agents]
    .sort((a, b) => b.updated_at.localeCompare(a.updated_at))
    .slice(0, 8)
    .map((a) => {
      const leanVendor = isPaymentProvider(a.inclination.vendor) ? null : a.inclination.vendor;
      const lean = leanVendor
        ? ` Leaning ${leanVendor} (${Math.round(a.inclination.conviction * 100)}%).`
        : "";
      return {
        id: a.run_id.replace(/^run_/, ""),
        model: a.model.split("/").pop() ?? a.model,
        persona: a.persona_id,
        phase: ticketPhase(a),
        vendor: a.chosen_vendor ?? leanVendor ?? "",
        pricePerImg,
        creditsBought: 0,
        tokensUsed: a.tokens_used ?? 0,
        reason: `${a.last_action ?? "Starting"}.${lean}`.replace(/\.\./g, "."),
        isRealRun: true,
      };
    });
  return {
    iteration,
    phaseCounts: agg.phaseCounts,
    rivalDiverted: agg.rivalDiverted,
    activeAgents: agg.total,
    settledAgents: agg.decided + agg.errored,
    decisionRatePerMin: 0,
    totalCreditsBought: estimate?.credits_bought ?? 0,
    totalTokensUsed: estimate?.tokens_processed ?? agents.reduce((sum, a) => sum + (a.tokens_used ?? 0), 0),
    creemCheckouts: estimate?.verified_orders ?? 0,
    rebuyCount: 0,
    recentTickets: tickets,
  };
}

/** Lets the map draw live agents with the same particle code it uses for finished runs. */
export function liveStateAsRun(a: AgentLiveState): AgentRun {
  const vendor = a.chosen_vendor ?? a.inclination.vendor;
  const leansTarget = a.outcome ? a.outcome === "bought_target" : a.inclination.is_target;
  return {
    id: a.run_id,
    experiment_id: a.experiment_id,
    variant_id: a.variant_id,
    agent: {
      persona_id: a.persona_id,
      persona_label: a.persona_id,
      prompt_variant: 0,
      model: a.model,
      budget_cents: 0,
    },
    mission: "",
    sandbox_id: a.sandbox_id,
    started_at: a.updated_at,
    ended_at: null,
    outcome: leansTarget ? "bought_target" : vendor ? "bought_competitor" : null,
    chosen_vendor: vendor,
    reason: a.last_action ?? "",
    vendors_seen: a.considering,
    mentions_test: false,
    tokens_in: 0,
    tokens_out: 0,
    cost_cents: 0,
    trace_url: null,
  };
}
