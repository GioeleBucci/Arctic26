import type { AgentRun } from "@arctic/contracts";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  computeLossZoneGeometry,
  computeNiceTicks,
  DynamicDitherMap,
  type Viewport,
  zoomAroundNormPoint,
} from "../components/DynamicDitherMap.tsx";
import { SwarmCompletionPopup } from "../components/SwarmCompletionPopup.tsx";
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
import { buildOptimizationSummary, TARGET_MEMBER_COLOR } from "../data/optimizationSummary.ts";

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
        agentTarget={25}
        verifiedOrdersCount={0}
        isConverged={false}
      />,
    );
    expect(html).toContain("PROGRESS");
    expect(html).not.toContain("PRICE WALK");
    expect(html).not.toContain("BUYER FEED");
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

  it("extends the red loss zone all the way to the bottom edge when zoomed in and panned past pack 0", () => {
    const w = 1000;
    const h = 600;
    const pannedDown: Viewport = {
      centerPrice: 0.04,
      centerPack: 60,
      spanPrice: 0.075,
      spanPack: 260,
    };
    const geom = computeLossZoneGeometry(0.01, pannedDown, w, h);
    expect(geom).not.toBeNull();
    if (!geom) return;

    // Curve exits cleanly at the right bleed edge and stays strictly monotone in x and y.
    const first = geom.curvePoints[0];
    const last = geom.curvePoints[geom.curvePoints.length - 1];
    expect(first).toBeDefined();
    expect(last).toBeDefined();
    expect(last?.[0]).toBeCloseTo(w + 8, 2);
    expect(last?.[1]).toBeLessThan(h);
    for (let i = 1; i < geom.curvePoints.length; i++) {
      const prev = geom.curvePoints[i - 1];
      const cur = geom.curvePoints[i];
      if (!prev || !cur) continue;
      expect(cur[0]).toBeGreaterThanOrEqual(prev[0] - 1e-6);
      expect(cur[1]).toBeGreaterThanOrEqual(prev[1] - 1e-6);
    }

    // Polygon must route down to the bottom-right and bottom-left corners, never cutting off mid-map.
    expect(geom.zonePoints).toContainEqual([w + 8, h + 8]);
    expect(geom.zonePoints).toContainEqual([-8, h + 8]);
    expect(geom.zonePoints).toContainEqual([-8, -8]);
  });

  it("covers the full viewport when panned entirely inside the loss region and stays smooth while panning", () => {
    const w = 1000;
    const h = 600;

    // Completely below pack 0
    const belowZero = computeLossZoneGeometry(
      0.01,
      { centerPrice: 0.04, centerPack: -80, spanPrice: 0.06, spanPack: 100 },
      w,
      h,
    );
    expect(belowZero).toEqual({
      zonePoints: [
        [-8, -8],
        [w + 8, -8],
        [w + 8, h + 8],
        [-8, h + 8],
      ],
      curvePoints: [],
    });

    // Completely in the profitable top-right region
    const allProfit = computeLossZoneGeometry(
      0.01,
      { centerPrice: 0.08, centerPack: 300, spanPrice: 0.04, spanPack: 200 },
      w,
      h,
    );
    expect(allProfit).toBeNull();

    // Panning continuously across pack = 2 produces continuous curve exit y with no sudden jumps.
    let prevExitY: number | null = null;
    for (let step = 0; step <= 20; step++) {
      const v: Viewport = {
        centerPrice: 0.04,
        centerPack: 120 - step * 3,
        spanPrice: 0.075,
        spanPack: 220,
      };
      const g = computeLossZoneGeometry(0.01, v, w, h);
      expect(g).not.toBeNull();
      if (!g) continue;
      const exitY = g.curvePoints[g.curvePoints.length - 1]?.[1] ?? 0;
      if (prevExitY !== null) {
        expect(Math.abs(exitY - prevExitY)).toBeLessThan(15);
      }
      prevExitY = exitY;
    }
  });
});

