import { type AgentLiveState, MarketRecord } from "@arctic/contracts";
import { describe, expect, it } from "vitest";
import { getCompetitorAtDay, MOCK_COMPETITORS } from "../data/marketField.ts";
import { buildRivalInsights } from "../data/rivalInsights.ts";

const comps = MOCK_COMPETITORS.slice(0, 3).map((c) => getCompetitorAtDay(c, 90));
const [first, second] = comps;

const record = (
  id: string,
  competitorId: string,
  kind: MarketRecord["kind"],
  observed: string,
  title: string,
) =>
  MarketRecord.parse({
    id,
    competitor_id: competitorId,
    observed_at: observed,
    captured_at: observed,
    kind,
    title,
    summary: title,
    data: {},
    source: "keenable_search",
    source_url: "https://example.com/news",
  });

const agent = (runId: string, vendor: string, reasons: string[]): AgentLiveState => ({
  run_id: runId,
  experiment_id: "exp_r1",
  variant_id: "var_a",
  sandbox_id: null,
  model: "m",
  persona_id: "p",
  seq: 1,
  updated_at: "2026-12-04T10:00:00Z",
  phase: "done",
  step: 9,
  max_steps: 30,
  inclination: { vendor, is_target: false, conviction: 1, source: "final" },
  considering: [],
  last_action: null,
  checkout_path: null,
  cites_agent_ready: false,
  outcome: "bought_competitor",
  chosen_vendor: vendor,
  reasons,
});

describe("rival insights", () => {
  it("orders rivals by share and explains each with Keenable facts and agent reasons", () => {
    if (!first || !second) throw new Error("need two mock competitors");
    const rivals = buildRivalInsights({
      competitors: comps,
      shares: { [first.id]: 9, [second.id]: 21 },
      records: [
        record("mkt_a1", first.id, "plan", "2026-12-03T00:00:00Z", "New plan page"),
        record("mkt_a2", first.id, "promotion", "2026-11-20T00:00:00Z", "Black Friday 40% off"),
        record("mkt_b1", second.id, "model_release", "2026-12-01T00:00:00Z", "Exclusive model launch"),
      ],
      agents: [
        agent("run_x1", first.name, ["sale price", "no signup"]),
        agent("run_x2", first.name, ["sale price"]),
      ],
    });
    expect(rivals.map((r) => r.id)).toEqual([second.id, first.id]);
    expect(rivals[0]?.facts[0]?.label).toBe("NEW MODEL");
    // Price and plan snapshots do not explain a choice, so only the sale is shown.
    expect(rivals[1]?.facts.map((f) => f.label)).toEqual(["SALE"]);
    expect(rivals[1]?.reasons).toEqual(["sale price", "no signup"]);
    expect(rivals[1]?.agents).toBe(2);
    expect(rivals[1]?.facts[0]?.fromKeenable).toBe(true);
  });
});
