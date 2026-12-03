import type { AgentRun } from "@arctic/contracts";
import {
  type CompetitorSpec,
  computeMarketCut,
  computeOptimizationTrajectory,
  type MapScaleConfig,
  type OfferPosition,
} from "./marketField.ts";

export type CheckoutPhase = "searching" | "comparing" | "considering" | "buying" | "confirmed" | "rebuying";

export const CHECKOUT_PHASES: Array<{
  id: CheckoutPhase;
  label: string;
  sub: string;
}> = [
  { id: "searching", label: "Searching", sub: "Discovering live rivals" },
  { id: "comparing", label: "Comparing", sub: "Reading pricing & units" },
  { id: "considering", label: "Considering", sub: "Checking budget fit" },
  { id: "buying", label: "Buying", sub: "In Creem checkout" },
  { id: "confirmed", label: "Confirmed", sub: "Webhook verified" },
  { id: "rebuying", label: "Re-buying", sub: "Top-up credit packs" },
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
  activeAgents: number;
  settledAgents: number;
  decisionRatePerMin: number;
  totalCreditsBought: number;
  totalTokensUsed: number;
  creemCheckouts: number;
  rebuyCount: number;
  recentTickets: LiveAgentTicket[];
}

/** Deterministic pseudo-random helper for reproducible exploration noise */
function stepNoise(seed: number): number {
  const x = Math.sin(seed * 12.9898 + 78.233) * 43758.5453;
  return (x - Math.floor(x)) * 2 - 1; // [-1, 1]
}

/**
 * Computes the next exploratory optimization step for LumenFrame (every ~2.4s).
 * Moves toward the swarm-found profitable optimum with realistic exploration noise
 * that narrows over iterations so the character visibly "finds its way".
 */
export function computeNextOptimizationStep(
  current: OfferPosition,
  iteration: number,
  day: number,
  competitors: CompetitorSpec[],
  scale: MapScaleConfig,
  empiricalBias: number,
): { nextOffer: OfferPosition; noiseDelta: number; converged: boolean } {
  const { optimum } = computeOptimizationTrajectory(current, day, competitors, scale, empiricalBias);

  // Exploration noise decays cleanly as the swarm refines its estimate
  const decay = Math.max(0.14, 0.88 ** iteration);
  const priceNoise = stepNoise(iteration * 3 + 7) * scale.defaultSpanPrice * 0.085 * decay;
  const packNoise = stepNoise(iteration * 5 + 19) * 48 * decay;

  const dp = optimum.pricePerImg - current.pricePerImg;
  const dv = optimum.packImages - current.packImages;
  const stepGain = iteration < 3 ? 0.34 : 0.42;

  const rawPrice = current.pricePerImg + dp * stepGain + priceNoise;
  const rawPack = current.packImages + dv * stepGain + packNoise;

  const clampedPrice = Math.max(scale.minPrice + 0.006, Math.min(scale.maxPrice - 0.006, rawPrice));
  const clampedPack = Math.max(35, Math.min(430, rawPack));

  const nextOffer: OfferPosition = {
    pricePerImg: Math.round(clampedPrice * 500) / 500,
    packImages: Math.round(clampedPack / 5) * 5,
    billingMode: current.billingMode,
  };

  const remainingDist = Math.hypot(
    (nextOffer.pricePerImg - optimum.pricePerImg) / scale.defaultSpanPrice,
    (nextOffer.packImages - optimum.packImages) / 465,
  );

  return {
    nextOffer,
    noiseDelta: priceNoise,
    converged: iteration >= 8 && remainingDist < 0.055,
  };
}

const MODELS = ["qwen-32b", "llama-70b", "sonnet", "gpt"];
const PERSONAS = ["Solo dev", "Indie SaaS", "Design studio", "Growth bot", "Docs agent"];

