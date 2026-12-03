import { Competitor, MarketRecord, type PricingModel } from "@arctic/contracts";
import type { CompetitorSpec, TimeMilestone } from "./marketField.ts";

export const MARKET_API_BASE = "https://arctic26-market.derewah.workers.dev";

export interface DemoCompetitorState {
  competitor_id: string;
  competitor_name: string;
  plan_name: string;
  price_cents: number;
  currency: string;
  unit: string;
  units_included: number;
  headline: string;
  version: number;
  updated_at: string;
}

export interface MarketSnapshotResponse {
  competitors: Competitor[];
  records: MarketRecord[];
  demo_competitor: DemoCompetitorState | null;
  meta: {
    total_records: number;
    live_keenable_count: number;
    fixture_count: number;
    has_fixture_data: boolean;
    db_fallback: boolean;
  };
}

export const LIVE_START_UTC = Date.UTC(2026, 9, 1); // 2026-10-01
export const LIVE_TOTAL_DAYS = 63; // Oct 1 -> Dec 3

export const LIVE_MILESTONES: TimeMilestone[] = [
  { day: 0, shortDate: "Oct 1", label: "fal / Replicate" },
  { day: 13, shortDate: "Oct 14", label: "Ideogram" },
  { day: 32, shortDate: "Nov 2", label: "Recraft V3" },
  { day: 42, shortDate: "Nov 12", label: "fal 3¢ promo" },
  { day: 63, shortDate: "Dec 3", label: "Today" },
];

/** Pre-loaded static brand icons under dashboard/public/logos/ */
export const COMPETITOR_LOGOS: Record<string, string> = {
  cmp_falai: "/logos/fal.png",
  cmp_replicate: "/logos/replicate.png",
  cmp_recraft: "/logos/recraft.png",
  cmp_ideogram: "/logos/ideogram.png",
  cmp_bfl: "/logos/bfl.png",
  cmp_novapulse: "/logos/novapulse.svg",
};

interface LayoutPreset {
  shortName: string;
  packImages: number;
  billingMode: PricingModel;
  quality: number;
  modeTag: string;
  defaultEnterDay: number;
  fallbackPricePerImg: number;
}

const LIVE_LAYOUT_PRESETS: Record<string, LayoutPreset> = {
  cmp_falai: {
    shortName: "fal.ai",
    packImages: 75,
    billingMode: "usage",
    quality: 0.87,
    modeTag: "API",
    defaultEnterDay: 0,
    fallbackPricePerImg: 0.03,
  },
  cmp_replicate: {
    shortName: "Replicate",
    packImages: 175,
    billingMode: "usage",
    quality: 0.84,
    modeTag: "PAYG",
    defaultEnterDay: 3,
    fallbackPricePerImg: 0.04,
  },
  cmp_recraft: {
    shortName: "Recraft",
    packImages: 270,
    billingMode: "usage",
    quality: 0.91,
    modeTag: "V3 API",
    defaultEnterDay: 8,
    fallbackPricePerImg: 0.04,
  },
  cmp_bfl: {
    shortName: "Black Forest Labs",
    packImages: 365,
    billingMode: "usage",
    quality: 0.93,
    modeTag: "FLUX1.1",
    defaultEnterDay: 37,
    fallbackPricePerImg: 0.04,
  },
  cmp_ideogram: {
    shortName: "Ideogram",
    packImages: 235,
    billingMode: "usage",
    quality: 0.89,
    modeTag: "2.0 API",
    defaultEnterDay: 13,
    fallbackPricePerImg: 0.08,
  },
  cmp_novapulse: {
    shortName: "NovaPulse AI",
    packImages: 115,
    billingMode: "credits",
    quality: 0.86,
    modeTag: "pack",
    defaultEnterDay: 0,
    fallbackPricePerImg: 0.045,
  },
};

function isoToLiveDay(iso: string): number {
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return LIVE_TOTAL_DAYS;
  return Math.max(0, Math.min(LIVE_TOTAL_DAYS, Math.round((ms - LIVE_START_UTC) / 86_400_000)));
}

interface ParsedPlanPrice {
  pricePerImg: number;
  packImages: number | null;
  billingMode: PricingModel | null;
}

/**
 * Extracts normalized per-image EUR price from MarketRecord.data.plans[]
 * across all three real shapes: per-image, credit packs (units_included), and monthly plans.
 */
