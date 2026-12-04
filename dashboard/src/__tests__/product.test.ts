import { describe, expect, it } from "vitest";
import { BILLING_MODES, LIVE_SCALE, UNIT_COST_EUR } from "../data/marketField.ts";
import {
  COMPETITOR_LOGOS,
  DEFAULT_UNIT_COST,
  formatPerUnit,
  IS_LUMENFRAME,
  PRICE_FACTOR,
  START_OFFER,
  TARGET_NAME_RE,
  UNITS_AXIS,
  UNITS_FACTOR,
} from "../data/product.ts";

// The demo must render exactly as it did before the product profile existed.
describe.runIf(IS_LUMENFRAME)("LumenFrame profile keeps the demo's numbers", () => {
  it("keeps the map scale and herd factors", () => {
    expect(LIVE_SCALE).toEqual({
      minPrice: 0.008,
      maxPrice: 0.105,
      defaultCenterPrice: 0.052,
      defaultSpanPrice: 0.095,
      priceTicks: [0.01, 0.02, 0.04, 0.06, 0.08, 0.1],
      agentCeilingBase: 0.036,
      agentCeilingSpread: 0.058,
    });
    expect(PRICE_FACTOR).toBe(1);
    expect(UNITS_FACTOR).toBe(1);
    expect(UNIT_COST_EUR).toBe(0.008);
    expect(UNITS_AXIS).toEqual({ center: 235, span: 465, max: 1200 });
  });

  it("keeps the start offer, unit cost and pack defaults", () => {
    expect(START_OFFER).toEqual({ pricePerImg: 0.068, packImages: 260, billingMode: "credits" });
    expect(DEFAULT_UNIT_COST).toBe(0.01);
    expect(BILLING_MODES.map((m) => m.defaultPackImages)).toEqual([150, 100, 60, 380]);
  });

  it("keeps the labels and logos", () => {
    expect(formatPerUnit(0.068)).toBe("€0.068/img");
    expect(TARGET_NAME_RE.test("LumenFrame API")).toBe(true);
    expect(COMPETITOR_LOGOS.cmp_falai).toBe("/logos/fal.png");
    expect(COMPETITOR_LOGOS.cmp_novapulse).toBe("/logos/novapulse.svg");
  });
});
