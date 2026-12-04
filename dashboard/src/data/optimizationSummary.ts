import type {
  ActiveSitePrice,
  AgentLiveState,
  AgentRun,
  ApplyPriceResponse,
  PricingAgentDecisionResponse,
  PricingModel,
} from "@arctic/contracts";
import { isPaymentProvider, matchCompetitorId } from "./liveAggregate.ts";
import type { TriedPricePoint } from "./liveOptimizer.ts";
import {
  type CompetitorSpec,
  computeMarketCut,
  type MapScaleConfig,
  type OfferPosition,
} from "./marketField.ts";
import type { ReplayTimelineEvent } from "./replayPlayer.ts";
import { CREEM_FEE_FIXED_EUR, CREEM_FEE_PCT, type RunEstimate } from "./runEstimate.ts";

/** Consistent brand-first palette: pine green for LumenFrame, high-contrast Nordic tones for rivals. */
export const TARGET_MEMBER_ID = "lumenframe";
export const TARGET_MEMBER_COLOR = "#0B6E5B";
export const OTHER_MEMBER_ID = "__other__";
export const OTHER_MEMBER_COLOR = "#94A3B8";

export const COMPETITOR_COLORS = [
  "#1D4ED8", // Cobalt
  "#D97706", // Amber
  "#C93A2B", // Vermilion
  "#7C3AED", // Violet
  "#0891B2", // Cyan
  "#DB2777", // Rose
] as const;

const MAX_INDIVIDUAL_COMPETITORS = 5;
const MIN_LEANING_WEIGHT = 0.1;

export interface MarketShareMember {
  id: string;
  label: string;
  color: string;
  isTarget: boolean;
  startPct: number;
  finalPct: number;
  deltaPp: number;
}

export interface MarketShareTimelinePoint {
  /** 0..1 normalized position along optimization progress. */
  t: number;
  label: string;
  /** Integer 0..100 share per member id, summing to 100 when total signal > 0. */
  shares: Record<string, number>;
}

export interface OfferEconomics {
  pricePerImg: number;
  packImages: number;
  packPriceEur: number;
  billingMode: PricingModel;
  currency: string;
  sharePct: number;
  netProfitPerSaleEur: number;
  marginPct: number;
  expectedProfitPerAgentEur: number;
}

export interface ProfitComparison {
  before: OfferEconomics;
  after: OfferEconomics;
  unitCostEur: number;
  profitPerAgentDeltaEur: number;
  profitPerAgentDeltaPct: number | null;
  profitPerSaleDeltaEur: number;
  marginDeltaPp: number;
  shareDeltaPp: number;
  pricePerImgDeltaEur: number;
  offerChanged: boolean;
}

export interface OptimizationSummary {
  members: MarketShareMember[];
  timeline: MarketShareTimelinePoint[];
  finalSlices: MarketShareMember[];
  profit: ProfitComparison;
  sourceKind: "live" | "replay" | "simulated";
  sampleSize: number;
}

export interface BuildOptimizationSummaryInput {
  isReplay: boolean;
  isMarket: boolean;
  liveMode: boolean;
  offer: OfferPosition;
  unitCostEur: number;
  day: number;
  competitors: CompetitorSpec[];
  scale: MapScaleConfig;
  empiricalBias: number;
  youPct: number;
  rivalCounts: Record<string, number>;
  triedHistory: TriedPricePoint[];
  completedRuns: AgentRun[];
  liveEvents: ReplayTimelineEvent[];
  activeAgents: AgentLiveState[];
  estimate: RunEstimate | null;
  activeSitePrice: ActiveSitePrice | null;
  pricingDecision: PricingAgentDecisionResponse | null;
  pricingApplyResult: ApplyPriceResponse | null;
}