function extractPlanPrice(record: MarketRecord): ParsedPlanPrice | null {
  const plans = record.data.plans;
  if (!Array.isArray(plans) || plans.length === 0) return null;

  const first = plans[0] as Record<string, unknown> | undefined;
  if (!first || typeof first.price_cents !== "number") return null;

  const priceCents = first.price_cents;
  const unit = typeof first.unit === "string" ? first.unit.toLowerCase() : "";
  const unitsIncluded =
    typeof first.units_included === "number" && first.units_included > 0 ? first.units_included : null;
  const billingPeriod = typeof first.billing_period === "string" ? first.billing_period : null;

  // Shape 1: Monthly plan (e.g. Recraft Oct 9 Pro Monthly 2000 cents/month)
  if (billingPeriod === "month" || unit === "month") {
    const impliedQuota = unitsIncluded ?? 350;
    return {
      pricePerImg: Math.max(0.015, Math.min(0.095, priceCents / 100 / impliedQuota)),
      packImages: impliedQuota,
      billingMode: "subscription",
    };
  }

  // Shape 2: Credit pack (e.g. NovaPulse 450 cents / 100 images -> €0.045/img)
  if (unitsIncluded !== null) {
    return {
      pricePerImg: Math.max(0.01, Math.min(0.1, priceCents / 100 / unitsIncluded)),
      packImages: unitsIncluded,
      billingMode: "credits",
    };
  }

  // Shape 3: Direct per-image / per-megapixel unit price (e.g. 4 cents -> €0.040/img)
  return {
    pricePerImg: Math.max(0.01, Math.min(0.1, priceCents / 100)),
    packImages: null,
    billingMode: "usage",
  };
}

/** Instant local mirror of production market_competitors + market_records so frame 0 has zero lag. */
export const DEFAULT_LIVE_COMPETITORS: CompetitorSpec[] = [
  {
    id: "cmp_falai",
    name: "fal.ai",
    logoSrc: "/logos/fal.png",
    pricePerImg: 0.03,
    packImages: 75,
    billingMode: "usage",
    quality: 0.87,
    modeTag: "API",
    enterDay: 0,
    summary: "Metered FLUX API; dropped to 3¢/img on Nov 12.",
    history: [
      { day: 0, pricePerImg: 0.05, packImages: 95 },
      { day: 42, pricePerImg: 0.03, packImages: 75 },
      { day: 63, pricePerImg: 0.03, packImages: 75 },
    ],
  },
  {
    id: "cmp_replicate",
    name: "Replicate",
    logoSrc: "/logos/replicate.png",
    pricePerImg: 0.04,
    packImages: 175,
    billingMode: "usage",
    quality: 0.84,
    modeTag: "PAYG",
    enterDay: 3,
    summary: "Pay-per-output FLUX API; dropped from 6¢ to 4¢/img.",
    history: [
      { day: 3, pricePerImg: 0.06, packImages: 195 },
      { day: 61, pricePerImg: 0.04, packImages: 175 },
      { day: 63, pricePerImg: 0.04, packImages: 175 },
    ],
  },
  {
    id: "cmp_recraft",
    name: "Recraft",
    logoSrc: "/logos/recraft.png",
    pricePerImg: 0.04,
    packImages: 270,
    billingMode: "usage",
    quality: 0.91,
    modeTag: "V3 API",
    enterDay: 8,
    summary: "Shifted from $20/mo plan into 4¢/img Recraft V3 API on Nov 2.",
    history: [
      { day: 8, pricePerImg: 0.057, packImages: 360 },
      { day: 32, pricePerImg: 0.04, packImages: 270 },
      { day: 63, pricePerImg: 0.04, packImages: 270 },
    ],
  },
  {
    id: "cmp_bfl",
    name: "Black Forest Labs",
    logoSrc: "/logos/bfl.png",
    pricePerImg: 0.04,
    packImages: 365,
    billingMode: "usage",
    quality: 0.93,
    modeTag: "FLUX1.1",
    enterDay: 37,
    summary: "FLUX1.1 [pro] launched at 4¢/img on Nov 7.",
    history: [
      { day: 37, pricePerImg: 0.048, packImages: 380 },
      { day: 63, pricePerImg: 0.04, packImages: 365 },
    ],
  },
  {
    id: "cmp_ideogram",
    name: "Ideogram",
    logoSrc: "/logos/ideogram.png",
    pricePerImg: 0.08,
    packImages: 235,
    billingMode: "usage",
    quality: 0.89,
    modeTag: "2.0 API",
    enterDay: 13,
    summary: "Ideogram 2.0 API at 8¢/img.",
    history: [
      { day: 13, pricePerImg: 0.08, packImages: 235 },
      { day: 63, pricePerImg: 0.08, packImages: 235 },
    ],
  },
  {
    id: "cmp_novapulse",
    name: "NovaPulse AI",
    logoSrc: "/logos/novapulse.svg",
    pricePerImg: 0.045,
    packImages: 115,
    billingMode: "credits",
    quality: 0.86,
    modeTag: "pack",
    enterDay: 0,
    summary: "Developer credit pack at €4.50 / 100 images.",
    history: [
      { day: 0, pricePerImg: 0.045, packImages: 115 },
      { day: 63, pricePerImg: 0.045, packImages: 115 },
    ],
  },
];

