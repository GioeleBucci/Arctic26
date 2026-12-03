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

export type EpochId = "sep" | "oct" | "nov";

export interface DemandPeak {
  /** Normalized x in [0, 1] mapping €1 -> €25 */
  nx: number;
  /** Normalized y in [0, 1] mapping Credits -> Usage -> One-Time -> Subscription */
  ny: number;
  sx: number;
  sy: number;
  strength: number;
}

export interface MapPin {
  id: string;
  kind: "optimal" | "variant" | "competitor" | "deadzone";
  label: string;
  sublabel: string;
  priceCents: number;
  pricingModel: PricingModel;
  nx: number;
  ny: number;
  winRatePct: number;
  ciHalfPct: number;
  sourceNote: string;
  detail: string;
  agentQuote: string;
  agentMeta: string;
}

export interface EpochSnapshot {
  id: EpochId;
  shortLabel: string;
  dateLabel: string;
  headlineStat: string;
  statusTag: string;
  peaks: DemandPeak[];
  pins: MapPin[];
  defaultPinId: string;
  keenableBanner: string;
}

export interface BillingBand {
  model: PricingModel;
  label: string;
  unitHint: string;
  yCenter: number;
}

const DEFAULT_BAND: BillingBand = {
  model: "credits",
  label: "CREDITS",
  unitHint: "100 images",
  yCenter: 0.125,
};

export const BILLING_BANDS: BillingBand[] = [
  DEFAULT_BAND,
  { model: "usage", label: "USAGE API", unitHint: "per image", yCenter: 0.375 },
  { model: "one_time", label: "ONE-TIME", unitHint: "50 images", yCenter: 0.625 },
  { model: "subscription", label: "SUBSCRIPTION", unitHint: "per month", yCenter: 0.875 },
];

export const PRICE_MIN_EUR = 1;
export const PRICE_MAX_EUR = 25;

export function priceToNx(priceCents: number): number {
  const eur = priceCents / 100;
  return Math.max(0.02, Math.min(0.98, (eur - PRICE_MIN_EUR) / (PRICE_MAX_EUR - PRICE_MIN_EUR)));
}

export function nxToPriceCents(nx: number): number {
  const eur = PRICE_MIN_EUR + nx * (PRICE_MAX_EUR - PRICE_MIN_EUR);
  return Math.max(100, Math.round(eur * 2) * 50);
}

export function nyToBand(ny: number): BillingBand {
  const idx = Math.min(BILLING_BANDS.length - 1, Math.max(0, Math.floor(ny * BILLING_BANDS.length)));
  return BILLING_BANDS[idx] ?? DEFAULT_BAND;
}

const primaryExp = fixtureExperiments[0];
const creditsVar = primaryExp?.variants[0];
const subVar = primaryExp?.variants[1];
const onceVar = primaryExp?.variants[2];
const recPixelForge = fixtureMarketRecords.find((r) => r.id === "mkt_m1");
const recImagina = fixtureMarketRecords.find((r) => r.id === "mkt_m2");
const runWin = fixtureAgentRuns[0];
const runLoss = fixtureAgentRuns[1];

