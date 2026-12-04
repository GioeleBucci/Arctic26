import type { AgentRun } from "@arctic/contracts";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  computeNiceTicks,
  DynamicDitherMap,
  type Viewport,
  zoomAroundNormPoint,
} from "../components/DynamicDitherMap.tsx";
import { SwarmVisualizations } from "../components/SwarmVisualizations.tsx";
import { buildLiveTelemetry, computeNextOptimizationStep } from "../data/liveOptimizer.ts";
import {
  BILLING_MODES,
  breakEvenPricePerImg,
  clampAboveCostFloor,
  computeMarketCut,
  computeOptimizationTrajectory,
  formatOfferHeadline,
  getQuoteForOffer,
  LIVE_SCALE,
  MOCK_COMPETITORS,
  MOCK_SCALE,
  type OfferPosition,
  truncateQuote,
  unitCostThroughPoint,
} from "../data/marketField.ts";
import {
  buildCompetitorsFromSnapshot,
  isRealMarketCompetitor,
  type MarketSnapshotResponse,
} from "../data/marketSnapshot.ts";

describe("DynamicDitherMap zoom, ticks, and competitor foreground hover", () => {
  const baseView: Viewport = {
    centerPrice: LIVE_SCALE.defaultCenterPrice,
    centerPack: 235,
    spanPrice: LIVE_SCALE.defaultSpanPrice,
    spanPack: 465,
  };

  it("zooms in and out smoothly while preserving the cursor world coordinate", () => {
    const nx = 0.28;
    const ny = 0.64;
    const worldPriceBefore = baseView.centerPrice - baseView.spanPrice / 2 + nx * baseView.spanPrice;
    const worldPackBefore = baseView.centerPack + baseView.spanPack / 2 - ny * baseView.spanPack;

    const zoomedIn = zoomAroundNormPoint(baseView, 0.5, nx, ny, LIVE_SCALE);
    expect(zoomedIn.spanPrice).toBeCloseTo(baseView.spanPrice * 0.5, 6);
    expect(zoomedIn.spanPack).toBeCloseTo(baseView.spanPack * 0.5, 6);

    const worldPriceAfter = zoomedIn.centerPrice - zoomedIn.spanPrice / 2 + nx * zoomedIn.spanPrice;
    const worldPackAfter = zoomedIn.centerPack + zoomedIn.spanPack / 2 - ny * zoomedIn.spanPack;
    expect(worldPriceAfter).toBeCloseTo(worldPriceBefore, 6);
    expect(worldPackAfter).toBeCloseTo(worldPackBefore, 6);

    const zoomedOut = zoomAroundNormPoint(baseView, 2.0, 0.5, 0.5, LIVE_SCALE);
    expect(zoomedOut.spanPrice).toBeGreaterThan(baseView.spanPrice * 1.8);
    expect(zoomedOut.spanPack).toBeGreaterThan(baseView.spanPack * 1.8);
  });

  it("refines axis ticks dynamically when zoomed tightly into overlapping competitors", () => {
    const tightPrice = computeNiceTicks(0.02, 0.036, 5, 0.002, 0.002);
    expect(tightPrice.ticks.length).toBeGreaterThanOrEqual(3);
    expect(tightPrice.step).toBeLessThan(0.01);

    const tightPack = computeNiceTicks(140, 230, 5, 10, 5);
    expect(tightPack.ticks.length).toBeGreaterThanOrEqual(3);
    expect(tightPack.ticks.every((t) => t >= 140 && t <= 230)).toBe(true);
  });

  it("marks the hovered overlapping competitor with is-hovered foreground state", () => {
    const offer: OfferPosition = { pricePerImg: 0.06, packImages: 150, billingMode: "credits" };
    const html = renderToStaticMarkup(
      <DynamicDitherMap
        day={90}
        offer={offer}
        competitors={MOCK_COMPETITORS}
        scale={MOCK_SCALE}
        showHistoryTrails={false}
        triedHistory={[]}
        stepVector={null}
        isOptimizing={true}
        hoveredCompetitorId="cmp_pixelforge"
      />,
    );

    expect(html).toContain("comp-marker");
    expect(html).toContain("is-hovered");
  });
});

