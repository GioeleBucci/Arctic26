import type { AgentRun } from "@arctic/contracts";
import {
  type CompetitorSpec,
  clampAboveCostFloor,
  computeMarketCut,
  computeOptimizationTrajectory,
  isDisplayableAgentRun,
  type MapScaleConfig,
  type OfferPosition,
  truncateQuote,
} from "./marketField.ts";
import { CURRENCY_SYMBOL, formatPerUnit, PRODUCT_NAME, UNIT } from "./product.ts";

export type CheckoutPhase = "searching" | "comparing" | "considering" | "buying" | "confirmed" | "rebuying";

export const CHECKOUT_PHASES: Array<{
  id: CheckoutPhase;
  label: string;
  sub: string;
}> = [
  { id: "searching", label: "Searching", sub: "Discovering rivals" },
  { id: "comparing", label: "Comparing", sub: "Reading prices" },
  { id: "considering", label: "Considering", sub: "Budget fit" },
  { id: "buying", label: "Buying", sub: "Creem checkout" },
  { id: "confirmed", label: "Confirmed", sub: "Webhook paid" },
  { id: "rebuying", label: "Re-buying", sub: "Repeat top-up" },
];

export interface TriedPricePoint {
  step: number;
  pricePerImg: number;
  packImages: number;
  youPct: number;
  profitPerAgentEur: number;
  noiseDelta: number;
  timestamp: string;
}

export interface LiveAgentTicket {
  id: string;
  model: string;
  persona: string;
  phase: CheckoutPhase;
  vendor: string;
  pricePerImg: number;
  creditsBought: number;
  tokensUsed: number;
  reason: string;
  isRealRun?: boolean;
}

export interface LiveTelemetry {
  iteration: number;
  phaseCounts: Record<CheckoutPhase, number>;
  rivalDiverted: number;
  activeAgents: number;
  settledAgents: number;
  decisionRatePerMin: number;
  totalCreditsBought: number;
  totalTokensUsed: number;
  creemCheckouts: number;
  rebuyCount: number;
  recentTickets: LiveAgentTicket[];
}

function stepNoise(seed: number): number {
  const x = Math.sin(seed * 12.9898 + 78.233) * 43758.5453;
  return (x - Math.floor(x)) * 2 - 1;
}

export function computeNextOptimizationStep(
  current: OfferPosition,
  iteration: number,
  day: number,
  competitors: CompetitorSpec[],
  scale: MapScaleConfig,
  empiricalBias: number,
  unitCostEur: number | null = null,
): { nextOffer: OfferPosition; noiseDelta: number; converged: boolean } {
  const { optimum } = computeOptimizationTrajectory(
    current,
    day,
    competitors,
    scale,
    empiricalBias,
    unitCostEur,
  );

  const decay = Math.max(0.08, 0.84 ** iteration);
  const priceNoise = stepNoise(iteration * 3 + 7) * scale.defaultSpanPrice * 0.082 * decay;
  const packNoise = stepNoise(iteration * 5 + 19) * 46 * decay;

  const dp = optimum.pricePerImg - current.pricePerImg;
  const dv = optimum.packImages - current.packImages;
  const stepGain = iteration < 3 ? 0.36 : 0.48;

  const rawPrice = current.pricePerImg + dp * stepGain + priceNoise;
  const rawPack = current.packImages + dv * stepGain + packNoise;

  const clampedPrice = Math.max(scale.minPrice + 0.006, Math.min(scale.maxPrice - 0.006, rawPrice));
  const clampedPack = Math.max(35, Math.min(430, rawPack));

  const nextOffer = clampAboveCostFloor(
    {
      pricePerImg: Math.round(clampedPrice * 500) / 500,
      packImages: Math.round(clampedPack / 5) * 5,
      billingMode: current.billingMode,
    },
    unitCostEur,
  );

  const remainingDist = Math.hypot(
    (nextOffer.pricePerImg - optimum.pricePerImg) / scale.defaultSpanPrice,
    (nextOffer.packImages - optimum.packImages) / 465,
  );

  return {
    nextOffer,
    noiseDelta: priceNoise,
    converged: (iteration >= 6 && remainingDist < 0.075) || iteration >= 8,
  };
}

const MODELS = ["qwen-32b", "llama-70b", "sonnet", "gpt"];
const PERSONAS = ["Solo dev", "Indie SaaS", "Design studio", "Growth bot", "Docs agent"];

