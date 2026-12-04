import { type AgentLiveState, type LiveIngestMessage, signLiveToken } from "@arctic/contracts";
import liveStates from "@arctic/contracts/fixtures/live-states" with { type: "json" };
import { describe, expect, it } from "vitest";
import { applyIngest, emptyRoom, historyMessage, snapshotMessage, verifyIngestToken } from "../room.ts";

const [first, second] = liveStates as unknown as [AgentLiveState, AgentLiveState];

describe("live room", () => {
  it("accepts a token minted for this room and run, and rejects others", async () => {
    const msg: LiveIngestMessage = { type: "agent.state", state: first };
    const good = await signLiveToken("key", "exp_demo1", first.run_id);
    expect(await verifyIngestToken("key", "exp_demo1", msg, good)).toBe(true);
    expect(await verifyIngestToken("key", "exp_other", msg, good)).toBe(false);
    expect(await verifyIngestToken("other", "exp_demo1", msg, good)).toBe(false);
    expect(await verifyIngestToken("key", "exp_demo1", msg, null)).toBe(false);
    expect(await verifyIngestToken("", "exp_demo1", msg, good)).toBe(false);
  });

  it("keeps the newest seq per run and drops stale or foreign writes", () => {
    const room = emptyRoom();
    expect(applyIngest(room, "exp_demo1", { type: "agent.state", state: first }).applied).toBe(true);
    const stale = applyIngest(room, "exp_demo1", {
      type: "agent.state",
      state: { ...first, seq: first.seq - 1 },
    });
    expect(stale).toEqual({ applied: false, reason: "stale" });
    const newer = applyIngest(room, "exp_demo1", {
      type: "agent.state",
      state: { ...first, seq: first.seq + 1, phase: "done" },
    });
    expect(newer.applied).toBe(true);
    expect(room.agents.get(first.run_id)?.phase).toBe("done");
    expect(applyIngest(room, "exp_other", { type: "agent.state", state: second })).toEqual({
      applied: false,
      reason: "wrong_room",
    });
  });

  it("snapshots init and every agent", () => {
    const room = emptyRoom();
    applyIngest(room, "exp_demo1", {
      type: "room.init",
      init: {
        experiment_id: "exp_demo1",
        planned_runs: 2,
        vm_count: 2,
        started_at: "2026-12-03T12:00:00+02:00",
        variants: [
          {
            id: "var_credits500",
            experiment_id: "exp_demo1",
            label: "Credits",
            pricing_model: "credits",
            price_cents: 500,
            currency: "EUR",
            unit: "image",
            units_included: 200,
            billing_period: null,
            creem_product_id: null,
          },
        ],
      },
    });
    applyIngest(room, "exp_demo1", { type: "agent.state", state: first });
    applyIngest(room, "exp_demo1", { type: "agent.state", state: second });
    const snap = snapshotMessage(room);
    expect(snap.type).toBe("room.snapshot");
    if (snap.type === "room.snapshot") {
      expect(snap.init?.planned_runs).toBe(2);
      expect(snap.agents.map((a) => a.run_id).sort()).toEqual(["run_a1", "run_a2"]);
    }
  });

  it("records accepted agent.state transitions in temporal order for replay", () => {
    const room = emptyRoom();
    applyIngest(room, "exp_demo1", { type: "agent.state", state: first }, 1000);
    // Stale update should NOT be recorded in history.
    applyIngest(room, "exp_demo1", { type: "agent.state", state: { ...first, seq: first.seq - 1 } }, 1500);
    applyIngest(
      room,
      "exp_demo1",
      { type: "agent.state", state: { ...first, seq: first.seq + 1, phase: "done" } },
      2500,
    );
    applyIngest(room, "exp_demo1", { type: "agent.state", state: second }, 3000);

    const hist = historyMessage(room);
    expect(hist.type).toBe("room.history");
    expect(hist.events).toHaveLength(3);
    expect(hist.events.map((e) => [e.t_ms, e.state.run_id, e.state.phase])).toEqual([
      [1000, first.run_id, first.phase],
      [2500, first.run_id, "done"],
      [3000, second.run_id, second.phase],
    ]);
  });
});