describe("Billing mode transitions during optimization", () => {
  it("preserves each selected billing mode and optimizes within realistic pack bounds", () => {
    for (const mode of BILLING_MODES) {
      const start: OfferPosition = {
        pricePerImg: 0.068,
        packImages: mode.defaultPackImages,
        billingMode: mode.id,
      };
      const traj = computeOptimizationTrajectory(start, 90, MOCK_COMPETITORS, MOCK_SCALE, 0);
      expect(traj.optimum.billingMode).toBe(mode.id);
      if (mode.id === "subscription") {
        expect(traj.optimum.packImages).toBeGreaterThanOrEqual(180);
      }

      const step1 = computeNextOptimizationStep(start, 1, 90, MOCK_COMPETITORS, MOCK_SCALE, 0);
      expect(step1.nextOffer.billingMode).toBe(mode.id);
      expect(step1.nextOffer.pricePerImg).toBeGreaterThan(MOCK_SCALE.minPrice);
      expect(step1.nextOffer.pricePerImg).toBeLessThan(MOCK_SCALE.maxPrice);
    }
  });

  it("formats usage offers without duplicating the per-image price", () => {
    expect(formatOfferHeadline({ pricePerImg: 0.024, packImages: 100, billingMode: "usage" })).toBe(
      "pay-as-you-go",
    );
  });

  it("truncates long agent explanations with [...] so the left rail never overflows", () => {
    const longReason =
      "Task: 12 clean product illustrations for a specialty coffee site. LumenFrame was the only provider I could actually transact with today, and it fits the budget with huge headroom.";
    const cut = truncateQuote(longReason, 120);
    expect(cut.endsWith(" [...]")).toBe(true);
    expect(cut.length).toBeLessThanOrEqual(126);
    expect(truncateQuote("Short quote.", 120)).toBe("Short quote.");
  });

  it("hides HTTP 429 and error runs from both the left sidebar quote and buyer feed", () => {
    const err429Run: AgentRun = {
      id: "run_err429a",
      experiment_id: "exp_test01",
      variant_id: "var_credits390",
      agent: {
        persona_id: "indie_dev",
        persona_label: "Solo developer",
        prompt_variant: 0,
        model: "deepseek-4-1-flash-1017",
        budget_cents: 2000,
      },
      mission: "Buy an image API",
      sandbox_id: "sb_123",
      started_at: "2026-12-03T12:00:00Z",
      ended_at: "2026-12-03T12:00:10Z",
      outcome: "error",
      chosen_vendor: null,
      reason: "LLM completion failed with HTTP 429 for 'deepseek-4-1-flash-1017': rate_limit_exceeded",
      vendors_seen: [],
      mentions_test: false,
      tokens_in: 0,
      tokens_out: 0,
      cost_cents: 0,
      trace_url: null,
    };
    const okRun: AgentRun = {
      ...err429Run,
      id: "run_ok0001",
      outcome: "bought_target",
      chosen_vendor: "LumenFrame",
      reason: "LumenFrame credit pack fits the one-off landing page budget with no monthly lock-in.",
      tokens_in: 12000,
      tokens_out: 900,
    };
    const offer: OfferPosition = { pricePerImg: 0.03, packImages: 150, billingMode: "credits" };

    const quote = getQuoteForOffer(offer, 60, "fal.ai", [err429Run, okRun]);
    expect(quote.quote).not.toContain("429");
    expect(quote.quote).toContain("LumenFrame credit pack");

    const quoteOnlyError = getQuoteForOffer(offer, 60, "fal.ai", [err429Run]);
    expect(quoteOnlyError.quote).not.toContain("429");

    const telemetry = buildLiveTelemetry(
      4,
      2,
      25,
      offer,
      90,
      MOCK_COMPETITORS,
      MOCK_SCALE,
      0,
      [err429Run, okRun],
      false,
    );
    expect(telemetry.recentTickets.some((t) => t.reason.includes("429"))).toBe(false);
    expect(telemetry.recentTickets.some((t) => t.id === "err429a")).toBe(false);
    expect(telemetry.recentTickets.some((t) => t.id === "ok0001")).toBe(true);
  });

  it("shows zero mock, fixture, or controlled-demo entries when Market DB realOnly mode is active", () => {
    expect(isRealMarketCompetitor({ id: "cmp_falai", name: "fal.ai" })).toBe(true);
    expect(isRealMarketCompetitor({ id: "cmp_novapulse", name: "NovaPulse AI (Controlled Demo)" })).toBe(
      false,
    );

    const snapshot: MarketSnapshotResponse = {
      competitors: [
        {
          id: "cmp_falai",
          name: "fal.ai",
          homepage: "https://fal.ai",
          pricing_url: "https://fal.ai/pricing",
          category: "image_gen_api",
        },
        {
          id: "cmp_novapulse",
          name: "NovaPulse AI (Controlled Demo)",
          homepage: "https://arctic26-market.derewah.workers.dev/demo-competitor",
          pricing_url: "https://arctic26-market.derewah.workers.dev/demo-competitor/pricing",
          category: "image_gen_api",
        },
        {
          id: "cmp_replicate",
          name: "Replicate",
          homepage: "https://replicate.com",
          pricing_url: "https://replicate.com/pricing",
          category: "image_gen_api",
        },
      ],
      records: [
        {
          id: "mkt_real1",
          competitor_id: "cmp_falai",
          observed_at: "2026-11-12T00:00:00Z",
          captured_at: "2026-12-03T00:00:00Z",
          kind: "price",
          title: "fal.ai API price",
          source: "keenable_fetch",
          source_url: "https://fal.ai/pricing",
          summary: "fal.ai live pricing",
          data: {
            plans: [{ name: "API", pricing_model: "usage", price_cents: 3, currency: "EUR", unit: "image" }],
          },
        },
        {
          id: "mkt_fix1",
          competitor_id: "cmp_replicate",
          observed_at: "2026-10-05T00:00:00Z",
          captured_at: "2026-12-03T00:00:00Z",
          kind: "price",
          title: "Replicate fixture",
          source: "fixture",
          source_url: "https://replicate.com/pricing",
          summary: "fixture record only",
          data: {
            plans: [{ name: "API", pricing_model: "usage", price_cents: 4, currency: "EUR", unit: "image" }],
          },
        },
        {
          id: "mkt_demo1",
          competitor_id: "cmp_novapulse",
          observed_at: "2026-12-03T00:00:00Z",
          captured_at: "2026-12-03T00:00:00Z",
          kind: "price",
          title: "NovaPulse demo cut",
          source: "keenable_monitor",
          source_url: "https://arctic26-market.derewah.workers.dev/demo-competitor/pricing",
          summary: "Controlled demo price cut",
          data: {
            plans: [
              {
                name: "Pack",
                pricing_model: "credits",
                price_cents: 220,
                currency: "EUR",
                unit: "100 images",
                units_included: 100,
              },
            ],
          },
        },
      ],
      demo_competitor: {
        competitor_id: "cmp_novapulse",
        competitor_name: "NovaPulse AI (Controlled Demo)",
        plan_name: "Turbo",
        price_cents: 220,
        currency: "EUR",
        unit: "100 images",
        units_included: 100,
        headline: "Demo price cut",
        version: 2,
        updated_at: "2026-12-03T14:00:00Z",
      },
      meta: {
        total_records: 3,
        live_keenable_count: 2,
        fixture_count: 1,
        has_fixture_data: true,
        db_fallback: false,
      },
    };

    const realComps = buildCompetitorsFromSnapshot(snapshot, { realOnly: true });
    expect(realComps.map((c) => c.id)).toEqual(["cmp_falai"]);

    const offer: OfferPosition = { pricePerImg: 0.03, packImages: 150, billingMode: "credits" };
    const realQuoteEmpty = getQuoteForOffer(offer, 60, "fal.ai", [], true);
    expect(realQuoteEmpty.byline).not.toContain("Agent #");
    expect(realQuoteEmpty.byline).toContain("Market DB");

    const realTelemetryEmpty = buildLiveTelemetry(
      4,
      2,
      25,
      offer,
      63,
      realComps,
      LIVE_SCALE,
      0,
      [],
      false,
      true,
      0,
    );
    expect(realTelemetryEmpty.recentTickets).toEqual([]);
    expect(realTelemetryEmpty.activeAgents).toBe(0);
    expect(realTelemetryEmpty.totalTokensUsed).toBe(0);

    const html = renderToStaticMarkup(
      <SwarmVisualizations
        telemetry={realTelemetryEmpty}
        triedHistory={[]}
        agentTarget={25}
        youPct={50}
        verifiedOrdersCount={0}
        isRunning={false}
        isConverged={false}
        swarmOnline={true}
        realOnly={true}
        boatNote={null}
        onLaunchBoatBatch={() => {}}
      />,
    );
    expect(html).toContain("REAL BOAT / VERDA RUNS ONLY");
    expect(html).toContain("No real buyer agent runs completed yet");
    expect(html).not.toContain("qwen-32b");
    expect(html).not.toContain("ag_");
  });
});

