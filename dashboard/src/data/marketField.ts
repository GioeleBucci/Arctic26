import {
  AgentRun,
  Competitor,
  Experiment,
  MarketRecord,
  type PricingModel,
  Purchase,
} from "@arctic/contracts";
import rawAgentRuns from "@arctic/contracts/fixtures/agent-runs";
import rawCompetitors from "@arctic/contracts/fixtures/competitors";
import rawExperiments from "@arctic/contracts/fixtures/experiments";
import rawMarketRecords from "@arctic/contracts/fixtures/market-records";
import rawPurchases from "@arctic/contracts/fixtures/purchases";
import {
  CURRENCY_SYMBOL,
  DEFAULT_UNITS,
  formatPerUnit,
  formatUnitCount,
  formatUnitPrice,
  PRICE_AXIS,
  PRICE_FACTOR,
  PRODUCT_NAME,
  UNIT,
  UNITS_FACTOR,
} from "./product.ts";
import { CREEM_FEE_FIXED_EUR, CREEM_FEE_PCT } from "./runEstimate.ts";

export const fixtureExperiments = Experiment.array().parse(rawExperiments);
export const fixtureAgentRuns = AgentRun.array().parse(rawAgentRuns);
export const fixturePurchases = Purchase.array().parse(rawPurchases);
export const fixtureCompetitors = Competitor.array().parse(rawCompetitors);
export const fixtureMarketRecords = MarketRecord.array().parse(rawMarketRecords);

export const MOCK_START_UTC = Date.UTC(2026, 8, 1); // 2026-09-01
export const TOTAL_DAYS = 90;

/** Marginal cost per unit so optimization stays profitable, never racing to zero. */
export const UNIT_COST_EUR = 0.008 * PRICE_FACTOR;

/** Creem takes 3.9% plus a fixed 40 cents on every successful checkout (https://www.creem.io/pricing). */
export { CREEM_FEE_FIXED_EUR, CREEM_FEE_PCT };

const COST_FLOOR_HEADROOM_EUR = 0.001 * PRICE_FACTOR;
/** Prices snap to a grid of 1/PRICE_GRID: €0.002 for LumenFrame. */
const PRICE_GRID = 500 / PRICE_FACTOR;
/** Units-per-pack constants of the herd model, tuned on LumenFrame (factor 1). */
const units = (n: number): number => n * UNITS_FACTOR;

/** Lowest price per image that still covers the unit cost and the Creem fee on one pack checkout. */
export function breakEvenPricePerImg(unitCostEur: number, packImages: number): number {
  const n = Math.max(1, packImages);
  return (unitCostEur * n + CREEM_FEE_FIXED_EUR) / (n * (1 - CREEM_FEE_PCT));
}

/** Inverse of `breakEvenPricePerImg`: the unit cost whose break-even curve passes through this point. */
export function unitCostThroughPoint(pricePerImg: number, packImages: number): number {
  const n = Math.max(1, packImages);
  return Math.max(0, pricePerImg * (1 - CREEM_FEE_PCT) - CREEM_FEE_FIXED_EUR / n);
}

/** Pushes an offer right, onto the €0.002 price grid, until it clears the break-even curve. */
export function clampAboveCostFloor(offer: OfferPosition, unitCostEur: number | null): OfferPosition {
  if (unitCostEur === null) return offer;
  const floor = breakEvenPricePerImg(unitCostEur, offer.packImages) + COST_FLOOR_HEADROOM_EUR;
  if (offer.pricePerImg >= floor) return offer;
  return { ...offer, pricePerImg: Math.ceil(floor * PRICE_GRID) / PRICE_GRID };
}

export interface OfferPosition {
  pricePerImg: number;
  packImages: number;
  billingMode: PricingModel;
}

export type CompetitorId = string;
export type VendorChoice = "you" | "exit" | string;

export interface CompetitorKeyframe {
  day: number;
  pricePerImg: number;
  packImages: number;
}

