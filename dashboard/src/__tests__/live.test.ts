import type { AgentLiveState, LiveRoomInit } from "@arctic/contracts";
import { describe, expect, it } from "vitest";
import {
  aggregateLive,
  liveStateAsRun,
  matchCompetitorId,
  telemetryFromLive,
} from "../data/liveAggregate.ts";
import { liveRoomSocketUrl, reduceLiveRoom } from "../data/liveRoom.ts";
import type { CompetitorSpec } from "../data/marketField.ts";

const competitors = [
  { id: "cmp_fal", name: "fal.ai" },
  { id: "cmp_replicate", name: "Replicate" },
] as CompetitorSpec[];

const init: LiveRoomInit = {
  experiment_id: "exp_t1",
  planned_runs: 4,
  vm_count: 2,
  started_at: "2026-12-04T10:00:00+02:00",
  variants: [
    {
      id: "var_cheap",
      experiment_id: "exp_t1",
      label: "Cheap",
      pricing_model: "credits",
      price_cents: 300,
      currency: "EUR",
      unit: "100 images",
      units_included: 100,
      billing_period: null,
      creem_product_id: null,
    },
    {
      id: "var_big",
      experiment_id: "exp_t1",
      label: "Big",
      pricing_model: "credits",
      price_cents: 800,
      currency: "EUR",
      unit: "400 images",
      units_included: 400,
      billing_period: null,
      creem_product_id: null,
    },
  ],
};

function agent(id: string, patch: Partial<AgentLiveState>): AgentLiveState {
  return {
    run_id: id,
    experiment_id: "exp_t1",
    variant_id: "var_cheap",
    sandbox_id: null,
    model: "deepseek",
    persona_id: "indie_dev",
    seq: 1,
    updated_at: "2026-12-04T10:01:00+02:00",
    phase: "comparing",
    step: 3,
    max_steps: 24,
    inclination: { vendor: null, is_target: false, conviction: 0, source: "heuristic" },
    considering: [],
    last_action: "Opened fal.ai/pricing",
    checkout_path: null,
    cites_agent_ready: false,
    outcome: null,
    chosen_vendor: null,
    ...patch,
  };
}