describe("SwarmCompletionPopup on price map & condensed AI overview", () => {
  it("removes the bottom AI card from SwarmVisualizations and renders the condensed map popup with line chart, pie chart, profit delta, and Creem sync", () => {
    const telemetry = buildLiveTelemetry(
      1,
      1,
      10,
      { pricePerImg: 0.021, packImages: 150, billingMode: "credits" },
      63,
      MOCK_COMPETITORS,
      LIVE_SCALE,
      0,
      [],
      true,
      true,
      2,
    );

    const vizHtml = renderToStaticMarkup(
      <SwarmVisualizations
        telemetry={telemetry}
        agentTarget={10}
        verifiedOrdersCount={2}
        isConverged={true}
      />,
    );
    expect(vizHtml).not.toContain("AUTONOMOUS PRICING AGENT");
    expect(vizHtml).not.toContain("KEENABLE MARKET JUSTIFICATION");

    const activeVariant = {
      id: "var_credits390",
      experiment_id: "exp_live01",
      label: "Credit Pack, 150 images for 3.90 EUR",
      pricing_model: "credits" as const,
      price_cents: 390,
      currency: "EUR",
      unit: "150 images",
      units_included: 150,
      billing_period: null,
      creem_product_id: "prod_1yvWOoXyZHTyzsAomTuRoj",
    };
    const activePrice = {
      site: "LumenFrame",
      site_url: "https://generative.derewah.workers.dev",
      active_experiment_id: "exp_live01",
      active_variant: activeVariant,
      creem_mode: "test" as const,
      creem_configured: true,
      creem_active_product: {
        id: "prod_1yvWOoXyZHTyzsAomTuRoj",
        name: "LumenFrame - 150 images Credit Pack",
        price_cents: 390,
        currency: "EUR",
        billing_type: "onetime",
        billing_period: null,
        status: "active",
        description: null,
      },
      creem_products: [],
      creem_error: null,
      updated_at: "2026-12-03T12:45:00Z",
      updated_by: "seed",
      decision_rationale: "Initial seed.",
      available_variants: [],
      history: [],
    };

    const completedRuns: AgentRun[] = [
      {
        id: "run_001",
        experiment_id: "exp_live01",
        variant_id: "var_credits390",
        agent: {
          persona_id: "solo",
          persona_label: "Solo dev",
          prompt_variant: 0,
          model: "deepseek-4-1-flash-1017",
          budget_cents: 1500,
        },
        mission: "Generate 30 product photos",
        sandbox_id: "sb_1",
        started_at: "2026-12-04T11:20:00Z",
        ended_at: "2026-12-04T11:20:30Z",
        outcome: "bought_competitor",
        chosen_vendor: "PixelForge",
        reason: "Cheaper pay-as-you-go rate.",
        vendors_seen: ["LumenFrame", "PixelForge"],
        mentions_test: false,
        tokens_in: 4000,
        tokens_out: 400,
        cost_cents: 1,
        trace_url: null,
      },
      {
        id: "run_002",
        experiment_id: "exp_live01",
        variant_id: "var_cred320abc",
        agent: {
          persona_id: "saas",
          persona_label: "Indie SaaS",
          prompt_variant: 1,
          model: "deepseek-4-1-flash-1017",
          budget_cents: 2000,
        },
        mission: "Generate hero banners",
        sandbox_id: "sb_2",
        started_at: "2026-12-04T11:20:10Z",
        ended_at: "2026-12-04T11:21:00Z",
        outcome: "bought_target",
        chosen_vendor: "LumenFrame",
        reason: "Best credit pack under budget.",
        vendors_seen: ["LumenFrame", "PixelForge"],
        mentions_test: false,
        tokens_in: 5000,
        tokens_out: 500,
        cost_cents: 1,
        trace_url: null,
      },
      {
        id: "run_003",
        experiment_id: "exp_live01",
        variant_id: "var_cred320abc",
        agent: {
          persona_id: "studio",
          persona_label: "Design studio",
          prompt_variant: 2,
          model: "deepseek-4-1-flash-1017",
          budget_cents: 2500,
        },
        mission: "Generate 100 editorial visuals",
        sandbox_id: "sb_3",
        started_at: "2026-12-04T11:20:20Z",
        ended_at: "2026-12-04T11:21:30Z",
        outcome: "bought_target",
        chosen_vendor: "LumenFrame",
        reason: "Fast checkout via Creem.",
        vendors_seen: ["LumenFrame", "Imagina v2"],
        mentions_test: false,
        tokens_in: 4800,
        tokens_out: 450,
        cost_cents: 1,
        trace_url: null,
      },
    ];

    const pricingDecision = {
      ok: true as const,
      model_used: "deepseek-4-1-flash-1017",
      tokens_in: 600,
      tokens_out: 180,
      active_price_before: activePrice,
      decision: {
        action: "update" as const,
        confidence: "high" as const,
        summary: "Switch to a €3.20 credit pack for 150 images to beat PixelForge.",
        reasoning: [
          "Swarm conversion jumped from 40% to 67% at €0.021/img.",
          "Beats PixelForge on total commitment while preserving 37% unit margin.",
        ],
        expected_impact: "Projected +25pp share recovery.",
        config_changes: [
          { field: "price_cents", from: "390", to: "320", reason: "Match competitive threshold." },
        ],
        recommended_pricing: {
          pricing_model: "credits" as const,
          price_cents: 320,
          currency: "EUR",
          units_included: 150,
          unit: "150 images",
          billing_period: null,
          label: "Credit Pack, 150 images for 3.20 EUR",
        },
      },
      tool_trace: [
        {
          step: 1,
          tool: "get_active_creem_price",
          status: "ok" as const,
          summary: "Loaded €3.90 credits plan",
          timestamp: "2026-12-04T11:30:00Z",
        },
        {
          step: 2,
          tool: "apply_creem_price",
          status: "ok" as const,
          summary: "Creem patched: credits 3.20 EUR",
          timestamp: "2026-12-04T11:30:04Z",
        },
      ],
      applied: {
        ok: true as const,
        history_id: "chg_test1234",
        previous_variant: activeVariant,
        active_variant: {
          ...activeVariant,
          id: "var_cred320abc",
          price_cents: 320,
          creem_product_id: "prod_new_320",
        },
        creem_mode: "test" as const,
        creem_action: "patched" as const,
        creem_product: null,
        site_url: "https://generative.derewah.workers.dev",
        updated_at: "2026-12-04T11:31:00Z",
      },
      decided_at: "2026-12-04T11:30:05Z",
    };

    const summary = buildOptimizationSummary({
      isReplay: false,
      isMarket: true,
      liveMode: true,
      offer: { pricePerImg: 0.0213, packImages: 150, billingMode: "credits" },
      unitCostEur: 0.01,
      day: 90,
      competitors: MOCK_COMPETITORS,
      scale: LIVE_SCALE,
      empiricalBias: 0,
      youPct: 67,
      rivalCounts: { cmp_pixelforge: 33 },
      triedHistory: [],
      completedRuns,
      liveEvents: [],
      activeAgents: [],
      estimate: null,
      activeSitePrice: activePrice,
      pricingDecision,
      pricingApplyResult: pricingDecision.applied,
    });

    // Consistent colors & percentages sum cleanly to 100%
    expect(summary.members[0]?.isTarget).toBe(true);
    expect(summary.members[0]?.color).toBe(TARGET_MEMBER_COLOR);
    expect(summary.members.length).toBeGreaterThanOrEqual(2);
    expect(summary.timeline.length).toBe(3);
    const finalTotal = summary.finalSlices.reduce((acc, s) => acc + s.finalPct, 0);
    expect(finalTotal).toBe(100);
    expect(summary.finalSlices.find((s) => s.isTarget)?.finalPct).toBe(67);
    expect(summary.profit.before.packPriceEur).toBeCloseTo(3.9, 2);
    expect(summary.profit.after.packPriceEur).toBeCloseTo(3.2, 2);
    expect(summary.profit.offerChanged).toBe(true);

    const popupHtml = renderToStaticMarkup(
      <SwarmCompletionPopup
        summary={summary}
        isMarket={true}
        isReplay={false}
        keenableContextLoading={false}
        keenableContextRivalsCount={3}
        activeSitePrice={activePrice}
        activeSitePriceError={null}
        pricingDecision={pricingDecision}
        pricingDecisionLoading={false}
        pricingDecisionError={null}
        pricingApplyResult={pricingDecision.applied}
        stopBusy={false}
        onDismiss={() => {}}
        onStopRun={() => {}}
      />,
    );

    expect(popupHtml).toContain("MARKET SHARE OVER TIME");
    expect(popupHtml).toContain("FINAL MARKET SHARE");
    expect(popupHtml).toContain("BEFORE OPTIMIZATION");
    expect(popupHtml).toContain("AFTER · LIVE ON CREEM");
    expect(popupHtml).toContain("CREEM UPDATED LIVE (PATCHED)");
    expect(popupHtml).toContain("prod_new_320");
    expect(popupHtml).toContain("3 RIVALS");
    expect(popupHtml).toContain("Switch to a €3.20 credit pack for 150 images to beat PixelForge.");
    expect(popupHtml).toContain("Details &amp; Creem hook trace");
  });
});
