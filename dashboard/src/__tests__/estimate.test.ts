import { ACTIVE_PRODUCT, type AgentLiveState, Purchase, Variant } from "@arctic/contracts";
import { describe, expect, it } from "vitest";
import {
  buildVariantsForUnitCost,
  estimateRun,
  type FinishedRunRow,
  profitPerSaleCents,
} from "../data/runEstimate.ts";

/** These tests pin the LumenFrame demo; a fork with another active profile skips them. */
const LUMENFRAME = ACTIVE_PRODUCT.slug === "lumenframe";

const EXP = "exp_est1";
const variant = (id: string, priceCents: number, units: number): Variant =>
  Variant.parse({
    id,
    experiment_id: EXP,
    label: id,
    pricing_model: "credits",
    price_cents: priceCents,
    currency: "EUR",
    unit: `${units} images`,
    units_included: units,
    billing_period: null,
    creem_product_id: null,
  });

const VARIANTS = [
  variant("var_cheap", 190, 60),
  variant("var_mid", 390, 150),
  variant("var_rich", 1200, 600),
];

const paid = (id: string, variantId: string, runId: string, verified = true): Purchase =>
  Purchase.parse({
    id,
    experiment_id: EXP,
    variant_id: variantId,
    run_id: runId,
    creem_checkout_id: `ch_${id}`,
    creem_order_id: verified ? `ord_${id}` : null,
    creem_customer_id: null,
    amount_cents: VARIANTS.find((v) => v.id === variantId)?.price_cents ?? 0,
    currency: "EUR",
    status: "paid",
    verified,
    created_at: "2026-12-04T10:40:00.000Z",
    paid_at: "2026-12-04T10:40:05.000Z",
    units_used: 6,
  });

const finished = (runId: string, variantId: string, outcome: FinishedRunRow["outcome"]): FinishedRunRow => ({
  run_id: runId,
  variant_id: variantId,
  outcome,
  tokens: 10_000,
});

const leaning = (runId: string, variantId: string, vendor: string, isTarget: boolean, conviction: number) =>
  ({
    run_id: runId,
    experiment_id: EXP,
    variant_id: variantId,
    sandbox_id: null,
    model: "m",
    persona_id: "p",
    seq: 3,
    updated_at: "2026-12-04T10:40:00.000Z",
    phase: "comparing",
    step: 4,
    max_steps: 24,
    inclination: { vendor, is_target: isTarget, conviction, source: "judge" },
    considering: [],
    last_action: null,
    checkout_path: null,
    cites_agent_ready: false,
    outcome: null,
    chosen_vendor: null,
    tokens_used: 2_000,
  }) satisfies AgentLiveState;

const base = {
  plannedRuns: 10,
  experimentDone: false,
  variants: VARIANTS,
  agents: [] as AgentLiveState[],
  unitCostEur: 0.005,
};

describe("run estimate", () => {
  it("picks the variant with the most profit per agent from Creem-verified buys", () => {
    const runs = [
      finished("run_a1", "var_mid", "bought_target"),
      finished("run_a2", "var_mid", "bought_target"),
      finished("run_a3", "var_mid", "bought_competitor"),
      finished("run_b1", "var_cheap", "bought_target"),
      finished("run_b2", "var_cheap", "bought_competitor"),
      finished("run_c1", "var_rich", "bought_competitor"),
      finished("run_c2", "var_rich", "bought_competitor"),
      finished("run_c3", "var_rich", "error"),
    ];
    const purchases = [
      paid("pur_1", "var_mid", "run_a1"),
      paid("pur_2", "var_mid", "run_a2"),
      paid("pur_3", "var_cheap", "run_b1"),
    ];
    const est = estimateRun({ ...base, finishedRuns: runs, purchases });
    expect(est.best_variant_id).toBe("var_mid");
    expect(est.offer).toEqual({ pricePerImg: 0.026, packImages: 150, billingMode: "credits" });
    expect(est.variants.map((v) => v.variant_id)).toEqual(["var_rich", "var_mid", "var_cheap"]);
    expect(est.finished_runs).toBe(8);
    expect(est.progress_pct).toBe(80);
    expect(est.confirmed).toBe(false);
    expect(est.verified_orders).toBe(3);
    expect(est.credits_bought).toBe(150 + 150 + 60);
    expect(est.images_generated).toBe(18);
    expect(est.tokens_processed).toBe(80_000);
    expect(est.market_cut_pct).toBe(43);
    // Same inputs, same answer: every tab reads one price.
    expect(estimateRun({ ...base, finishedRuns: [...runs].reverse(), purchases })).toEqual(est);
  });

  it("ignores unverified purchases and never picks a variant below the cost floor", () => {
    const runs = [finished("run_x", "var_cheap", "bought_target")];
    const unverified = estimateRun({
      ...base,
      finishedRuns: runs,
      purchases: [paid("pur_p", "var_cheap", "run_x", false)],
    });
    expect(unverified.verified_orders).toBe(0);
    expect(unverified.credits_bought).toBe(0);

    const costly = estimateRun({
      ...base,
      unitCostEur: 0.05,
      finishedRuns: runs,
      purchases: [paid("pur_p", "var_cheap", "run_x")],
    });
    expect(costly.variants.every((v) => v.profit_per_sale_cents <= 0)).toBe(true);
    expect(costly.best_variant_id).toBeNull();
    expect(costly.offer).toBeNull();
  });

  it("uses live leanings before anyone decides, but never a payment processor", () => {
    const est = estimateRun({
      ...base,
      agents: [
        leaning("run_l1", "var_mid", "LumenFrame", true, 0.8),
        leaning("run_l2", "var_cheap", "Creem", false, 0.9),
      ],
      finishedRuns: [],
      purchases: [],
    });
    expect(est.best_variant_id).toBe("var_mid");
    expect(est.market_cut_pct).toBe(100);
    expect(est.active_runs).toBe(2);
    expect(est.tokens_processed).toBe(4_000);
  });

  it("names no best price while no agent leans toward the target", () => {
    const est = estimateRun({
      ...base,
      plannedRuns: 1,
      finishedRuns: [finished("run_r", "var_mid", "bought_competitor")],
      purchases: [],
    });
    expect(est.best_variant_id).toBeNull();
    expect(est.offer).toBeNull();
    expect(est.confirmed).toBe(true);
  });

  it("confirms when every planned run has ended", () => {
    const runs = Array.from({ length: 10 }, (_, i) => finished(`run_${i}`, "var_mid", "bought_competitor"));
    const est = estimateRun({ ...base, finishedRuns: runs, purchases: [] });
    expect(est.progress_pct).toBe(100);
    expect(est.confirmed).toBe(true);
  });

  it.runIf(LUMENFRAME)(
    "keeps default Creem variants at low cost and scales all four above break-even at higher cost",
    () => {
      const low = buildVariantsForUnitCost(0.01);
      expect(low.map((v) => v.id)).toEqual(["var_credits390", "var_once190", "var_sub1200", "var_usage250"]);
      expect(low.every((v) => v.creem_product_id !== null)).toBe(true);

      for (const unitCost of [0.025, 0.036, 0.05]) {
        const scaled = buildVariantsForUnitCost(unitCost);
        expect(scaled).toHaveLength(4);
        for (const draft of scaled) {
          const parsed = Variant.parse({ ...draft, experiment_id: EXP });
          expect(profitPerSaleCents(parsed, unitCost)).toBeGreaterThan(0);
          if (unitCost >= 0.025) {
            expect(draft.creem_product_id).toBeNull();
          }
        }
      }
    },
  );
});