export interface CompetitorSpec {
  id: CompetitorId;
  name: string;
  logoSrc?: string;
  pricePerImg: number;
  packImages: number;
  billingMode: PricingModel;
  quality: number;
  modeTag: string;
  enterDay: number;
  summary: string;
  history: CompetitorKeyframe[];
}

export interface ResolvedCompetitor extends CompetitorSpec {
  currentPricePerImg: number;
  currentPackImages: number;
  presence: number;
  liveTag: string;
}

export interface AgentSeed {
  id: number;
  jobImages: number;
  priceTolerance: number;
  lockInAversion: number;
  qualityWeight: number;
  agility: number;
  wanderPhase: number;
  restNormDx: number;
  restDy: number;
  persona: string;
  model: string;
}

export interface TimeMilestone {
  day: number;
  shortDate: string;
  label: string;
}

export interface MapScaleConfig {
  minPrice: number;
  maxPrice: number;
  defaultCenterPrice: number;
  defaultSpanPrice: number;
  priceTicks: number[];
  agentCeilingBase: number;
  agentCeilingSpread: number;
}

export const LIVE_SCALE: MapScaleConfig = PRICE_AXIS;

export const MOCK_SCALE: MapScaleConfig = {
  minPrice: 0.015,
  maxPrice: 0.155,
  defaultCenterPrice: 0.08,
  defaultSpanPrice: 0.145,
  priceTicks: [0.02, 0.04, 0.06, 0.08, 0.1, 0.12, 0.14],
  agentCeilingBase: 0.055,
  agentCeilingSpread: 0.09,
};

export const MILESTONES: TimeMilestone[] = [
  { day: 0, shortDate: "Sep 1", label: "Baseline" },
  { day: 30, shortDate: "Oct 1", label: "PixelForge" },
  { day: 43, shortDate: "Oct 14", label: "Imagina v2" },
  { day: 64, shortDate: "Nov 4", label: "Price cuts" },
  { day: 90, shortDate: "Nov 30", label: "Today" },
];

export const BILLING_MODES: Array<{
  id: PricingModel;
  label: string;
  defaultPackImages: number;
}> = [
  { id: "credits", label: "Credits", defaultPackImages: DEFAULT_UNITS.credits },
  { id: "usage", label: "Usage", defaultPackImages: DEFAULT_UNITS.usage },
  { id: "one_time", label: "One-Time", defaultPackImages: DEFAULT_UNITS.one_time },
  { id: "subscription", label: "Monthly", defaultPackImages: DEFAULT_UNITS.subscription },
];

const recPixel = fixtureMarketRecords.find((r) => r.id === "mkt_m1");
const recImagina = fixtureMarketRecords.find((r) => r.id === "mkt_m2");

export const MOCK_COMPETITORS: CompetitorSpec[] = [
  {
    id: "cmp_pixelforge",
    name: "PixelForge",
    pricePerImg: 0.08,
    packImages: 65,
    billingMode: "usage",
    quality: 0.78,
    modeTag: "PAYG",
    enterDay: 30,
    summary: recPixel?.summary ?? "Pay as you go, no plan needed.",
    history: [
      { day: 24, pricePerImg: 0.108, packImages: 115 },
      { day: 38, pricePerImg: 0.094, packImages: 88 },
      { day: 58, pricePerImg: 0.084, packImages: 72 },
      { day: 90, pricePerImg: 0.08, packImages: 65 },
    ],
  },
  {
    id: "cmp_imagina",
    name: "Imagina v2",
    pricePerImg: 0.078,
    packImages: 210,
    billingMode: "credits",
    quality: 0.92,
    modeTag: "viral",
    enterDay: 43,
    summary: recImagina?.summary ?? "Launch post went viral. Higher quality at the same price.",
    history: [
      { day: 38, pricePerImg: 0.102, packImages: 270 },
      { day: 52, pricePerImg: 0.09, packImages: 238 },
      { day: 72, pricePerImg: 0.081, packImages: 220 },
      { day: 90, pricePerImg: 0.078, packImages: 210 },
    ],
  },
  {
    id: "cmp_renderlab",
    name: "RenderLab",
    pricePerImg: 0.118,
    packImages: 380,
    billingMode: "subscription",
    quality: 0.85,
    modeTag: "studio",
    enterDay: -20,
    summary: "Enterprise seat plan for high-volume creative teams.",
    history: [
      { day: 0, pricePerImg: 0.14, packImages: 430 },
      { day: 35, pricePerImg: 0.132, packImages: 410 },
      { day: 60, pricePerImg: 0.124, packImages: 392 },
      { day: 90, pricePerImg: 0.118, packImages: 380 },
    ],
  },
];