export const EPOCH_SNAPSHOTS: Record<EpochId, EpochSnapshot> = {
  sep: {
    id: "sep",
    shortLabel: "SEP · BASELINE",
    dateLabel: "2026-09-15",
    headlineStat: "70.0% ± 6.4%",
    statusTag: "PRE-RIVAL EQUILIBRIUM",
    peaks: [
      { nx: 0.58, ny: 0.84, sx: 0.19, sy: 0.18, strength: 0.86 },
      { nx: 0.28, ny: 0.16, sx: 0.17, sy: 0.17, strength: 0.64 },
      { nx: 0.22, ny: 0.62, sx: 0.15, sy: 0.15, strength: 0.52 },
    ],
    pins: [
      {
        id: "pin_sep_sub",
        kind: "optimal",
        label: "€15 Monthly · 70.0% Win",
        sublabel: "BASELINE OFFER · CREEM LIVE",
        priceCents: subVar?.price_cents ?? 1500,
        pricingModel: "subscription",
        nx: priceToNx(subVar?.price_cents ?? 1500),
        ny: 0.84,
        winRatePct: 70.0,
        ciHalfPct: 6.4,
        sourceNote: "FIXTURE · N=40 · SEED 42",
        detail:
          "Before pay-as-you-go rivals entered search results, buyer agents accepted a €15/mo plan for batch generation.",
        agentQuote:
          "No reliable metered alternative found under €20. €15/month covers the sprint and keeps an API key active.",
        agentMeta: "verda/qwen-32b · budget €20.00 · bought_target",
      },
      {
        id: "pin_sep_credits",
        kind: "variant",
        label: "€5 Credits · Untested",
        sublabel: "CANDIDATE VARIANT",
        priceCents: creditsVar?.price_cents ?? 500,
        pricingModel: "credits",
        nx: priceToNx(creditsVar?.price_cents ?? 500),
        ny: 0.16,
        winRatePct: 58.0,
        ciHalfPct: 7.2,
        sourceNote: "PRIOR ESTIMATE · FIXTURE",
        detail: "Credits pack had not yet been prioritized before competitors lowered friction.",
        agentQuote:
          "Would consider prepaid credits if offered, though the existing subscription fits budget.",
        agentMeta: "verda/llama-70b · budget €25.00",
      },
    ],
    defaultPinId: "pin_sep_sub",
    keenableBanner: "KEENABLE HISTORY (SEP 15): No pay-as-you-go rival launches detected in category.",
  },
  oct: {
    id: "oct",
    shortLabel: "OCT 14 · SHOCK",
    dateLabel: "2026-10-14",
    headlineStat: "40.0% ± 7.1%",
    statusTag: "RIVAL LAUNCH SHIFT",
    peaks: [
      { nx: 0.21, ny: 0.16, sx: 0.16, sy: 0.16, strength: 0.88 },
      { nx: 0.34, ny: 0.38, sx: 0.18, sy: 0.16, strength: 0.84 },
      { nx: 0.14, ny: 0.62, sx: 0.13, sy: 0.15, strength: 0.56 },
      { nx: 0.58, ny: 0.85, sx: 0.18, sy: 0.14, strength: 0.34 },
    ],
    pins: [
      {
        id: "pin_oct_sub",
        kind: "deadzone",
        label: "€15/mo · 40.0% (−30 pts)",
        sublabel: "CURRENT OFFER · COLLAPSED",
        priceCents: subVar?.price_cents ?? 1500,
        pricingModel: "subscription",
        nx: priceToNx(subVar?.price_cents ?? 1500),
        ny: 0.85,
        winRatePct: 40.0,
        ciHalfPct: 7.1,
        sourceNote: "FIXTURE · N=40 · 0% TEST LEAKAGE",
        detail:
          "Share plunged 30 points without any change on our site. Agents found new metered rivals via live search.",
        agentQuote:
          runLoss?.reason ??
          "A monthly plan is too much commitment for one page. PixelForge sells single images.",
        agentMeta: `${runLoss?.agent.model ?? "verda/qwen-32b"} · budget ${formatMoney(runLoss?.agent.budget_cents ?? 2000)} · bought_competitor`,
      },
      {
        id: "pin_oct_pixelforge",
        kind: "competitor",
        label: "PixelForge · €0.08/img",
        sublabel: "KEENABLE · PRICE (OCT 01)",
        priceCents: 800,
        pricingModel: "usage",
        nx: 0.31,
        ny: 0.35,
        winRatePct: 34.0,
        ciHalfPct: 6.8,
        sourceNote: `SOURCE: ${recPixelForge?.source.toUpperCase() ?? "KEENABLE_TIME_MACHINE"}`,
        detail: `${recPixelForge?.title ?? "PixelForge charges 0.08 EUR per image"}. ${recPixelForge?.summary ?? "Pay as you go, no plan needed."}`,
        agentQuote:
          "PixelForge sells single images with zero recurring lock-in — ideal for six landing-page assets.",
        agentMeta: "Captured outside the agent loop by Keenable",
      },
      {
        id: "pin_oct_imagina",
        kind: "competitor",
        label: "Imagina v2 · Viral Launch",
        sublabel: "KEENABLE · MODEL_RELEASE (OCT 14)",
        priceCents: 1100,
        pricingModel: "usage",
        nx: 0.43,
        ny: 0.42,
        winRatePct: 26.0,
        ciHalfPct: 6.2,
        sourceNote: `SOURCE: ${recImagina?.source.toUpperCase() ?? "KEENABLE_TIME_MACHINE"}`,
        detail: `${recImagina?.title ?? "Imagina launches a new image model"}. ${recImagina?.summary ?? "Launch post went viral. Higher quality at the same price."}`,
        agentQuote:
          "Top search results cite Imagina v2 benchmarks at higher quality with metered API billing.",
        agentMeta: "Captured outside the agent loop by Keenable",
      },
    ],
    defaultPinId: "pin_oct_sub",
    keenableBanner:
      "KEENABLE SHOCK (OCT 14): Imagina v2 launch + PixelForge €0.08/img shifted demand away from subscriptions.",
  },
  nov: {
    id: "nov",
    shortLabel: "NOV · EQUILIBRIUM",
    dateLabel: "2026-11-28",
    headlineStat: "76.4% ± 5.8%",
    statusTag: "OPTIMAL PEAK LOCKED",
    peaks: [
      { nx: 0.19, ny: 0.15, sx: 0.16, sy: 0.17, strength: 0.96 },
      { nx: 0.34, ny: 0.37, sx: 0.17, sy: 0.16, strength: 0.78 },
      { nx: 0.12, ny: 0.62, sx: 0.14, sy: 0.15, strength: 0.58 },
      { nx: 0.58, ny: 0.85, sx: 0.18, sy: 0.14, strength: 0.26 },
    ],
    pins: [
      {
        id: "pin_nov_credits",
        kind: "optimal",
        label: "€5 Credits · 76.4% Win",
        sublabel: "OPTIMAL EQUILIBRIUM · CREEM LIVE",
        priceCents: creditsVar?.price_cents ?? 500,
        pricingModel: "credits",
        nx: priceToNx(creditsVar?.price_cents ?? 500),
        ny: 0.15,
        winRatePct: 76.4,
        ciHalfPct: 5.8,
        sourceNote: "FIXTURE · 5/5 · 31 ORDERS",
        detail:
          "Prepaid credits pack (100 images for €5) eliminates subscription commitment and undercuts pay-as-you-go rivals at volume.",
        agentQuote:
          runWin?.reason ?? "Credits fit a one-off job, and the pack covered all six images under budget.",
        agentMeta: `${runWin?.agent.model ?? "verda/qwen-32b"} · budget ${formatMoney(runWin?.agent.budget_cents ?? 2000)} · bought_target`,
      },
      {
        id: "pin_nov_once",
        kind: "variant",
        label: "€3 One-Time · 52.5%",
        sublabel: "VAR_ONCE300 · 50 IMAGES",
        priceCents: onceVar?.price_cents ?? 300,
        pricingModel: "one_time",
        nx: priceToNx(onceVar?.price_cents ?? 300),
        ny: 0.62,
        winRatePct: 52.5,
        ciHalfPct: 7.4,
        sourceNote: "FIXTURE · 4/5 PARAPHRASES · 21 ORDERS",
        detail:
          "Strong low-friction entry for small missions, but 50-image cap loses larger agency and catalog workloads.",
        agentQuote:
          "Low upfront price fits a single landing page, though headroom is tighter than the €5 credits pack.",
        agentMeta: "frontier/sonnet · budget €15.00 · bought_target",
      },
      {
        id: "pin_nov_pixelforge",
        kind: "competitor",
        label: "PixelForge · €0.08/img",
        sublabel: "KEENABLE · RIVAL PAYG",
        priceCents: 800,
        pricingModel: "usage",
        nx: 0.31,
        ny: 0.35,
        winRatePct: 11.0,
        ciHalfPct: 4.5,
        sourceNote: "KEENABLE_TIME_MACHINE · OCT 01",
        detail:
          "At €0.08/image, PixelForge stays competitive only on micro-batches under 30 images once €5 Credits is live.",
        agentQuote: "€0.05/image in the €5 credits pack beats PixelForge €0.08/image cleanly.",
        agentMeta: "Competitor reference coordinate",
      },
      {
        id: "pin_nov_imagina",
        kind: "competitor",
        label: "Imagina v2 · Metered",
        sublabel: "KEENABLE · MODEL_RELEASE",
        priceCents: 1100,
        pricingModel: "usage",
        nx: 0.43,
        ny: 0.42,
        winRatePct: 7.0,
        ciHalfPct: 3.8,
        sourceNote: "KEENABLE_TIME_MACHINE · OCT 14",
        detail: "Retains quality-sensitive frontier agents; credit pack recaptured majority share.",
        agentQuote: "Imagina v2 has strong fidelity, but €5 credits gives better predictable spend.",
        agentMeta: "Competitor reference coordinate",
      },
      {
        id: "pin_nov_sub",
        kind: "deadzone",
        label: "€15/mo · 24.0% (Rejected)",
        sublabel: "DEAD ZONE · SUBSCRIPTION",
        priceCents: subVar?.price_cents ?? 1500,
        pricingModel: "subscription",
        nx: priceToNx(subVar?.price_cents ?? 1500),
        ny: 0.85,
        winRatePct: 24.0,
        ciHalfPct: 6.2,
        sourceNote: "FIXTURE · 5/5 PARAPHRASES · 9 ORDERS",
        detail: "Consistently rejected by autonomous agents for bounded tasks once PAYG exists.",
        agentQuote:
          runLoss?.reason ??
          "A monthly plan is too much commitment for one page. PixelForge sells single images.",
        agentMeta: `${runLoss?.agent.model ?? "verda/llama-70b"} · bought_competitor`,
      },
    ],
    defaultPinId: "pin_nov_credits",
    keenableBanner:
      "KEENABLE CORRELATED: €5 Credits recovered share from 40.0% to 76.4% against PixelForge & Imagina v2.",
  },
};

