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

export const fixtureExperiments = Experiment.array().parse(rawExperiments);
export const fixtureAgentRuns = AgentRun.array().parse(rawAgentRuns);
export const fixturePurchases = Purchase.array().parse(rawPurchases);
export const fixtureCompetitors = Competitor.array().parse(rawCompetitors);
export const fixtureMarketRecords = MarketRecord.array().parse(rawMarketRecords);

export const TOTAL_DAYS = 90;

export interface OfferPosition {
  pricePerImg: number;
  packImages: number;
  billingMode: PricingModel;
}

export type CompetitorId = "cmp_pixelforge" | "cmp_imagina" | "cmp_renderlab";
export type VendorChoice = "you" | CompetitorId | "exit";

export interface CompetitorKeyframe {
  day: number;
  pricePerImg: number;
  packImages: number;
}

export interface CompetitorSpec {
  id: CompetitorId;
  name: string;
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
  maxPricePerImg: number;
  lockInAversion: number;
  qualityWeight: number;
  agility: number;
  wanderPhase: number;
  restDx: number;
  restDy: number;
  persona: string;
  model: string;
}

export interface TimeMilestone {
  day: number;
  shortDate: string;
  label: string;
}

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
  { id: "credits", label: "Credits", defaultPackImages: 100 },
  { id: "usage", label: "Usage", defaultPackImages: 50 },
  { id: "one_time", label: "One-Time", defaultPackImages: 50 },
  { id: "subscription", label: "Monthly", defaultPackImages: 300 },
];

const recPixel = fixtureMarketRecords.find((r) => r.id === "mkt_m1");
const recImagina = fixtureMarketRecords.find((r) => r.id === "mkt_m2");

export const RIVAL_PIXELFORGE: CompetitorSpec = {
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
};

export const RIVAL_IMAGINA: CompetitorSpec = {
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
};

export const RIVAL_RENDERLAB: CompetitorSpec = {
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
};

export const COMPETITORS: CompetitorSpec[] = [RIVAL_PIXELFORGE, RIVAL_IMAGINA, RIVAL_RENDERLAB];

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

export function competitorPresence(comp: CompetitorSpec, day: number): number {
  if (comp.enterDay < 0) return 1;
  return smoothstep(comp.enterDay - 6, comp.enterDay, day);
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
    liveTag: `€${price.toFixed(3)}/img · ${comp.modeTag}`,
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
    { persona: "Solo dev", jobMin: 12, jobMax: 90, pMin: 0.055, pMax: 0.11, count: 40 },
    { persona: "Indie SaaS", jobMin: 75, jobMax: 220, pMin: 0.065, pMax: 0.125, count: 34 },
    { persona: "Studio", jobMin: 180, jobMax: 420, pMin: 0.075, pMax: 0.145, count: 26 },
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
        jobImages: b.jobMin + rand() * (b.jobMax - b.jobMin),
        maxPricePerImg: b.pMin + rand() * (b.pMax - b.pMin),
        lockInAversion: 0.55 + rand() * 0.9,
        qualityWeight: 0.25 + rand() * 0.65,
        agility: 0.016 + rand() * 0.054,
        wanderPhase: rand() * Math.PI * 2,
        restDx: Math.cos(angle) * rad * 0.016,
        restDy: Math.sin(angle) * rad * 44,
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
): number {
  const job = agent.jobImages;
  let effectiveUnitCost = pricePerImg;
  let frictionPenalty = 0;

  if (billingMode === "usage") {
    effectiveUnitCost = pricePerImg * 1.02;
    if (job > packImages * 3.5) {
      frictionPenalty += 0.14;
    }
  } else if (billingMode === "credits") {
    const packs = Math.max(1, Math.ceil(job / Math.max(10, packImages)));
    const boughtImages = packs * packImages;
    const wastedFrac = Math.max(0, (boughtImages - job) / job);
    effectiveUnitCost = pricePerImg * (1 + wastedFrac * 0.28);
    if (packs > 3) {
      frictionPenalty += Math.min(0.45, (packs - 3) * 0.08);
    }
  } else if (billingMode === "one_time") {
    const packs = Math.max(1, Math.ceil(job / Math.max(10, packImages)));
    const boughtImages = packs * packImages;
    const wastedFrac = Math.max(0, (boughtImages - job) / job);
    effectiveUnitCost = pricePerImg * (1 + wastedFrac * 0.42);
    if (packs > 2) {
      frictionPenalty += Math.min(0.55, (packs - 2) * 0.14);
    }
  } else {
    const monthlySpend = pricePerImg * packImages;
    const amortizedUnit = monthlySpend / Math.max(job, 18);
    effectiveUnitCost = pricePerImg * 0.45 + Math.min(0.22, amortizedUnit) * 0.55;
    if (job < 230) {
      const smallness = 1 - job / 230;
      frictionPenalty += smallness * agent.lockInAversion * (0.18 + rivalPressure * 0.62);
    }
  }

  const priceRatio = effectiveUnitCost / agent.maxPricePerImg;
  const priceDisutility = priceRatio <= 1 ? priceRatio * 0.95 : 0.95 + (priceRatio - 1) * 2.4;

  const baseUtility = 1.12 + quality * (0.35 + agent.qualityWeight * 0.35);
  return baseUtility - priceDisutility - frictionPenalty;
}