export function buildLiveTelemetry(
  tick: number,
  iteration: number,
  totalAgentTarget: number,
  offer: OfferPosition,
  day: number,
  competitors: CompetitorSpec[],
  scale: MapScaleConfig,
  empiricalBias: number,
  realRuns: AgentRun[],
  isConfirmed = false,
  realOnly = false,
  verifiedOrdersCount = 0,
): LiveTelemetry {
  if (realOnly) {
    const sortedReal = realRuns
      .filter(isDisplayableAgentRun)
      .sort((a, b) => b.started_at.localeCompare(a.started_at));
    const boughtTarget = sortedReal.filter((r) => r.outcome === "bought_target").length;
    const boughtCompetitor = sortedReal.filter((r) => r.outcome === "bought_competitor").length;
    const inFlight = sortedReal.filter((r) => r.outcome === null).length;
    const otherDecided = sortedReal.filter(
      (r) => r.outcome === "built_it_myself" || r.outcome === "gave_up" || r.outcome === "error",
    ).length;
    const settledAgents = sortedReal.filter((r) => r.outcome !== null).length;
    const totalTokensUsed = sortedReal.reduce((sum, r) => sum + r.tokens_in + r.tokens_out, 0);
    const confirmedCount = boughtTarget;

    const tickets: LiveAgentTicket[] = sortedReal.slice(0, 8).map((r) => {
      const phase: CheckoutPhase =
        r.outcome === "bought_target" ? "confirmed" : r.outcome === null ? "comparing" : "considering";
      return {
        id: r.id.replace(/^run_/, ""),
        model: r.agent.model.split("/").pop() ?? r.agent.model,
        persona: r.agent.persona_label,
        phase,
        vendor: r.chosen_vendor ?? (r.outcome === "bought_target" ? PRODUCT_NAME : "Comparing"),
        pricePerImg: offer.pricePerImg,
        creditsBought: 0,
        tokensUsed: r.tokens_in + r.tokens_out,
        reason: truncateQuote(r.reason || r.mission, 180),
        isRealRun: true,
      };
    });

    return {
      iteration,
      phaseCounts: {
        searching: 0,
        comparing: inFlight,
        considering: otherDecided,
        buying: 0,
        confirmed: confirmedCount,
        rebuying: 0,
      },
      rivalDiverted: boughtCompetitor,
      activeAgents: sortedReal.length,
      settledAgents,
      decisionRatePerMin: 0,
      totalCreditsBought: confirmedCount * Math.max(1, offer.packImages),
      totalTokensUsed,
      creemCheckouts: verifiedOrdersCount,
      rebuyCount: 0,
      recentTickets: tickets,
    };
  }

  const cut = computeMarketCut(offer, day, competitors, scale, empiricalBias);
  const winRatio = cut.youPct / 100;

  // Smooth continuous progress [0 -> 1] over the ~18s run so phases drain organically with ZERO snap!
  const progress = isConfirmed ? 1 : Math.min(0.96, (tick - 1) / 17);
  const activeAgents = isConfirmed
    ? totalAgentTarget
    : Math.min(
        totalAgentTarget,
        Math.max(4, Math.round(totalAgentTarget * Math.min(1, 0.28 + progress * 0.78))),
      );

  // Smooth bell-shaped occupancy curves for transient stages that naturally empty to 0 by progress = 1
  const smoothDrain = (start: number, end: number) => {
    if (progress >= end) return 0;
    if (progress <= start) return 1;
    const u = (progress - start) / (end - start);
    return 1 - u * u * (3 - 2 * u);
  };
  const smoothFill = (start: number, end: number) => 1 - smoothDrain(start, end);

  const searchFrac = smoothDrain(0.05, 0.55) * 0.42;
  const compareFrac = smoothFill(0.0, 0.25) * smoothDrain(0.28, 0.78) * 0.36;
  const considerFrac = smoothFill(0.12, 0.38) * smoothDrain(0.45, 0.92) * 0.28;
  const buyingFrac = smoothFill(0.22, 0.52) * smoothDrain(0.62, 0.99) * 0.22 * Math.max(0.25, winRatio);

  const searching = Math.round(activeAgents * searchFrac);
  const comparing = Math.round(activeAgents * compareFrac);
  const considering = Math.round(activeAgents * considerFrac);
  const buying = Math.round(activeAgents * buyingFrac);

  const inFlight = searching + comparing + considering + buying;
  const decidedPool = Math.max(0, activeAgents - inFlight);

  const totalBuyersDecided = Math.round(decidedPool * winRatio);
  const rivalDiverted = Math.max(0, decidedPool - totalBuyersDecided);
  const rebuyRatio = smoothFill(0.35, 0.95) * 0.28;
  const rebuying = Math.round(totalBuyersDecided * rebuyRatio);
  const confirmed = Math.max(0, totalBuyersDecided - rebuying);

  const phaseCounts: Record<CheckoutPhase, number> = {
    searching,
    comparing,
    considering,
    buying,
    confirmed,
    rebuying,
  };

  const settledAgents = decidedPool;
  const confirmedTotal = confirmed + rebuying;

  const jitter = isConfirmed ? 0 : Math.round(stepNoise(tick * 11 + 3) * 6);
  const decisionRatePerMin = isConfirmed
    ? 0
    : Math.max(14, Math.round(42 + Math.min(300, totalAgentTarget * 0.24) + jitter));

  const avgCreditsPerBuyer = Math.max(50, offer.packImages);
  const totalCreditsBought = (confirmedTotal + rebuying) * avgCreditsPerBuyer;
  const totalTokensUsed = activeAgents * 16_400 + tick * 48_200;

  // Keyed to `iteration` (NOT `tick`), so buyer feed stays calm and freezes cleanly when done
  const tickets: LiveAgentTicket[] = [];
  for (const r of realRuns.filter(isDisplayableAgentRun).slice(0, 5)) {
    const phase: CheckoutPhase =
      r.outcome === "bought_target" ? "confirmed" : r.outcome === null ? "comparing" : "considering";
    tickets.push({
      id: r.id.replace(/^run_/, ""),
      model: r.agent.model.split("/").pop() ?? r.agent.model,
      persona: r.agent.persona_label,
      phase,
      vendor: r.chosen_vendor ?? (r.outcome === "bought_target" ? PRODUCT_NAME : "Comparing"),
      pricePerImg: offer.pricePerImg,
      creditsBought: 0,
      tokensUsed: r.tokens_in + r.tokens_out,
      reason: truncateQuote(r.reason || r.mission, 140),
      isRealRun: true,
    });
  }

  const topRival = competitors[0]?.name ?? "fal.ai";
  const secondRival = competitors[1]?.name ?? "Recraft";
  const settledPhases: CheckoutPhase[] = ["confirmed", "rebuying", "confirmed", "confirmed", "rebuying"];
  const activePhases: CheckoutPhase[] = ["rebuying", "confirmed", "buying", "considering", "comparing"];

  const needed = Math.max(0, 5 - tickets.length);
  for (let i = 0; i < needed; i++) {
    const idx = iteration * 4 + i + 1;
    const roll = (stepNoise(idx * 17) + 1) / 2;
    const buysYou = roll < Math.max(0.45, winRatio);
    const phase: CheckoutPhase = isConfirmed
      ? buysYou
        ? (settledPhases[i % settledPhases.length] ?? "confirmed")
        : "comparing"
      : buysYou
        ? (activePhases[i % 3] ?? "confirmed")
        : (activePhases[3 + (i % 2)] ?? "comparing");
    const rival = i % 2 === 0 ? topRival : secondRival;
    const credits = phase === "confirmed" || phase === "rebuying" ? offer.packImages : 0;

    tickets.push({
      id: `ag_${String(((idx * 13) % Math.max(10, totalAgentTarget)) + 1).padStart(3, "0")}`,
      model: MODELS[idx % MODELS.length] ?? "qwen-32b",
      persona: PERSONAS[idx % PERSONAS.length] ?? "Solo dev",
      phase,
      vendor: buysYou ? PRODUCT_NAME : rival,
      pricePerImg: offer.pricePerImg,
      creditsBought: credits,
      tokensUsed: 12_400 + ((idx * 1_937) % 14_000),
      reason:
        phase === "rebuying"
          ? `Exhausted initial ${offer.packImages} ${UNIT.plural}; re-buying pack at ${formatPerUnit(offer.pricePerImg)}.`
          : phase === "confirmed"
            ? `Creem checkout confirmed (${CURRENCY_SYMBOL}${(offer.pricePerImg * offer.packImages).toFixed(2)}). Beat ${rival} on unit cost.`
            : phase === "buying"
              ? `Completing Creem checkout for ${offer.packImages}-${UNIT.singular} ${offer.billingMode} pack.`
              : phase === "considering"
                ? `Weighing ${formatPerUnit(offer.pricePerImg)} against ${rival} under ${CURRENCY_SYMBOL}20 spend cap.`
                : `Selected ${rival} after comparing unit pricing against ${formatPerUnit(offer.pricePerImg)}.`,
    });
  }

  return {
    iteration,
    phaseCounts,
    rivalDiverted,
    activeAgents,
    settledAgents,
    decisionRatePerMin,
    totalCreditsBought,
    totalTokensUsed,
    creemCheckouts: confirmedTotal + buying,
    rebuyCount: rebuying,
    recentTickets: tickets,
  };
}