describe("Break-even cost floor", () => {
  it("bends the curve right for small packs because of the fixed Creem fee", () => {
    expect(breakEvenPricePerImg(0.02, 20)).toBeCloseTo((0.02 * 20 + 0.4) / (20 * 0.961), 9);
    expect(breakEvenPricePerImg(0.02, 20)).toBeGreaterThan(breakEvenPricePerImg(0.02, 400));
    expect(unitCostThroughPoint(breakEvenPricePerImg(0.031, 150), 150)).toBeCloseTo(0.031, 9);
  });

  it("keeps every optimizer step and the optimum on the profitable side of the floor", () => {
    const unitCost = 0.03;
    let offer: OfferPosition = { pricePerImg: 0.02, packImages: 120, billingMode: "credits" };
    offer = clampAboveCostFloor(offer, unitCost);
    expect(offer.pricePerImg).toBeGreaterThan(breakEvenPricePerImg(unitCost, offer.packImages));

    const traj = computeOptimizationTrajectory(offer, 90, MOCK_COMPETITORS, MOCK_SCALE, 0, unitCost);
    expect(traj.optimum.pricePerImg).toBeGreaterThan(breakEvenPricePerImg(unitCost, traj.optimum.packImages));

    for (let iteration = 1; iteration <= 8; iteration++) {
      offer = computeNextOptimizationStep(
        offer,
        iteration,
        90,
        MOCK_COMPETITORS,
        MOCK_SCALE,
        0,
        unitCost,
      ).nextOffer;
      expect(offer.pricePerImg).toBeGreaterThan(breakEvenPricePerImg(unitCost, offer.packImages));
      const cut = computeMarketCut(offer, 90, MOCK_COMPETITORS, MOCK_SCALE, 0, unitCost);
      expect(cut.marginPct).toBeGreaterThanOrEqual(0);
    }
  });
});