export const COMPETITORS = MOCK_COMPETITORS;

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

export function competitorPresence(comp: CompetitorSpec, day: number): number {
  if (comp.enterDay <= 0) return 1;
  return smoothstep(comp.enterDay - 5, comp.enterDay, day);
}

export function getCompetitorAtDay(comp: CompetitorSpec, day: number): ResolvedCompetitor {
  const presence = competitorPresence(comp, day);
  const frames = comp.history;
  const first = frames[0];
  const last = frames[frames.length - 1];

  let price = comp.pricePerImg;
  let pack = comp.packImages;

  if (first && last) {
    if (day <= first.day) {
      price = first.pricePerImg;
      pack = first.packImages;
    } else if (day >= last.day) {
      price = last.pricePerImg;
      pack = last.packImages;
    } else {
      for (let i = 0; i < frames.length - 1; i++) {
        const a = frames[i];
        const b = frames[i + 1];
        if (!a || !b) continue;
        if (day >= a.day && day <= b.day) {
          const span = Math.max(1, b.day - a.day);
          const t = smoothstep(0, 1, (day - a.day) / span);
          price = a.pricePerImg + (b.pricePerImg - a.pricePerImg) * t;
          pack = a.packImages + (b.packImages - a.packImages) * t;
          break;
        }
      }
    }
  }

  return {
    ...comp,
    currentPricePerImg: price,
    currentPackImages: Math.round(pack),
    presence,
    liveTag: `${formatPerUnit(price)} · ${comp.modeTag}`,
  };
}

