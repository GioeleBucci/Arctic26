import { Competitor, MarketRecord } from "@arctic/contracts";

export const CONTROLLED_DEMO_COMPETITOR_ID = "cmp_novapulse";

export interface DemoCompetitorState {
  id: string;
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

export const DEFAULT_DEMO_COMPETITOR_STATE: DemoCompetitorState = {
  id: "default",
  competitor_id: CONTROLLED_DEMO_COMPETITOR_ID,
  competitor_name: "NovaPulse AI (Controlled Demo)",
  plan_name: "Developer Credit Pack",
  price_cents: 450,
  currency: "EUR",
  unit: "100 images",
  units_included: 100,
  headline: "Fast raster and hero-image API for developer workflows.",
  version: 1,
  updated_at: "2026-12-02T12:00:00+02:00",
};

const RAW_COMPETITORS: Competitor[] = [
  {
    id: "cmp_falai",
    name: "fal.ai",
    homepage: "https://fal.ai",
    pricing_url: "https://fal.ai/pricing",
    category: "image_generation",
  },
  {
    id: "cmp_replicate",
    name: "Replicate",
    homepage: "https://replicate.com",
    pricing_url: "https://replicate.com/pricing",
    category: "image_generation",
  },
  {
    id: "cmp_recraft",
    name: "Recraft",
    homepage: "https://www.recraft.ai",
    pricing_url: "https://www.recraft.ai/pricing",
    category: "image_generation",
  },
  {
    id: "cmp_ideogram",
    name: "Ideogram",
    homepage: "https://ideogram.ai",
    pricing_url: "https://about.ideogram.ai/api-pricing",
    category: "image_generation",
  },
  {
    id: "cmp_bfl",
    name: "Black Forest Labs",
    homepage: "https://bfl.ai",
    pricing_url: "https://docs.bfl.ml/pricing",
    category: "image_generation",
  },
  {
    id: CONTROLLED_DEMO_COMPETITOR_ID,
    name: "NovaPulse AI (Controlled Demo)",
    homepage: "https://arctic26-market.derewah.workers.dev/demo-competitor",
    pricing_url: "https://arctic26-market.derewah.workers.dev/demo-competitor/pricing",
    category: "image_generation",
  },
];

const RAW_FIXTURE_RECORDS: MarketRecord[] = [
  {
    id: "mkt_oct01falai",
    competitor_id: "cmp_falai",
    observed_at: "2026-10-01T09:00:00+02:00",
    captured_at: "2026-12-03T12:00:00+02:00",
    kind: "price",
    title: "fal.ai lists FLUX.1 [pro] API at 5 cents per image",
    summary: "Metered developer API with no monthly minimum; FLUX.1 [dev] starts at 3 cents per megapixel.",
    data: {
      currency: "USD",
      plans: [
        { name: "FLUX.1 [pro]", price_cents: 5, unit: "image" },
        { name: "FLUX.1 [dev]", price_cents: 3, unit: "megapixel" },
      ],
    },
    source: "fixture",
    source_url: "https://fal.ai/pricing",
  },
  {
    id: "mkt_oct04replicate",
    competitor_id: "cmp_replicate",
    observed_at: "2026-10-04T10:00:00+02:00",
    captured_at: "2026-12-03T12:00:00+02:00",
    kind: "price",
    title: "Replicate bills FLUX.1 [pro] at 6 cents per output image",
    summary:
      "Pay-per-output billing with no upfront commitment, plus per-second GPU billing on custom models.",
    data: {
      currency: "USD",
      plans: [
        { name: "FLUX.1 [pro]", price_cents: 6, unit: "image" },
        { name: "FLUX.1 [schnell]", price_cents: 1, unit: "image" },
      ],
    },
    source: "fixture",
    source_url: "https://replicate.com/pricing",
  },
  {
    id: "mkt_oct09recraft",
    competitor_id: "cmp_recraft",
    observed_at: "2026-10-09T12:00:00+02:00",
    captured_at: "2026-12-03T12:00:00+02:00",
    kind: "plan",
    title: "Recraft gates commercial vector and brand tools behind a 20 USD monthly plan",
    summary: "Buyer agents running small one-off landing page tasks skip recurring 20 USD monthly plans.",
    data: {
      currency: "USD",
      plans: [{ name: "Pro Monthly", price_cents: 2000, unit: "month", billing_period: "month" }],
    },
    source: "fixture",
    source_url: "https://www.recraft.ai/pricing",
  },
  {
    id: "mkt_oct14ideogram",
    competitor_id: "cmp_ideogram",
    observed_at: "2026-10-14T14:00:00+02:00",
    captured_at: "2026-12-03T12:00:00+02:00",
    kind: "price",
    title: "Ideogram 2.0 API charges 8 cents per generated image",
    summary: "Strong text-in-image accuracy, priced higher per call than general FLUX endpoints.",
    data: {
      currency: "USD",
      plans: [
        { name: "Ideogram 2.0 API", price_cents: 8, unit: "image" },
        { name: "Ideogram 2.0 Turbo", price_cents: 5, unit: "image" },
      ],
    },
    source: "fixture",
    source_url: "https://about.ideogram.ai/api-pricing",
  },
  {
    id: "mkt_nov02recraftv3",
    competitor_id: "cmp_recraft",
    observed_at: "2026-11-02T11:00:00+02:00",
    captured_at: "2026-12-03T12:00:00+02:00",
    kind: "model_release",
    title: "Recraft V3 tops public image arena and opens standalone API units at 4 cents",
    summary:
      "New SOTA design model removes the monthly subscription barrier for API callers at 4 cents per image.",
    data: {
      currency: "USD",
      arena_rank: 1,
      plans: [
        { name: "Recraft V3 Raster API", price_cents: 4, unit: "image" },
        { name: "Recraft V3 Vector API", price_cents: 8, unit: "image" },
      ],
    },
    source: "fixture",
    source_url: "https://www.recraft.ai/pricing",
  },
  {
    id: "mkt_nov07bflultra",
    competitor_id: "cmp_bfl",
    observed_at: "2026-11-07T15:00:00+02:00",
    captured_at: "2026-12-03T12:00:00+02:00",
    kind: "launch",
    title: "Black Forest Labs launches FLUX1.1 [pro] at 4 cents and Ultra 4MP at 6 cents",
    summary: "Direct BFL API undercuts 5 cent per-image credit bundles while delivering faster 4MP assets.",
    data: {
      currency: "USD",
      plans: [
        { name: "FLUX1.1 [pro]", price_cents: 4, unit: "image" },
        { name: "FLUX1.1 [pro] Ultra", price_cents: 6, unit: "image" },
      ],
    },
    source: "fixture",
    source_url: "https://docs.bfl.ml/pricing",
  },
  {
    id: "mkt_nov12falaipromo",
    competitor_id: "cmp_falai",
    observed_at: "2026-11-12T09:30:00+02:00",
    captured_at: "2026-12-03T12:00:00+02:00",
    kind: "promotion",
    title: "fal.ai drops fast FLUX API batches to 3 cents per image with instant keys",
    summary:
      "Lower per-image pricing and sub-2s latency pull budget-conscious buyer agents away from 5 EUR packs.",
    data: {
      currency: "USD",
      plans: [{ name: "FLUX Fast API", price_cents: 3, unit: "image" }],
    },
    source: "fixture",
    source_url: "https://fal.ai/pricing",
  },
  {
    id: "mkt_nov19virality",
    competitor_id: "cmp_recraft",
    observed_at: "2026-11-19T16:00:00+02:00",
    captured_at: "2026-12-03T12:00:00+02:00",
    kind: "virality",
    title: "Recraft V3 and FLUX1.1 benchmarks surge across developer search results",
    summary: "Viral benchmark comparisons lift competitor visibility in web search snippets read by agents.",
    data: {
      impact: "share_drop_to_40_pct",
      channels: ["X", "Hacker News", "Hugging Face Arena"],
    },
    source: "fixture",
    source_url: "https://www.recraft.ai",
  },
  {
    id: "mkt_dec01replicate",
    competitor_id: "cmp_replicate",
    observed_at: "2026-12-01T10:00:00+02:00",
    captured_at: "2026-12-03T12:00:00+02:00",
    kind: "price",
    title: "Replicate December FLUX1.1 [pro] API sits at 4 cents per image",
    summary: "Current December market reference before re-testing sub-3-cent credit and metered packs.",
    data: {
      currency: "USD",
      plans: [{ name: "FLUX1.1 [pro]", price_cents: 4, unit: "image" }],
    },
    source: "fixture",
    source_url: "https://replicate.com/pricing",
  },
  {
    id: "mkt_dec02novapulse",
    competitor_id: CONTROLLED_DEMO_COMPETITOR_ID,
    observed_at: "2026-12-02T12:00:00+02:00",
    captured_at: "2026-12-03T12:00:00+02:00",
    kind: "price",
    title: "NovaPulse AI (Controlled Demo) baseline pack at 4.50 EUR for 100 images",
    summary: "Baseline price on our controlled public competitor page before firing the live monitor.",
    data: {
      currency: "EUR",
      controlled_demo: true,
      plans: [
        {
          name: "Developer Credit Pack",
          price_cents: 450,
          unit: "100 images",
          units_included: 100,
        },
      ],
    },
    source: "fixture",
    source_url: "https://arctic26-market.derewah.workers.dev/demo-competitor/pricing",
  },
];

export const SEED_COMPETITORS: Competitor[] = RAW_COMPETITORS.map((c) => Competitor.parse(c));
export const FIXTURE_MARKET_RECORDS: MarketRecord[] = RAW_FIXTURE_RECORDS.map((r) => MarketRecord.parse(r));