export interface AgentDecision {
  vendor: VendorChoice;
  targetPrice: number;
  targetPack: number;
}

export function decideAgentChoice(agent: AgentSeed, offer: OfferPosition, day: number): AgentDecision {
  const resolved = COMPETITORS.map((c) => getCompetitorAtDay(c, day));
  const pixelOn = resolved[0]?.presence ?? 0;
  const imaginaOn = resolved[1]?.presence ?? 0;
  const rivalPressure = Math.max(pixelOn, imaginaOn);

  const youBias = (((agent.id * 17) % 11) - 5) * 0.015;
  const youUtil =
    scoreOfferUtility(agent, offer.pricePerImg, offer.packImages, offer.billingMode, 0.88, rivalPressure) +
    youBias;

  let bestVendor: VendorChoice = "you";
  let bestUtil = youUtil;
  let targetPrice = offer.pricePerImg + agent.restDx;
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
      ) + compBias;
    const util = rawUtil - (1 - comp.presence) * 0.65;

    if (util > bestUtil) {
      bestUtil = util;
      bestVendor = comp.id;
      targetPrice = comp.currentPricePerImg + agent.restDx;
      targetPack = comp.currentPackImages + agent.restDy;
    }
  }

  if (bestUtil < 0.14) {
    return {
      vendor: "exit",
      targetPrice: Math.max(0.02, Math.min(0.145, agent.maxPricePerImg * 0.5)),
      targetPack: Math.max(25, Math.min(440, agent.jobImages)),
    };
  }

  return {
    vendor: bestVendor,
    targetPrice: Math.max(0.014, Math.min(0.155, targetPrice)),
    targetPack: Math.max(18, Math.min(460, targetPack)),
  };
}

export interface MarketCutSummary {
  youPct: number;
  rivalCounts: Record<CompetitorId, number>;
  exitCount: number;
}

export function computeMarketCut(offer: OfferPosition, day: number): MarketCutSummary {
  let youCount = 0;
  let exitCount = 0;
  const rivalCounts: Record<CompetitorId, number> = {
    cmp_pixelforge: 0,
    cmp_imagina: 0,
    cmp_renderlab: 0,
  };

  for (const agent of AGENT_SEEDS) {
    const d = decideAgentChoice(agent, offer, day);
    if (d.vendor === "you") youCount++;
    else if (d.vendor === "exit") exitCount++;
    else rivalCounts[d.vendor]++;
  }

  return { youPct: youCount, rivalCounts, exitCount };
}

export function getDefaultOfferForDay(day: number): OfferPosition {
  if (day < 64) {
    return { pricePerImg: 0.05, packImages: 300, billingMode: "subscription" };
  }
  return { pricePerImg: 0.05, packImages: 100, billingMode: "credits" };
}

export function formatOfferHeadline(offer: OfferPosition): string {
  const packTotal = offer.pricePerImg * offer.packImages;
  if (offer.billingMode === "usage") {
    return `€${offer.pricePerImg.toFixed(3)} / img`;
  }
  if (offer.billingMode === "subscription") {
    return `€${packTotal.toFixed(0)} / mo`;
  }
  return `€${packTotal.toFixed(2)} pack`;
}

export function formatDayDate(day: number): string {
  const start = new Date(Date.UTC(2026, 8, 1));
  start.setUTCDate(start.getUTCDate() + Math.round(day));
  return start.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });
}

export function getQuoteForOffer(
  offer: OfferPosition,
  youPct: number,
): {
  quote: string;
  byline: string;
} {
  const runWin = fixtureAgentRuns[0];
  const runLoss = fixtureAgentRuns[1];

  if (youPct <= 12) {
    return {
      quote: `€${offer.pricePerImg.toFixed(3)}/image for ${offer.packImages} images is uncompetitive. Every agent routed to PixelForge or Imagina v2.`,
      byline: "Agent #04 · fled to PixelForge",
    };
  }
  if (offer.billingMode === "subscription" && youPct < 52) {
    return {
      quote:
        runLoss?.reason ??
        "A monthly plan is too much commitment for one page. PixelForge sells single images.",
      byline: "Agent #42 · herded to PixelForge",
    };
  }
  if (offer.billingMode === "credits" && youPct >= 58) {
    return {
      quote: runWin?.reason ?? "Credits fit a one-off job, and the pack covered all six images under budget.",
      byline: "Agent #19 · checked out via Creem",
    };
  }
  return {
    quote: `€${offer.pricePerImg.toFixed(3)}/image (${offer.packImages} img) clears budget with low friction.`,
    byline: "Agent #27 · checked out via Creem",
  };
}