/** Converts a live `/api/snapshot` response into map-ready CompetitorSpec[] with history trails. */
export function buildCompetitorsFromSnapshot(snapshot: MarketSnapshotResponse): CompetitorSpec[] {
  const byComp = new Map<string, MarketRecord[]>();
  for (const rec of snapshot.records) {
    const list = byComp.get(rec.competitor_id) ?? [];
    list.push(rec);
    byComp.set(rec.competitor_id, list);
  }

  const specs: CompetitorSpec[] = [];

  for (const comp of snapshot.competitors) {
    const preset = LIVE_LAYOUT_PRESETS[comp.id] ?? {
      shortName: comp.name.replace(/\s*\(Controlled Demo\)\s*/i, ""),
      packImages: 160,
      billingMode: "usage" as PricingModel,
      quality: 0.84,
      modeTag: "API",
      defaultEnterDay: 0,
      fallbackPricePerImg: 0.05,
    };

    const records = (byComp.get(comp.id) ?? []).sort(
      (a, b) => Date.parse(a.observed_at) - Date.parse(b.observed_at),
    );

    const history: Array<{ day: number; pricePerImg: number; packImages: number }> = [];
    let qualityBoost = 0;
    let latestMode: PricingModel = preset.billingMode;
    let latestSummary = "";

    for (const rec of records) {
      latestSummary = rec.summary;
      if (rec.kind === "virality") {
        qualityBoost += 0.05;
        continue;
      }
      const parsed = extractPlanPrice(rec);
      if (!parsed) continue;
      if (parsed.billingMode) latestMode = parsed.billingMode;
      history.push({
        day: isoToLiveDay(rec.observed_at),
        pricePerImg: parsed.pricePerImg,
        packImages: parsed.packImages ?? preset.packImages,
      });
    }

    // Apply live demo_competitor state override for NovaPulse AI so live triggers move it immediately
    if (comp.id === "cmp_novapulse" && snapshot.demo_competitor) {
      const dc = snapshot.demo_competitor;
      const liveUnit = dc.price_cents / 100 / Math.max(1, dc.units_included);
      const baselineUnit = 0.045;
      history.length = 0;
      history.push({ day: 0, pricePerImg: baselineUnit, packImages: preset.packImages });
      if (Math.abs(liveUnit - baselineUnit) > 0.001) {
        history.push({ day: 56, pricePerImg: baselineUnit, packImages: preset.packImages });
        history.push({
          day: LIVE_TOTAL_DAYS,
          pricePerImg: liveUnit,
          packImages: dc.units_included || preset.packImages,
        });
      } else {
        history.push({
          day: LIVE_TOTAL_DAYS,
          pricePerImg: liveUnit,
          packImages: dc.units_included || preset.packImages,
        });
      }
      latestSummary = dc.headline;
    }

    if (history.length === 0) {
      history.push({
        day: preset.defaultEnterDay,
        pricePerImg: preset.fallbackPricePerImg,
        packImages: preset.packImages,
      });
    }

    const lastKf = history[history.length - 1];
    if (lastKf && lastKf.day < LIVE_TOTAL_DAYS) {
      history.push({
        day: LIVE_TOTAL_DAYS,
        pricePerImg: lastKf.pricePerImg,
        packImages: lastKf.packImages,
      });
    }

    const firstKf = history[0];
    specs.push({
      id: comp.id,
      name: preset.shortName,
      logoSrc: COMPETITOR_LOGOS[comp.id],
      pricePerImg: lastKf?.pricePerImg ?? preset.fallbackPricePerImg,
      packImages: lastKf?.packImages ?? preset.packImages,
      billingMode: latestMode,
      quality: Math.min(0.98, preset.quality + qualityBoost),
      modeTag: preset.modeTag,
      enterDay: firstKf ? firstKf.day : preset.defaultEnterDay,
      summary: latestSummary || `${preset.shortName} image generation API.`,
      history,
    });
  }

  return specs;
}

/** Fetches and zod-validates the live market snapshot from `arctic26-market`. */
export async function fetchMarketSnapshot(): Promise<MarketSnapshotResponse> {
  const res = await fetch(`${MARKET_API_BASE}/api/snapshot`, {
    headers: { Accept: "application/json" },
  });
  if (!res.ok) {
    throw new Error(`market snapshot HTTP ${res.status}`);
  }
  const json = (await res.json()) as Record<string, unknown>;
  const competitors = Competitor.array().parse(json.competitors ?? []);
  const records = MarketRecord.array().parse(json.records ?? []);
  return {
    competitors,
    records,
    demo_competitor: (json.demo_competitor as DemoCompetitorState | null) ?? null,
    meta: (json.meta as MarketSnapshotResponse["meta"]) ?? {
      total_records: records.length,
      live_keenable_count: 0,
      fixture_count: records.length,
      has_fixture_data: true,
      db_fallback: false,
    },
  };
}

/** Triggers the live controlled competitor price change + Keenable monitor webhook. */
export async function triggerControlledPriceCut(reset = false): Promise<void> {
  await fetch(`${MARKET_API_BASE}/api/monitors/trigger`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(reset ? { reset: true } : {}),
  });
}
