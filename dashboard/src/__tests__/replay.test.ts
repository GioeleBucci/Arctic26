import type { AgentLiveState, Purchase, Variant } from "@arctic/contracts";
import { describe, expect, it } from "vitest";
import {
  evaluateReplayAt,
  formatReplayClock,
  type RunRecording,
  summarizeRecording,
} from "../data/replayPlayer.ts";

const VARIANTS: Variant[] = [
  {
    id: "var_low",
    experiment_id: "exp_replay01",
    label: "Starter 200",
    pricing_model: "credits",
    price_cents: 800,
    currency: "EUR",
    unit: "image",
    units_included: 200,
    billing_period: null,
    creem_product_id: null,
  },
  {
    id: "var_high",
    experiment_id: "exp_replay01",
    label: "Pro 200",
    pricing_model: "credits",
    price_cents: 1600,
    currency: "EUR",
    unit: "image",
    units_included: 200,
    billing_period: null,
    creem_product_id: null,
  },
];

function makeState(overrides: Partial<AgentLiveState> & { run_id: string; seq: number }): AgentLiveState {
  return {
    experiment_id: "exp_replay01",
    variant_id: "var_low",
    sandbox_id: null,
    updated_at: "2026-12-04T10:00:00Z",
    phase: "searching",
    step: 1,
    max_steps: 12,
    persona_id: "agency_lead",
    model: "gpt-4o",
    inclination: { vendor: null, is_target: false, conviction: 0, source: "heuristic" },
    considering: [],
    last_action: "Searching APIs",
    outcome: null,
    chosen_vendor: null,
    checkout_path: null,
    cites_agent_ready: false,
    tokens_used: 500,
    ...overrides,
  };
}

const PURCHASE: Purchase = {
  id: "pur_rep01",
  experiment_id: "exp_replay01",
  variant_id: "var_low",
  run_id: "run_a1",
  creem_checkout_id: "ch_rep01",
  creem_order_id: "ord_rep01",
  creem_customer_id: "cust_rep01",
  amount_cents: 800,
  currency: "EUR",
  status: "paid",
  verified: true,
  created_at: "2026-12-04T10:00:08Z",
  paid_at: "2026-12-04T10:00:10Z",
  units_used: 0,
};

function makeRecording(): RunRecording {
  const base: Omit<RunRecording, "summary"> = {
    version: 1,
    id: "rep_test01",
    experiment_id: "exp_replay01",
    title: "Pitch Demo Run",
    created_at: "2026-12-04T10:01:00Z",
    started_at: "2026-12-04T10:00:00Z",
    duration_ms: 20_000,
    unit_cost_eur: 0.01,
    data_mode: "market",
    agent_target: 2,
    init: {
      experiment_id: "exp_replay01",
      planned_runs: 2,
      vm_count: 2,
      started_at: "2026-12-04T10:00:00Z",
      variants: VARIANTS,
    },
    variants: VARIANTS,
    purchases: [PURCHASE],
    events: [
      { offset_ms: 0, state: makeState({ run_id: "run_a1", seq: 1, phase: "searching" }) },
      {
        offset_ms: 2_000,
        state: makeState({ run_id: "run_a2", variant_id: "var_high", seq: 1, phase: "searching" }),
      },
      {
        offset_ms: 6_000,
        state: makeState({
          run_id: "run_a1",
          seq: 2,
          phase: "checkout",
          inclination: { vendor: "LumenFrame", is_target: true, conviction: 0.8, source: "judge" },
          tokens_used: 1500,
        }),
      },
      {
        offset_ms: 10_000,
        state: makeState({
          run_id: "run_a1",
          seq: 3,
          phase: "done",
          outcome: "bought_target",
          chosen_vendor: "LumenFrame",
          inclination: { vendor: "LumenFrame", is_target: true, conviction: 1, source: "final" },
          tokens_used: 2400,
        }),
      },
      {
        offset_ms: 20_000,
        state: makeState({
          run_id: "run_a2",
          variant_id: "var_high",
          seq: 2,
          phase: "done",
          outcome: "bought_competitor",
          chosen_vendor: "fal.ai",
          inclination: { vendor: "fal.ai", is_target: false, conviction: 1, source: "final" },
          tokens_used: 1900,
        }),
      },
    ],
  };
  return { ...base, summary: summarizeRecording(base, "realtime") };
}

describe("replay player", () => {
  it("steps through agent completions and updates estimate and verified Creem orders over time", () => {
    const rec = makeRecording();

    const t0 = evaluateReplayAt(rec, 0);
    expect(t0.agents).toHaveLength(1);
    expect(t0.estimate?.finished_runs).toBe(0);
    expect(t0.estimate?.verified_orders).toBe(0);

    const t10 = evaluateReplayAt(rec, 10_000);
    expect(t10.agents).toHaveLength(2);
    expect(t10.estimate?.finished_runs).toBe(1);
    expect(t10.estimate?.verified_orders).toBe(1);
    expect(t10.estimate?.best_variant_id).toBe("var_low");
    expect(t10.estimate?.confirmed).toBe(false);

    const t20 = evaluateReplayAt(rec, 20_000);
    expect(t20.estimate?.finished_runs).toBe(2);
    expect(t20.estimate?.confirmed).toBe(true);
    expect(t20.completedRunMarkers.map((m) => m.offsetMs)).toEqual([10_000, 20_000]);
  });

  it("summarizes the final frame and formats replay clocks cleanly", () => {
    const rec = makeRecording();
    expect(rec.summary.finished_runs).toBe(2);
    expect(rec.summary.verified_orders).toBe(1);
    expect(rec.summary.final_price_per_img).toBeCloseTo(0.04, 3);
    expect(rec.summary.source).toBe("realtime");
    expect(formatReplayClock(0)).toBe("00:00");
    expect(formatReplayClock(65_000)).toBe("01:05");
  });
});
