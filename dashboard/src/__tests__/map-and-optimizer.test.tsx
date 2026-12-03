import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  computeNiceTicks,
  DynamicDitherMap,
  type Viewport,
  zoomAroundNormPoint,
} from "../components/DynamicDitherMap.tsx";
import { computeNextOptimizationStep } from "../data/liveOptimizer.ts";
import {
  BILLING_MODES,
  computeOptimizationTrajectory,
  formatOfferHeadline,
  LIVE_SCALE,
  MOCK_COMPETITORS,
  MOCK_SCALE,
  type OfferPosition,
  truncateQuote,
} from "../data/marketField.ts";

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
    expect(html).toContain("zoom-readout-btn");
    expect(html).toContain("100%");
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
});