describe("SwarmVisualizations Keenable post-run justification", () => {
  it("renders causal rival insights, newly discovered swarm badges, and live Keenable pricing", () => {
    const telemetry = buildLiveTelemetry(
      1,
      1,
      25,
      { pricePerImg: 0.026, packImages: 150, billingMode: "credits" },
      63,
      MOCK_COMPETITORS,
      LIVE_SCALE,
      0,
      [],
      true,
      true,
      1,
    );
    const html = renderToStaticMarkup(
      <SwarmVisualizations
        telemetry={telemetry}
        triedHistory={[]}
        agentTarget={25}
        youPct={60}
        verifiedOrdersCount={1}
        isRunning={false}
        isConverged={true}
        swarmOnline={true}
        realOnly={true}
        boatNote={null}
        onLaunchBoatBatch={() => {}}
        completedRunsCount={3}
        keenableEnrich={{
          ok: true,
          experiment_ids: ["exp_live01"],
          summary: {
            total_runs: 3,
            bought_target: 1,
            bought_competitor: 2,
            built_it_myself: 0,
            gave_up: 0,
            target_share_pct: 33,
            unique_competitors_seen: 1,
            new_competitors_discovered: 1,
            new_records_written: 2,
          },
          insights: [
            {
              vendor_name: "Together AI",
              competitor: null,
              discovered_now: true,
              chosen_count: 2,
              seen_count: 2,
              share_of_runs_pct: 67,
              latest_pricing: {
                currency: "USD",
                plan_name: "FLUX.1 API",
                price_cents: 2,
                unit: "image",
                source: "keenable_fetch",
                observed_at: "2026-12-04T09:00:00Z",
                source_url: "https://www.together.ai/pricing",
              },
              recent_events: [],
              agent_reasons: ["Together AI charges $0.02/image with no monthly subscription."],
              explanation:
                "2 of 3 buyer agents (67%) chose Together AI. Keenable (keenable_fetch) records FLUX.1 API at 0.02 USD/image.",
            },
          ],
          errors: [],
        }}
      />,
    );

    expect(html).toContain("KEENABLE MARKET JUSTIFICATION");
    expect(html).toContain("Together AI");
    expect(html).toContain("NEW VIA SWARM");
    expect(html).toContain("keenable_fetch");
    expect(html).toContain("0.02 USD/image");
  });
});