function mulberry32(seed: number): () => number {
  let a = seed;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function buildAgentSeeds(): AgentSeed[] {
  const rand = mulberry32(42);
  const bands = [
    { persona: "Solo dev", jobMin: 12, jobMax: 90, tMin: 0.0, tMax: 0.52, count: 40 },
    { persona: "Indie SaaS", jobMin: 75, jobMax: 220, tMin: 0.18, tMax: 0.78, count: 34 },
    { persona: "Studio", jobMin: 180, jobMax: 420, tMin: 0.35, tMax: 1.0, count: 26 },
  ];
  const models = ["qwen-32b", "llama-70b", "sonnet", "gpt"];
  const list: AgentSeed[] = [];
  let id = 1;
  for (const b of bands) {
    for (let i = 0; i < b.count; i++) {
      const angle = rand() * Math.PI * 2;
      const rad = 0.25 + Math.sqrt(rand()) * 0.95;
      list.push({
        id,
        jobImages: units(b.jobMin) + rand() * (units(b.jobMax) - units(b.jobMin)),
        priceTolerance: b.tMin + rand() * (b.tMax - b.tMin),
        lockInAversion: 0.55 + rand() * 0.9,
        qualityWeight: 0.25 + rand() * 0.65,
        agility: 0.016 + rand() * 0.054,
        wanderPhase: rand() * Math.PI * 2,
        restNormDx: Math.cos(angle) * rad * 0.11,
        restDy: Math.sin(angle) * rad * units(42),
        persona: b.persona,
        model: models[id % models.length] ?? "qwen-32b",
      });
      id++;
    }
  }
  return list;
}

export const AGENT_SEEDS: AgentSeed[] = buildAgentSeeds();

function scoreOfferUtility(
  agent: AgentSeed,
  pricePerImg: number,
  packImages: number,
  billingMode: PricingModel,
  quality: number,
  rivalPressure: number,
  scale: MapScaleConfig,
): number {
  const job = agent.jobImages;
  const maxPricePerImg = scale.agentCeilingBase + agent.priceTolerance * scale.agentCeilingSpread;
  let effectiveUnitCost = pricePerImg;
  let frictionPenalty = 0;

  if (billingMode === "usage") {
    effectiveUnitCost = pricePerImg * 1.02;
    if (job > packImages * 3.5) {
      frictionPenalty += 0.12;
    }
  } else if (billingMode === "credits") {
    const packs = Math.max(1, Math.ceil(job / Math.max(units(10), packImages)));
    const boughtImages = packs * packImages;
    const wastedFrac = Math.max(0, (boughtImages - job) / job);
    effectiveUnitCost = pricePerImg * (1 + wastedFrac * 0.26);
    if (packs > 3) {
      frictionPenalty += Math.min(0.45, (packs - 3) * 0.08);
    }
  } else if (billingMode === "one_time") {
    const packs = Math.max(1, Math.ceil(job / Math.max(units(10), packImages)));
    const boughtImages = packs * packImages;
    const wastedFrac = Math.max(0, (boughtImages - job) / job);
    effectiveUnitCost = pricePerImg * (1 + wastedFrac * 0.4);
    if (packs > 2) {
      frictionPenalty += Math.min(0.55, (packs - 2) * 0.14);
    }
  } else {
    const plans = Math.max(1, Math.ceil(job / Math.max(units(30), packImages)));
    const monthlySpend = plans * pricePerImg * packImages;
    const amortizedUnit = monthlySpend / Math.max(job, units(18));
    effectiveUnitCost = pricePerImg * 0.45 + Math.min(scale.maxPrice * 1.4, amortizedUnit) * 0.55;
    if (plans > 1) {
      frictionPenalty += Math.min(0.5, (plans - 1) * 0.16);
    }
    if (job < units(230)) {
      const smallness = 1 - job / units(230);
      frictionPenalty += smallness * agent.lockInAversion * (0.18 + rivalPressure * 0.62);
    }
  }

  const priceRatio = effectiveUnitCost / maxPricePerImg;
  const priceDisutility = priceRatio <= 1 ? priceRatio * 0.95 : 0.95 + (priceRatio - 1) * 2.4;

  const baseUtility = 1.12 + quality * (0.35 + agent.qualityWeight * 0.35);
  return baseUtility - priceDisutility - frictionPenalty;
}

export interface AgentDecision {
  vendor: VendorChoice;
  targetPrice: number;
  targetPack: number;
}

export function decideAgentChoice(
  agent: AgentSeed,
  offer: OfferPosition,
  day: number,
  competitors: CompetitorSpec[],
  scale: MapScaleConfig,
  empiricalBias = 0,
): AgentDecision {
  const resolved = competitors.map((c) => getCompetitorAtDay(c, day));
  const activeFlexible = resolved.filter((c) => c.presence > 0.2 && c.billingMode !== "subscription");
  const rivalPressure = Math.min(1, activeFlexible.length * 0.45);
  const restDx = agent.restNormDx * scale.defaultSpanPrice;

  const youBias = (((agent.id * 17) % 11) - 5) * 0.015 + empiricalBias;
  const youUtil =
    scoreOfferUtility(
      agent,
      offer.pricePerImg,
      offer.packImages,
      offer.billingMode,
      0.88,
      rivalPressure,
      scale,
    ) + youBias;

  let bestVendor: VendorChoice = "you";
  let bestUtil = youUtil;
  let targetPrice = offer.pricePerImg + restDx;
  let targetPack = offer.packImages + agent.restDy;

  for (const comp of resolved) {
    if (comp.presence < 0.08) continue;
    const compBias = (((agent.id * 29 + comp.name.length * 7) % 11) - 5) * 0.016;
    const rawUtil =
      scoreOfferUtility(
        agent,
        comp.currentPricePerImg,
        comp.currentPackImages,
        comp.billingMode,
        comp.quality,
        rivalPressure,
        scale,
      ) + compBias;
    const util = rawUtil - (1 - comp.presence) * 0.65;

    if (util > bestUtil) {
      bestUtil = util;
      bestVendor = comp.id;
      targetPrice = comp.currentPricePerImg + restDx;
      targetPack = comp.currentPackImages + agent.restDy;
    }
  }

  if (bestUtil < 0.14) {
    return {
      vendor: "exit",
      targetPrice: Math.max(scale.minPrice, Math.min(scale.maxPrice, scale.agentCeilingBase * 0.7)),
      targetPack: Math.max(units(25), Math.min(units(440), agent.jobImages)),
    };
  }

  return {
    vendor: bestVendor,
    targetPrice: Math.max(scale.minPrice, Math.min(scale.maxPrice, targetPrice)),
    targetPack: Math.max(units(18), Math.min(units(460), targetPack)),
  };
}

export interface MarketCutSummary {
  youPct: number;
  rivalCounts: Record<string, number>;
  exitCount: number;
  expectedProfitPerAgentEur: number;
  marginPct: number;
}

export function computeMarketCut(
  offer: OfferPosition,
  day: number,
  competitors: CompetitorSpec[],
  scale: MapScaleConfig,
  empiricalBias = 0,
  unitCostEur: number | null = null,
): MarketCutSummary {
  let youCount = 0;
  let exitCount = 0;
  let totalProfit = 0;
  const rivalCounts: Record<string, number> = {};
  for (const c of competitors) rivalCounts[c.id] = 0;

  const withFees = unitCostEur !== null;
  const unitCost = unitCostEur ?? UNIT_COST_EUR;
  const netUnitMargin = withFees
    ? offer.pricePerImg * (1 - CREEM_FEE_PCT) - CREEM_FEE_FIXED_EUR / Math.max(1, offer.packImages) - unitCost
    : Math.max(0, offer.pricePerImg - UNIT_COST_EUR);

  for (const agent of AGENT_SEEDS) {
    const d = decideAgentChoice(agent, offer, day, competitors, scale, empiricalBias);
    if (d.vendor === "you") {
      youCount++;
      const billedImages =
        offer.billingMode === "usage"
          ? agent.jobImages
          : offer.billingMode === "subscription"
            ? Math.max(1, Math.ceil(agent.jobImages / Math.max(units(30), offer.packImages))) *
              offer.packImages
            : Math.max(1, Math.ceil(agent.jobImages / Math.max(units(10), offer.packImages))) *
              offer.packImages;
      const revenue = billedImages * offer.pricePerImg;
      const cost = agent.jobImages * unitCost;
      if (withFees) {
        const checkouts =
          offer.billingMode === "usage" ? 1 : Math.max(1, Math.round(billedImages / offer.packImages));
        totalProfit += revenue * (1 - CREEM_FEE_PCT) - checkouts * CREEM_FEE_FIXED_EUR - cost;
      } else {
        totalProfit += Math.max(0, revenue - cost);
      }
    } else if (d.vendor === "exit") {
      exitCount++;
    } else {
      rivalCounts[d.vendor] = (rivalCounts[d.vendor] ?? 0) + 1;
    }
  }

  const marginPct = offer.pricePerImg > 0 ? Math.round((netUnitMargin / offer.pricePerImg) * 100) : 0;

  return {
    youPct: youCount,
    rivalCounts,
    exitCount,
    expectedProfitPerAgentEur: totalProfit / AGENT_SEEDS.length,
    marginPct,
  };
}

export interface OptimizationStep {
  pricePerImg: number;
  packImages: number;
  billingMode: PricingModel;
  youPct: number;
  profitPerAgentEur: number;
}

export interface OptimizationTrajectory {
  steps: OptimizationStep[];
  optimum: OptimizationStep;
}

/**
 * Swarm-found profitable optimum & smooth optimization trajectory.
 * Balances agent conversion share and profitable margin above GPU unit cost (€0.008/img).
 */
export function computeOptimizationTrajectory(
  currentOffer: OfferPosition,
  day: number,
  competitors: CompetitorSpec[],
  scale: MapScaleConfig,
  empiricalBias = 0,
  unitCostEur: number | null = null,
): OptimizationTrajectory {
  const minP = Math.max(UNIT_COST_EUR + 0.005 * PRICE_FACTOR, scale.minPrice + 0.004 * PRICE_FACTOR);
  const maxP = scale.maxPrice - 0.006 * PRICE_FACTOR;

  let best: OptimizationStep = {
    pricePerImg: currentOffer.pricePerImg,
    packImages: currentOffer.packImages,
    billingMode: currentOffer.billingMode,
    youPct: 0,
    profitPerAgentEur: -1,
  };

  const candidatePacks = (
    currentOffer.billingMode === "subscription"
      ? [180, 240, 300, 380, 420]
      : currentOffer.billingMode === "one_time"
        ? [40, 60, 90, 120, 160]
        : currentOffer.billingMode === "usage"
          ? [60, 100, 140, 180]
          : [80, 120, 150, 220, 300]
  ).map((n) => Math.max(1, Math.round(units(n))));

  for (let pStep = 0; pStep <= 16; pStep++) {
    const price = minP + (pStep / 16) * (maxP - minP);
    for (const pack of candidatePacks) {
      const candidate: OfferPosition = {
        pricePerImg: Math.round(price * PRICE_GRID) / PRICE_GRID,
        packImages: pack,
        billingMode: currentOffer.billingMode,
      };
      if (clampAboveCostFloor(candidate, unitCostEur) !== candidate) continue;
      const summary = computeMarketCut(candidate, day, competitors, scale, empiricalBias, unitCostEur);
      // Balance profitable revenue AND strong competitive capture share
      const shareMultiplier = 0.65 + (summary.youPct / 100) * 0.95;
      const score = summary.expectedProfitPerAgentEur * shareMultiplier;
      const bestScore = best.profitPerAgentEur * (0.65 + (best.youPct / 100) * 0.95);
      if (score > bestScore) {
        best = {
          pricePerImg: candidate.pricePerImg,
          packImages: candidate.packImages,
          billingMode: currentOffer.billingMode,
          youPct: summary.youPct,
          profitPerAgentEur: summary.expectedProfitPerAgentEur,
        };
      }
    }
  }

  const steps: OptimizationStep[] = [];
  const count = 6;
  for (let i = 0; i < count; i++) {
    const t = i / (count - 1);
    const pT = t ** 0.82;
    const vT = t ** 1.18;
    const p =
      Math.round(
        (currentOffer.pricePerImg + (best.pricePerImg - currentOffer.pricePerImg) * pT) * PRICE_GRID,
      ) / PRICE_GRID;
    const packStep = Math.max(1, Math.round(units(5)));
    const v =
      Math.round((currentOffer.packImages + (best.packImages - currentOffer.packImages) * vT) / packStep) *
      packStep;
    const sum = computeMarketCut(
      { pricePerImg: p, packImages: v, billingMode: currentOffer.billingMode },
      day,
      competitors,
      scale,
      empiricalBias,
      unitCostEur,
    );
    steps.push({
      pricePerImg: p,
      packImages: v,
      billingMode: currentOffer.billingMode,
      youPct: sum.youPct,
      profitPerAgentEur: sum.expectedProfitPerAgentEur,
    });
  }

  return { steps, optimum: best };
}

export function matchRunToMapVendor(run: AgentRun, competitors: CompetitorSpec[]): VendorChoice {
  if (run.outcome === "bought_target") return "you";
  if (run.outcome !== "bought_competitor" || !run.chosen_vendor) return "exit";
  const lower = run.chosen_vendor.toLowerCase();
  for (const c of competitors) {
    const token = c.name.toLowerCase().split(" ")[0] ?? "";
    if (token && lower.includes(token)) return c.id;
  }
  return competitors[0]?.id ?? "exit";
}

export function formatOfferHeadline(offer: OfferPosition): string {
  const packTotal = offer.pricePerImg * offer.packImages;
  if (offer.billingMode === "usage") {
    return "pay-as-you-go";
  }
  if (offer.billingMode === "subscription") {
    return `${CURRENCY_SYMBOL}${packTotal.toFixed(0)} / mo`;
  }
  if (offer.billingMode === "one_time") {
    return `${CURRENCY_SYMBOL}${packTotal.toFixed(2)} one-time`;
  }
  return `${CURRENCY_SYMBOL}${packTotal.toFixed(2)} pack`;
}

export function formatDateFromStart(startUtcMs: number, day: number): string {
  const dt = new Date(startUtcMs);
  dt.setUTCDate(dt.getUTCDate() + Math.round(day));
  return dt.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });
}