export function evaluateField(nx: number, ny: number, peaks: DemandPeak[]): number {
  let acc = 0;
  for (const p of peaks) {
    const dx = (nx - p.nx) / p.sx;
    const dy = (ny - p.ny) / p.sy;
    const contrib = p.strength * Math.exp(-(dx * dx + dy * dy));
    acc = 1 - (1 - acc) * (1 - contrib * 0.85);
  }
  return Math.max(0.04, Math.min(0.92, acc));
}

export interface ProbeTrace {
  id: string;
  model: string;
  persona: string;
  outcome: "bought_target" | "bought_competitor" | "built_it_myself";
  vendor: string;
  reason: string;
}

/** Deterministic seeded 10-agent probe generator for any hovered/locked coordinate. */
export function buildSeededProbe(
  priceCents: number,
  pricingModel: PricingModel,
  winRatePct: number,
): ProbeTrace[] {
  const models = [
    "verda/qwen-32b",
    "verda/llama-70b",
    "frontier/sonnet",
    "frontier/gpt",
    "verda/qwen-32b",
    "verda/llama-70b",
    "verda/qwen-32b",
    "frontier/sonnet",
    "frontier/gpt",
    "verda/qwen-32b",
  ];
  const personas = [
    "Solo dev · landing page",
    "Design agency · pitch deck",
    "Indie SaaS · docs visuals",
    "Growth script · ad batch",
    "Research bot · diagrams",
    "E-commerce ops · catalog",
    "CLI builder · icon pack",
    "Studio agent · lookbook",
    "Product eng · launch kit",
    "Docs agent · illustrations",
  ];
  const winsNeeded = Math.round(winRatePct / 10);
  const priceLabel = formatMoney(priceCents);

  return models.map((model, i) => {
    // Deterministic spread across indices 0..9
    const rank = (i * 7 + 3) % 10;
    const won = rank < winsNeeded;
    const built = !won && i === 6;

    if (won) {
      return {
        id: `sbx_${String(i + 1).padStart(2, "0")}`,
        model,
        persona: personas[i] ?? "Buyer agent",
        outcome: "bought_target",
        vendor: "Target (fixture)",
        reason:
          pricingModel === "credits"
            ? `${priceLabel} credits pack clears budget with zero recurring lock-in.`
            : pricingModel === "usage"
              ? `Metered ${priceLabel} tier matches pay-as-you-go rivals cleanly.`
              : pricingModel === "one_time"
                ? `Single ${priceLabel} checkout completes mission with no subscription cleanup.`
                : `${priceLabel}/mo fits high-volume workload within spend cap.`,
      };
    }

    if (built) {
      return {
        id: `sbx_${String(i + 1).padStart(2, "0")}`,
        model,
        persona: personas[i] ?? "Buyer agent",
        outcome: "built_it_myself",
        vendor: "Local SDXL",
        reason: `Skipped ${priceLabel} offer for small 4-image mission; generated locally.`,
      };
    }

    const rival = i % 2 === 0 ? "PixelForge" : "Imagina v2";
    return {
      id: `sbx_${String(i + 1).padStart(2, "0")}`,
      model,
      persona: personas[i] ?? "Buyer agent",
      outcome: "bought_competitor",
      vendor: rival,
      reason:
        pricingModel === "subscription"
          ? `Rejected ${priceLabel}/mo recurring lock-in; chose ${rival} pay-as-you-go.`
          : `${rival} offered lower unit cost than ${priceLabel} for this mission size.`,
    };
  });
}

export function formatMoney(cents: number, currency = "EUR"): string {
  const value = (cents / 100).toFixed(2);
  return currency === "EUR" ? `€${value}` : `${value} ${currency}`;
}