/**
 * Generates real-time checkout phase counts & live streaming agent tickets for the current tick,
 * seamlessly incorporating real AgentRun rows from the Swarm Runner whenever present.
 */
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
): LiveTelemetry {
  const cut = computeMarketCut(offer, day, competitors, scale, empiricalBias);
  const winRatio = cut.youPct / 100;

  // Progress wave across checkout phases as ticks advance
  const wave = Math.min(1, 0.14 + tick * 0.075);
  const activeAgents = Math.min(
    totalAgentTarget,
    Math.max(4, Math.round(totalAgentTarget * Math.min(1, 0.25 + tick * 0.12))),
  );

  const buyersTotal = Math.round(activeAgents * winRatio);
  const confirmed = Math.round(buyersTotal * Math.min(0.76, Math.max(0, wave - 0.12)));
  const rebuying = Math.round(confirmed * Math.min(0.32, Math.max(0, (tick - 3) * 0.055)));
  const buying = Math.max(0, Math.round((buyersTotal - confirmed) * 0.58));
  const nonBuyers = Math.max(0, activeAgents - confirmed - buying);
  const considering = Math.round(nonBuyers * 0.34);
  const comparing = Math.round(nonBuyers * 0.38);
  const searching = Math.max(0, activeAgents - confirmed - buying - considering - comparing);

  const phaseCounts: Record<CheckoutPhase, number> = {
    searching,
    comparing,
    considering,
    buying,
    confirmed: Math.max(0, confirmed - rebuying),
    rebuying,
  };

  const settledAgents = Math.min(activeAgents, Math.round(activeAgents * Math.min(0.95, wave)));
  const jitter = Math.round(stepNoise(tick * 11 + 3) * 6);
  const decisionRatePerMin = Math.max(12, Math.round(38 + totalAgentTarget * 0.32 + jitter));

  const avgCreditsPerBuyer = Math.max(50, offer.packImages);
  const totalCreditsBought = (confirmed + rebuying) * avgCreditsPerBuyer;
  const totalTokensUsed = activeAgents * 16_400 + tick * 42_800;

  // Build recent live agent feed (real Swarm Runner runs first, then dynamic live wave tickets)
  const tickets: LiveAgentTicket[] = [];

  for (const r of realRuns.slice(0, 6)) {
    const phase: CheckoutPhase =
      r.outcome === "bought_target" ? "confirmed" : r.outcome === null ? "comparing" : "considering";
    tickets.push({
      id: r.id,
      model: r.agent.model.split("/").pop() ?? r.agent.model,
      persona: r.agent.persona_label,
      phase,
      vendor: r.chosen_vendor ?? (r.outcome === "bought_target" ? "LumenFrame" : "Comparing"),
      pricePerImg: offer.pricePerImg,
      creditsBought: r.outcome === "bought_target" ? offer.packImages : 0,
      tokensUsed: r.tokens_in + r.tokens_out,
      reason: r.reason || r.mission,
      isRealRun: true,
    });
  }

  const topRival = competitors[0]?.name ?? "fal.ai";
  const secondRival = competitors[1]?.name ?? "Recraft";
  const phaseCycle: CheckoutPhase[] = [
    "rebuying",
    "confirmed",
    "buying",
    "considering",
    "comparing",
    "searching",
  ];

  const needed = Math.max(0, 7 - tickets.length);
  for (let i = 0; i < needed; i++) {
    const idx = tick * 3 + i + iteration * 5;
    const roll = (stepNoise(idx * 17) + 1) / 2;
    const buysYou = roll < winRatio;
    const phase = buysYou ? (phaseCycle[i % 3] ?? "confirmed") : (phaseCycle[3 + (i % 3)] ?? "comparing");
    const rival = i % 2 === 0 ? topRival : secondRival;
    const credits = phase === "confirmed" || phase === "rebuying" ? offer.packImages : 0;

    tickets.push({
      id: `ag_${String(((idx * 13) % totalAgentTarget) + 1).padStart(3, "0")}`,
      model: MODELS[idx % MODELS.length] ?? "qwen-32b",
      persona: PERSONAS[idx % PERSONAS.length] ?? "Solo dev",
      phase,
      vendor: buysYou ? "LumenFrame" : rival,
      pricePerImg: offer.pricePerImg,
      creditsBought: credits,
      tokensUsed: 12_400 + ((idx * 1_937) % 14_000),
      reason:
        phase === "rebuying"
          ? `Exhausted initial ${offer.packImages} images; re-buying credit pack at €${offer.pricePerImg.toFixed(3)}/img.`
          : phase === "confirmed"
            ? `Creem checkout confirmed (€${(offer.pricePerImg * offer.packImages).toFixed(2)}). Better unit economics than ${rival}.`
            : phase === "buying"
              ? `Opening Creem test checkout for ${offer.packImages}-image ${offer.billingMode} offer.`
              : phase === "considering"
                ? `Evaluating €${offer.pricePerImg.toFixed(3)}/img against ${rival} within €20 spend cap.`
                : phase === "comparing"
                  ? `Comparing LumenFrame against ${rival} and ${secondRival} pricing pages.`
                  : "Searching web for image generation APIs under budget.",
    });
  }

  return {
    iteration,
    phaseCounts,
    activeAgents,
    settledAgents,
    decisionRatePerMin,
    totalCreditsBought,
    totalTokensUsed,
    creemCheckouts: confirmed + buying,
    rebuyCount: rebuying,
    recentTickets: tickets,
  };
}