export function truncateQuote(text: string, maxChars = 120): string {
  const clean = text.replace(/\s+/g, " ").trim();
  if (clean.length <= maxChars) return clean;
  const cut = clean
    .slice(0, maxChars)
    .replace(/\s+\S*$/, "")
    .trimEnd();
  return `${cut || clean.slice(0, maxChars).trimEnd()} [...]`;
}

const INTERNAL_ERROR_REASON_RE =
  /^(LLM completion failed|LLM response for|Boat (command|POST|GET|PUT|DELETE|sandbox)|Worker fan-out failed|Agent exceeded timeout|Reached maximum of \d+ turns)/i;

export function isDisplayableAgentRun(run: AgentRun): boolean {
  if (run.outcome === "error") return false;
  const reason = (run.reason ?? "").trim();
  if (reason && INTERNAL_ERROR_REASON_RE.test(reason)) return false;
  return true;
}

export function getQuoteForOffer(
  offer: OfferPosition,
  youPct: number,
  topRivalName: string,
  liveRuns?: AgentRun[],
  realOnly = false,
): { quote: string; byline: string } {
  const latestReal = liveRuns?.find(
    (r) => isDisplayableAgentRun(r) && r.reason && r.reason.trim().length > 10,
  );
  if (latestReal) {
    const shortModel = latestReal.agent.model.split("/").pop() ?? latestReal.agent.model;
    const outcomeTag =
      latestReal.outcome === "bought_target"
        ? `bought ${PRODUCT_NAME}`
        : latestReal.chosen_vendor
          ? `chose ${latestReal.chosen_vendor}`
          : (latestReal.outcome ?? "deciding");
    return {
      quote: truncateQuote(latestReal.reason, 120),
      byline: truncateQuote(`${latestReal.id} · ${shortModel} · ${outcomeTag}`, 64),
    };
  }

  if (realOnly) {
    return {
      quote: "Waiting for real Boat/Verda buyer agent traces from the live swarm.",
      byline: "Market DB · live runs only",
    };
  }

  const runWin = fixtureAgentRuns[0];
  const runLoss = fixtureAgentRuns[1];

  if (youPct <= 14) {
    return {
      quote: truncateQuote(
        `${formatUnitPrice(offer.pricePerImg)}/${UNIT.singular} for ${formatUnitCount(offer.packImages)} is uncompetitive. Agents routed directly to ${topRivalName}.`,
        120,
      ),
      byline: `Agent #04 · fled to ${topRivalName}`,
    };
  }
  if (offer.billingMode === "subscription" && youPct < 52) {
    return {
      quote: truncateQuote(
        runLoss?.reason ??
          `A monthly plan is too much commitment for one page. ${topRivalName} sells metered API calls.`,
        120,
      ),
      byline: `Agent #42 · herded to ${topRivalName}`,
    };
  }
  if (offer.billingMode === "credits" && youPct >= 54) {
    return {
      quote: truncateQuote(
        runWin?.reason ?? "Credits fit a one-off job, and the pack covered all six images under budget.",
        120,
      ),
      byline: "Agent #19 · checked out via Creem",
    };
  }
  return {
    quote: truncateQuote(
      `${formatUnitPrice(offer.pricePerImg)}/${UNIT.singular} (${offer.packImages} ${UNIT.short}) clears budget with low friction.`,
      120,
    ),
    byline: "Agent #27 · checked out via Creem",
  };
}