/** Largest-remainder rounding so member percentages always add up cleanly to 100%. */
export function normalizePercentWeights(
  weights: Record<string, number>,
  ids: string[],
): Record<string, number> {
  const out: Record<string, number> = {};
  let total = 0;
  for (const id of ids) {
    const w = Math.max(0, weights[id] ?? 0);
    total += w;
  }
  if (total <= 0) {
    for (const id of ids) out[id] = 0;
    return out;
  }

  const exact = ids.map((id) => {
    const raw = (Math.max(0, weights[id] ?? 0) / total) * 100;
    const floor = Math.floor(raw);
    return { id, floor, rem: raw - floor };
  });

  let sumFloor = 0;
  for (const row of exact) {
    out[row.id] = row.floor;
    sumFloor += row.floor;
  }

  const remainder = 100 - sumFloor;
  const byRem = [...exact].sort((a, b) => b.rem - a.rem || a.id.localeCompare(b.id));
  for (let i = 0; i < remainder && i < byRem.length; i += 1) {
    const row = byRem[i];
    if (row) out[row.id] = (out[row.id] ?? 0) + 1;
  }
  return out;
}

function cleanVendorLabel(raw: string): string {
  const trimmed = raw
    .replace(/^https?:\/\//i, "")
    .replace(/^www\./i, "")
    .split("/")[0]
    ?.trim();
  return trimmed || raw.trim();
}

function resolveVendorMember(
  vendor: string | null | undefined,
  competitors: CompetitorSpec[],
): { id: string; label: string } | null {
  if (!vendor || isPaymentProvider(vendor)) return null;
  const trimmed = vendor.trim();
  if (!trimmed) return null;
  if (/lumenframe/i.test(trimmed)) {
    return { id: TARGET_MEMBER_ID, label: "LumenFrame" };
  }
  const compId = matchCompetitorId(trimmed, competitors);
  if (compId) {
    const comp = competitors.find((c) => c.id === compId);
    return { id: compId, label: comp?.name ?? cleanVendorLabel(trimmed) };
  }
  const label = cleanVendorLabel(trimmed);
  const id = `vnd_${label.toLowerCase().replace(/[^a-z0-9]+/g, "_")}`;
  return { id, label };
}

function computeOfferEconomics(params: {
  pricePerImg: number;
  packImages: number;
  packPriceEur?: number;
  billingMode: PricingModel;
  currency?: string;
  sharePct: number;
  unitCostEur: number;
  expectedProfitPerAgentEurOverride?: number | null;
}): OfferEconomics {
  const packImages = Math.max(1, Math.round(params.packImages));
  const packPriceEur =
    params.packPriceEur !== undefined && Number.isFinite(params.packPriceEur)
      ? params.packPriceEur
      : params.pricePerImg * packImages;
  const pricePerImg = packPriceEur / packImages;
  const netProfitPerSaleEur =
    packPriceEur * (1 - CREEM_FEE_PCT) - CREEM_FEE_FIXED_EUR - packImages * params.unitCostEur;
  const marginPct = packPriceEur > 0 ? Math.round((netProfitPerSaleEur / packPriceEur) * 100) : 0;
  const sharePct = Math.max(0, Math.min(100, Math.round(params.sharePct)));
  const expectedProfitPerAgentEur =
    params.expectedProfitPerAgentEurOverride !== undefined &&
    params.expectedProfitPerAgentEurOverride !== null &&
    Number.isFinite(params.expectedProfitPerAgentEurOverride)
      ? params.expectedProfitPerAgentEurOverride
      : (sharePct / 100) * netProfitPerSaleEur;

  return {
    pricePerImg,
    packImages,
    packPriceEur,
    billingMode: params.billingMode,
    currency: params.currency ?? "EUR",
    sharePct,
    netProfitPerSaleEur,
    marginPct,
    expectedProfitPerAgentEur,
  };
}

interface RawBucket {
  t: number;
  label: string;
  weights: Record<string, number>;
}

function weightsFromLiveAgents(
  agents: AgentLiveState[],
  competitors: CompetitorSpec[],
  labels: Map<string, string>,
): Record<string, number> {
  const weights: Record<string, number> = { [TARGET_MEMBER_ID]: 0 };
  labels.set(TARGET_MEMBER_ID, "LumenFrame");

  for (const a of agents) {
    if (a.phase === "error" || a.outcome === "error") continue;
    const decided = a.outcome === "bought_target" || a.outcome === "bought_competitor";
    const isTarget = decided ? a.outcome === "bought_target" : a.inclination.is_target;
    const named = decided ? a.chosen_vendor : a.inclination.vendor;
    const vendor = isPaymentProvider(named) ? null : named;
    if (!isTarget && !vendor) continue;

    const w = decided ? 1 : Math.max(MIN_LEANING_WEIGHT, a.inclination.conviction);
    if (isTarget) {
      weights[TARGET_MEMBER_ID] = (weights[TARGET_MEMBER_ID] ?? 0) + w;
    } else {
      const resolved = resolveVendorMember(vendor, competitors);
      if (resolved) {
        labels.set(resolved.id, resolved.label);
        weights[resolved.id] = (weights[resolved.id] ?? 0) + w;
      }
    }
  }
  return weights;
}

function buildTimelineFromEvents(
  events: ReplayTimelineEvent[],
  competitors: CompetitorSpec[],
  labels: Map<string, string>,
): RawBucket[] {
  if (events.length === 0) return [];
  const sorted = [...events].sort((a, b) => a.offset_ms - b.offset_ms || a.state.seq - b.state.seq);
  const maxOffset = sorted[sorted.length - 1]?.offset_ms ?? 0;
  if (maxOffset <= 0) return [];

  const bucketCount = Math.min(18, Math.max(6, Math.round(sorted.length / 4)));
  const buckets: RawBucket[] = [];
  const agentMap = new Map<string, AgentLiveState>();
  let cursor = 0;

  for (let i = 0; i < bucketCount; i += 1) {
    const frac = bucketCount === 1 ? 1 : i / (bucketCount - 1);
    const cutoff = Math.round(frac * maxOffset);
    while (cursor < sorted.length && (sorted[cursor]?.offset_ms ?? 0) <= cutoff) {
      const ev = sorted[cursor];
      if (ev) {
        const prev = agentMap.get(ev.state.run_id);
        if (!prev || prev.seq <= ev.state.seq) {
          agentMap.set(ev.state.run_id, ev.state);
        }
      }
      cursor += 1;
    }
    const weights = weightsFromLiveAgents([...agentMap.values()], competitors, labels);
    const total = Object.values(weights).reduce((s, v) => s + v, 0);
    if (total <= 0) continue;
    const sec = Math.round(cutoff / 1000);
    const label = i === 0 ? "Start" : i === bucketCount - 1 ? "Final" : `${sec}s`;
    buckets.push({ t: frac, label, weights });
  }

  return buckets;
}

function buildTimelineFromCompletedRuns(
  runs: AgentRun[],
  competitors: CompetitorSpec[],
  labels: Map<string, string>,
): RawBucket[] {
  const valid = runs
    .filter((r) => r.outcome === "bought_target" || r.outcome === "bought_competitor")
    .sort((a, b) => (a.ended_at ?? a.started_at).localeCompare(b.ended_at ?? b.started_at));
  if (valid.length === 0) return [];

  labels.set(TARGET_MEMBER_ID, "LumenFrame");
  const cumulative: Record<string, number> = { [TARGET_MEMBER_ID]: 0 };
  const rawSteps: Array<{ count: number; weights: Record<string, number> }> = [];

  for (let i = 0; i < valid.length; i += 1) {
    const r = valid[i];
    if (!r) continue;
    if (r.outcome === "bought_target") {
      cumulative[TARGET_MEMBER_ID] = (cumulative[TARGET_MEMBER_ID] ?? 0) + 1;
    } else {
      const resolved = resolveVendorMember(r.chosen_vendor, competitors);
      if (resolved) {
        labels.set(resolved.id, resolved.label);
        cumulative[resolved.id] = (cumulative[resolved.id] ?? 0) + 1;
      } else {
        labels.set(OTHER_MEMBER_ID, "Other");
        cumulative[OTHER_MEMBER_ID] = (cumulative[OTHER_MEMBER_ID] ?? 0) + 1;
      }
    }
    rawSteps.push({ count: i + 1, weights: { ...cumulative } });
  }

  // Downsample smoothly to at most 18 checkpoints while preserving first and last.
  const maxPoints = 18;
  const indices: number[] = [];
  if (rawSteps.length <= maxPoints) {
    for (let i = 0; i < rawSteps.length; i += 1) indices.push(i);
  } else {
    for (let i = 0; i < maxPoints; i += 1) {
      indices.push(Math.round((i / (maxPoints - 1)) * (rawSteps.length - 1)));
    }
  }

  const deduped = [...new Set(indices)];
  return deduped.map((idx, pos) => {
    const step = rawSteps[idx];
    const t = deduped.length === 1 ? 1 : pos / (deduped.length - 1);
    const label =
      pos === 0
        ? "1st"
        : pos === deduped.length - 1
          ? `Final (${step?.count ?? valid.length})`
          : `#${step?.count ?? idx + 1}`;
    return { t, label, weights: step?.weights ?? {} };
  });
}

function buildTimelineFromTriedHistory(
  triedHistory: TriedPricePoint[],
  billingMode: PricingModel,
  day: number,
  competitors: CompetitorSpec[],
  scale: MapScaleConfig,
  empiricalBias: number,
  unitCostEur: number,
  labels: Map<string, string>,
): RawBucket[] {
  const chronological = [...triedHistory].reverse();
  if (chronological.length === 0) return [];
  labels.set(TARGET_MEMBER_ID, "LumenFrame");
  for (const c of competitors) labels.set(c.id, c.name);

  return chronological.map((pt, i) => {
    const cut = computeMarketCut(
      { pricePerImg: pt.pricePerImg, packImages: pt.packImages, billingMode },
      day,
      competitors,
      scale,
      empiricalBias,
      unitCostEur,
    );
    const weights: Record<string, number> = { [TARGET_MEMBER_ID]: cut.youPct };
    for (const [compId, count] of Object.entries(cut.rivalCounts)) {
      if (count > 0) weights[compId] = count;
    }
    const t = chronological.length === 1 ? 1 : i / (chronological.length - 1);
    const label = i === 0 ? "Start" : i === chronological.length - 1 ? "Final" : `S${pt.step}`;
    return { t, label, weights };
  });
}

function buildFallbackBucket(
  youPct: number,
  rivalCounts: Record<string, number>,
  competitors: CompetitorSpec[],
  labels: Map<string, string>,
): RawBucket[] {
  labels.set(TARGET_MEMBER_ID, "LumenFrame");
  const weights: Record<string, number> = { [TARGET_MEMBER_ID]: Math.max(0, youPct) };
  for (const c of competitors) {
    const v = rivalCounts[c.id] ?? 0;
    if (v > 0) {
      labels.set(c.id, c.name);
      weights[c.id] = v;
    }
  }
  return [
    { t: 0, label: "Start", weights },
    { t: 1, label: "Final", weights },
  ];
}

function finalizeMembersAndTimeline(
  buckets: RawBucket[],
  labels: Map<string, string>,
): { members: MarketShareMember[]; timeline: MarketShareTimelinePoint[]; finalSlices: MarketShareMember[] } {
  // Ensure at least 2 points so the line chart draws a clean trajectory.
  const normalizedBuckets: RawBucket[] =
    buckets.length === 1 && buckets[0]
      ? [
          { t: 0, label: "Start", weights: buckets[0].weights },
          { t: 1, label: "Final", weights: buckets[0].weights },
        ]
      : buckets.map((b, i) => ({
          ...b,
          t: buckets.length <= 1 ? 1 : i / (buckets.length - 1),
        }));

  const finalBucket = normalizedBuckets[normalizedBuckets.length - 1];
  const peakByMember = new Map<string, number>();
  for (const b of normalizedBuckets) {
    const total = Object.values(b.weights).reduce((s, v) => s + Math.max(0, v), 0);
    if (total <= 0) continue;
    for (const [id, w] of Object.entries(b.weights)) {
      const share = (Math.max(0, w) / total) * 100;
      peakByMember.set(id, Math.max(peakByMember.get(id) ?? 0, share));
    }
  }

  const competitorIds = [...peakByMember.keys()]
    .filter((id) => id !== TARGET_MEMBER_ID && id !== OTHER_MEMBER_ID && (peakByMember.get(id) ?? 0) > 0)
    .sort((a, b) => {
      const finalDiff = (finalBucket?.weights[b] ?? 0) - (finalBucket?.weights[a] ?? 0);
      if (finalDiff !== 0) return finalDiff;
      const peakDiff = (peakByMember.get(b) ?? 0) - (peakByMember.get(a) ?? 0);
      if (peakDiff !== 0) return peakDiff;
      return (labels.get(a) ?? a).localeCompare(labels.get(b) ?? b);
    });

  const keptCompetitors = competitorIds.slice(0, MAX_INDIVIDUAL_COMPETITORS);
  const foldedCompetitors = new Set(competitorIds.slice(MAX_INDIVIDUAL_COMPETITORS));
  const hasOther =
    foldedCompetitors.size > 0 || normalizedBuckets.some((b) => (b.weights[OTHER_MEMBER_ID] ?? 0) > 0);

  const memberIds = [TARGET_MEMBER_ID, ...keptCompetitors, ...(hasOther ? [OTHER_MEMBER_ID] : [])];

  const timeline: MarketShareTimelinePoint[] = normalizedBuckets.map((b) => {
    const condensed: Record<string, number> = {};
    for (const id of memberIds) condensed[id] = 0;
    for (const [id, rawW] of Object.entries(b.weights)) {
      const w = Math.max(0, rawW);
      if (id === TARGET_MEMBER_ID || keptCompetitors.includes(id)) {
        condensed[id] = (condensed[id] ?? 0) + w;
      } else if (hasOther) {
        condensed[OTHER_MEMBER_ID] = (condensed[OTHER_MEMBER_ID] ?? 0) + w;
      }
    }
    return {
      t: b.t,
      label: b.label,
      shares: normalizePercentWeights(condensed, memberIds),
    };
  });

  const firstShares = timeline[0]?.shares ?? {};
  const lastShares = timeline[timeline.length - 1]?.shares ?? {};

  const members: MarketShareMember[] = memberIds.map((id, idx) => {
    const isTarget = id === TARGET_MEMBER_ID;
    const isOther = id === OTHER_MEMBER_ID;
    const color = isTarget
      ? TARGET_MEMBER_COLOR
      : isOther
        ? OTHER_MEMBER_COLOR
        : (COMPETITOR_COLORS[(idx - 1) % COMPETITOR_COLORS.length] ?? OTHER_MEMBER_COLOR);
    const label = isTarget ? "LumenFrame (You)" : isOther ? "Other rivals" : (labels.get(id) ?? id);
    const startPct = firstShares[id] ?? 0;
    const finalPct = lastShares[id] ?? 0;
    return {
      id,
      label,
      color,
      isTarget,
      startPct,
      finalPct,
      deltaPp: finalPct - startPct,
    };
  });

  const finalSlices = members.filter((m) => m.finalPct > 0);
  return { members, timeline, finalSlices };
}

/**
 * Builds the unified post-run optimization summary for the price map popup:
 * - Animated market-share line graph over optimization time (LumenFrame + each competitor)
 * - Matching-color final market-share pie chart
 * - Before -> After profit and pricing parameter comparison
 */
export function buildOptimizationSummary(input: BuildOptimizationSummaryInput): OptimizationSummary {
  const labels = new Map<string, string>();
  let buckets: RawBucket[] = [];
  let sourceKind: "live" | "replay" | "simulated" = input.isReplay
    ? "replay"
    : input.liveMode
      ? "live"
      : "simulated";
  let sampleSize = input.completedRuns.length || input.activeAgents.length;

  if (input.isReplay || input.liveMode) {
    buckets = buildTimelineFromEvents(input.liveEvents, input.competitors, labels);
    if (buckets.length < 2 && input.completedRuns.length > 0) {
      buckets = buildTimelineFromCompletedRuns(input.completedRuns, input.competitors, labels);
    }
    if (buckets.length === 0 && input.activeAgents.length > 0) {
      const weights = weightsFromLiveAgents(input.activeAgents, input.competitors, labels);
      if (Object.values(weights).reduce((s, v) => s + v, 0) > 0) {
        buckets = [{ t: 1, label: "Final", weights }];
      }
    }
  } else {
    sourceKind = "simulated";
    buckets = buildTimelineFromTriedHistory(
      input.triedHistory,
      input.offer.billingMode,
      input.day,
      input.competitors,
      input.scale,
      input.empiricalBias,
      input.unitCostEur,
      labels,
    );
    sampleSize = Math.max(sampleSize, 100);
  }

  if (buckets.length === 0) {
    buckets = buildFallbackBucket(input.youPct, input.rivalCounts, input.competitors, labels);
  }

  const { members, timeline, finalSlices } = finalizeMembersAndTimeline(buckets, labels);
  const targetMember = members.find((m) => m.isTarget);
  const startSharePct = targetMember?.startPct ?? input.youPct;
  const finalSharePct = targetMember?.finalPct ?? input.youPct;

  // Compute Before -> After profit comparison grounded in Creem active price + optimizer/AI result.
  const chronologicalHistory = [...input.triedHistory].reverse();
  const firstStep = chronologicalHistory[0] ?? null;

  const beforeVariant =
    input.pricingDecision?.active_price_before.active_variant ??
    input.activeSitePrice?.active_variant ??
    null;
  const appliedVariant =
    input.pricingApplyResult?.active_variant ?? input.pricingDecision?.applied?.active_variant ?? null;
  const recommended = input.pricingDecision?.decision.recommended_pricing ?? null;

  let before: OfferEconomics;
  let after: OfferEconomics;

  if (input.isMarket && (beforeVariant || appliedVariant || recommended)) {
    const bPriceCents =
      beforeVariant?.price_cents ?? Math.round(input.offer.pricePerImg * input.offer.packImages * 100);
    const bUnits = Math.max(1, beforeVariant?.units_included ?? input.offer.packImages);
    const bModel = beforeVariant?.pricing_model ?? input.offer.billingMode;
    const bCurrency = beforeVariant?.currency ?? "EUR";

    // Look for an observed conversion rate for the before-variant if it was tested in the swarm.
    const matchingBeforeVariant = input.estimate?.variants.find(
      (v) => v.price_cents === bPriceCents && v.units_included === bUnits && v.pricing_model === bModel,
    );
    const beforeShare = matchingBeforeVariant?.buy_pct ?? startSharePct;

    before = computeOfferEconomics({
      pricePerImg: bPriceCents / 100 / bUnits,
      packImages: bUnits,
      packPriceEur: bPriceCents / 100,
      billingMode: bModel,
      currency: bCurrency,
      sharePct: beforeShare,
      unitCostEur: input.unitCostEur,
      expectedProfitPerAgentEurOverride: matchingBeforeVariant
        ? matchingBeforeVariant.expected_profit_per_agent_cents / 100
        : undefined,
    });

    const aPriceCents =
      appliedVariant?.price_cents ??
      recommended?.price_cents ??
      Math.round(input.offer.pricePerImg * input.offer.packImages * 100);
    const aUnits = Math.max(
      1,
      appliedVariant?.units_included ?? recommended?.units_included ?? input.offer.packImages,
    );
    const aModel = appliedVariant?.pricing_model ?? recommended?.pricing_model ?? input.offer.billingMode;
    const aCurrency = appliedVariant?.currency ?? recommended?.currency ?? bCurrency;

    const bestEstVariant =
      input.estimate?.variants.find(
        (v) => v.price_cents === aPriceCents && v.units_included === aUnits && v.pricing_model === aModel,
      ) ?? input.estimate?.variants.find((v) => v.is_best);

    const afterShare = bestEstVariant?.buy_pct ?? finalSharePct;
    const afterExpectedOverride =
      bestEstVariant && bestEstVariant.price_cents === aPriceCents && bestEstVariant.units_included === aUnits
        ? bestEstVariant.expected_profit_per_agent_cents / 100
        : undefined;

    after = computeOfferEconomics({
      pricePerImg: aPriceCents / 100 / aUnits,
      packImages: aUnits,
      packPriceEur: aPriceCents / 100,
      billingMode: aModel,
      currency: aCurrency,
      sharePct: afterShare,
      unitCostEur: input.unitCostEur,
      expectedProfitPerAgentEurOverride: afterExpectedOverride,
    });
  } else {
    const startOffer: OfferPosition = firstStep
      ? {
          pricePerImg: firstStep.pricePerImg,
          packImages: firstStep.packImages,
          billingMode: input.offer.billingMode,
        }
      : input.offer;
    const beforeCut = computeMarketCut(
      startOffer,
      input.day,
      input.competitors,
      input.scale,
      input.empiricalBias,
      input.unitCostEur,
    );
    const afterCut = computeMarketCut(
      input.offer,
      input.day,
      input.competitors,
      input.scale,
      input.empiricalBias,
      input.unitCostEur,
    );

    before = computeOfferEconomics({
      pricePerImg: startOffer.pricePerImg,
      packImages: startOffer.packImages,
      billingMode: startOffer.billingMode,
      sharePct: firstStep ? firstStep.youPct : beforeCut.youPct,
      unitCostEur: input.unitCostEur,
      expectedProfitPerAgentEurOverride: firstStep
        ? firstStep.profitPerAgentEur
        : beforeCut.expectedProfitPerAgentEur,
    });

    after = computeOfferEconomics({
      pricePerImg: input.offer.pricePerImg,
      packImages: input.offer.packImages,
      billingMode: input.offer.billingMode,
      sharePct: input.liveMode ? finalSharePct : afterCut.youPct,
      unitCostEur: input.unitCostEur,
      expectedProfitPerAgentEurOverride: input.estimate
        ? input.estimate.expected_profit_per_agent_cents / 100
        : afterCut.expectedProfitPerAgentEur,
    });
  }

  const profitPerAgentDeltaEur = after.expectedProfitPerAgentEur - before.expectedProfitPerAgentEur;
  const profitPerAgentDeltaPct =
    Math.abs(before.expectedProfitPerAgentEur) >= 0.005
      ? Math.round((profitPerAgentDeltaEur / Math.abs(before.expectedProfitPerAgentEur)) * 100)
      : null;

  const offerChanged =
    Math.round(before.packPriceEur * 100) !== Math.round(after.packPriceEur * 100) ||
    before.packImages !== after.packImages ||
    before.billingMode !== after.billingMode;

  return {
    members,
    timeline,
    finalSlices,
    profit: {
      before,
      after,
      unitCostEur: input.unitCostEur,
      profitPerAgentDeltaEur,
      profitPerAgentDeltaPct,
      profitPerSaleDeltaEur: after.netProfitPerSaleEur - before.netProfitPerSaleEur,
      marginDeltaPp: after.marginPct - before.marginPct,
      shareDeltaPp: after.sharePct - before.sharePct,
      pricePerImgDeltaEur: after.pricePerImg - before.pricePerImg,
      offerChanged,
    },
    sourceKind,
    sampleSize,
  };
}