describe("live aggregate", () => {
  it("waits for a signal before it shows shares", () => {
    const agg = aggregateLive([agent("run_a", {})], init, competitors);
    expect(agg.hasSignal).toBe(false);
    expect(agg.markerTarget).toBeNull();
    expect(agg.converged).toBe(false);
  });

  it("weights shares by conviction and counts decisions as full weight", () => {
    const agents = [
      agent("run_a", {
        inclination: { vendor: "LumenFrame", is_target: true, conviction: 0.6, source: "judge" },
      }),
      agent("run_b", {
        inclination: { vendor: "fal.ai", is_target: false, conviction: 0.2, source: "judge" },
      }),
      agent("run_c", {
        phase: "done",
        outcome: "bought_competitor",
        chosen_vendor: "Replicate",
        inclination: { vendor: "Replicate", is_target: false, conviction: 1, source: "final" },
      }),
    ];
    const agg = aggregateLive(agents, init, competitors);
    expect(agg.hasSignal).toBe(true);
    expect(agg.targetPct).toBe(33);
    expect(agg.rivalPct.cmp_fal).toBe(11);
    expect(agg.rivalPct.cmp_replicate).toBe(56);
    expect(agg.decided).toBe(1);
    expect(agg.rivalDiverted).toBe(1);
  });

  it("moves the marker toward the variants where target demand sits", () => {
    const agents = [
      agent("run_a", {
        variant_id: "var_cheap",
        inclination: { vendor: "LumenFrame", is_target: true, conviction: 0.2, source: "judge" },
      }),
      agent("run_b", {
        variant_id: "var_big",
        phase: "done",
        outcome: "bought_target",
        chosen_vendor: "LumenFrame",
        checkout_path: "agent_api",
        cites_agent_ready: true,
        inclination: { vendor: "LumenFrame", is_target: true, conviction: 1, source: "final" },
      }),
    ];
    const agg = aggregateLive(agents, init, competitors);
    // weights 0.2 (0.03 €/img, 100) and 1 (0.02 €/img, 400)
    expect(agg.markerTarget?.packImages).toBe(350);
    expect(agg.markerTarget?.pricePerImg).toBeCloseTo((0.03 * 0.2 + 0.02) / 1.2, 6);
    expect(agg.targetBuyers).toBe(1);
    expect(agg.agentApiBuyers).toBe(1);
    expect(agg.agentReadyCites).toBe(1);
  });

  it("confirms once enough planned runs have decided or finished", () => {
    const done = (id: string) =>
      agent(id, {
        phase: "done",
        outcome: "bought_target",
        chosen_vendor: "LumenFrame",
        inclination: { vendor: "LumenFrame", is_target: true, conviction: 1, source: "final" },
      });
    expect(aggregateLive([done("run_a"), done("run_b")], init, competitors).converged).toBe(false);
    expect(aggregateLive([done("run_a"), done("run_b"), done("run_c")], init, competitors).converged).toBe(
      true,
    );
    const errored = agent("run_x", { phase: "error", outcome: "error" });
    expect(
      aggregateLive(
        [done("run_a"), errored, { ...errored, run_id: "run_y" }, { ...errored, run_id: "run_z" }],
        init,
        competitors,
      ).converged,
    ).toBe(true);
  });

  it("maps vendor names and hosts to map competitors", () => {
    expect(matchCompetitorId("fal.ai", competitors)).toBe("cmp_fal");
    expect(matchCompetitorId("replicate.com", competitors)).toBe("cmp_replicate");
    expect(matchCompetitorId("Frameport", competitors)).toBeNull();
    expect(matchCompetitorId("Creem checkout", competitors)).toBeNull();
  });

  it("builds pipeline counts, feed tickets and map runs from live states", () => {
    const agents = [
      agent("run_a", { phase: "checkout", last_action: "Requested checkout via API" }),
      agent("run_b", { phase: "searching", updated_at: "2026-12-04T10:02:00+02:00" }),
    ];
    const agg = aggregateLive(agents, init, competitors);
    const t = telemetryFromLive(agg, agents, 0.03, 2, null);
    expect(t.phaseCounts.buying).toBe(1);
    expect(t.phaseCounts.searching).toBe(1);
    expect(t.recentTickets[0]?.id).toBe("b");
    expect(t.creemCheckouts).toBe(0);
    const run = liveStateAsRun(
      agent("run_c", {
        inclination: { vendor: "LumenFrame", is_target: true, conviction: 0.5, source: "judge" },
      }),
    );
    expect(run.outcome).toBe("bought_target");
  });
});

describe("live room reducer", () => {
  it("applies snapshots, then newer states only", () => {
    const room = { init: null as LiveRoomInit | null, agents: new Map<string, AgentLiveState>() };
    reduceLiveRoom(room, { type: "room.snapshot", init, agents: [agent("run_a", { seq: 3 })] });
    reduceLiveRoom(room, { type: "agent.state", state: agent("run_a", { seq: 2, phase: "searching" }) });
    expect(room.agents.get("run_a")?.phase).toBe("comparing");
    reduceLiveRoom(room, { type: "agent.state", state: agent("run_a", { seq: 4, phase: "checkout" }) });
    expect(room.agents.get("run_a")?.phase).toBe("checkout");
    expect(room.init?.planned_runs).toBe(4);
  });

  it("builds the websocket url from the http base", () => {
    expect(liveRoomSocketUrl("exp_t1", "https://rt.example.com")).toBe(
      "wss://rt.example.com/parties/swarm-room/exp_t1",
    );
    expect(liveRoomSocketUrl("exp_t1", "http://127.0.0.1:1999")).toBe(
      "ws://127.0.0.1:1999/parties/swarm-room/exp_t1",
    );
  });
});
