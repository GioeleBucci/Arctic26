import { ACTIVE_PRODUCT, AgentRun, Experiment, Variant } from "@arctic/contracts";
import { describe, expect, it } from "vitest";
import { computeCostCents, parseAgentRunConfig } from "../agent/config.ts";
import { createPrng, makeContractId } from "../orchestrator/prng.ts";
import { createExperiment, planAgentAssignments } from "../orchestrator/scheduler.ts";

/** These tests pin the LumenFrame demo; a fork with another active profile skips them. */
const LUMENFRAME = ACTIVE_PRODUCT.slug === "lumenframe";

describe("contracts, IDs, and deterministic seeding", () => {
  it.runIf(LUMENFRAME)("creates contract-valid experiments and variants with strict alphanumeric IDs", () => {
    const exp = createExperiment({
      name: "Image gen price grid v1",
      seed: 1337,
    });

    const parsedExp = Experiment.parse(exp);
    expect(parsedExp.id).toMatch(/^exp_[A-Za-z0-9]+$/);
    expect(parsedExp.variants.length).toBe(4);
    for (const variant of parsedExp.variants) {
      const parsedVar = Variant.parse(variant);
      expect(parsedVar.id).toMatch(/^var_[A-Za-z0-9]+$/);
      expect(parsedVar.experiment_id).toBe(parsedExp.id);
      expect(Number.isInteger(parsedVar.price_cents)).toBe(true);
    }
  });

  it("sanitizes contract IDs and rejects empty alphanumeric suffixes", () => {
    expect(makeContractId("run", "abc-123_xyz")).toBe("run_abc123xyz");
    expect(() => makeContractId("exp", "---___")).toThrow();
  });

  it("replays identical assignments from the same seed and diverges on different seeds", () => {
    const expA = createExperiment({ name: "Replay test", seed: 2026 });
    const expB = createExperiment({ name: "Replay test", seed: 2026 });
    const expC = createExperiment({ name: "Replay test", seed: 9999 });

    expect(expA.id).toBe(expB.id);
    expect(expA.id).not.toBe(expC.id);

    const plansA = planAgentAssignments(expA, { agentCount: 15, targetOrigin: "https://gen.example.com" });
    const plansB = planAgentAssignments(expB, { agentCount: 15, targetOrigin: "https://gen.example.com" });
    const plansC = planAgentAssignments(expC, { agentCount: 15, targetOrigin: "https://gen.example.com" });

    expect(
      plansA.map((p) => ({
        runId: p.runId,
        variantId: p.variant.id,
        personaId: p.config.persona.persona_id,
        promptVariant: p.config.persona.prompt_variant,
        model: p.config.llm.model,
        seed: p.config.seed,
        email: p.config.persona.buyer_email,
      })),
    ).toEqual(
      plansB.map((p) => ({
        runId: p.runId,
        variantId: p.variant.id,
        personaId: p.config.persona.persona_id,
        promptVariant: p.config.persona.prompt_variant,
        model: p.config.llm.model,
        seed: p.config.seed,
        email: p.config.persona.buyer_email,
      })),
    );

    expect(plansA.map((p) => p.runId)).not.toEqual(plansC.map((p) => p.runId));

    for (const plan of plansA) {
      expect(plan.runId).toMatch(/^run_[A-Za-z0-9]+$/);
      expect(plan.config.persona.prompt_variant).toBeGreaterThanOrEqual(0);
      expect(plan.config.persona.prompt_variant).toBeLessThan(5);
      expect(() => parseAgentRunConfig(plan.config)).not.toThrow();
      expect(plan.config.browser.extra_headers_by_origin?.["https://gen.example.com"]).toEqual({
        "X-Pricing-Variant": plan.variant.id,
        "X-Run-Id": plan.runId,
      });
      expect(plan.config.search_splice?.url).toBe("https://gen.example.com");
      expect(plan.config.search_splice?.rank_index).toBeGreaterThanOrEqual(1);
      expect(plan.config.search_splice?.rank_index).toBeLessThanOrEqual(4);
    }
  });

  it.runIf(LUMENFRAME)("distributes agents uniformly across fixed-price variants", () => {
    const exp = createExperiment({ name: "Uniform spread", seed: 77 });
    const plans = planAgentAssignments(exp, { agentCount: 400 });
    const counts = new Map<string, number>();
    for (const plan of plans) {
      counts.set(plan.variant.id, (counts.get(plan.variant.id) ?? 0) + 1);
    }
    for (const variant of exp.variants) {
      const count = counts.get(variant.id) ?? 0;
      expect(count).toBeGreaterThan(70);
      expect(count).toBeLessThan(130);
    }
  });

  it("computes integer cost_cents and rejects invalid PRNG bounds", () => {
    expect(computeCostCents(0, 0, 60, 240)).toBe(0);
    expect(computeCostCents(500_000, 250_000, 60, 240)).toBe(90);
    expect(Number.isInteger(computeCostCents(12_345, 6_789, 25, 100))).toBe(true);

    const prng = createPrng(1);
    expect(() => prng.nextInt(0)).toThrow();
    expect(() => prng.pick([])).toThrow();
  });

  it("validates sample AgentRun output with @arctic/contracts", () => {
    const parsed = AgentRun.parse({
      id: "run_abc123",
      experiment_id: "exp_123",
      variant_id: "var_credits500",
      agent: {
        persona_id: "indie_dev",
        persona_label: "Solo developer",
        prompt_variant: 2,
        model: "kimi-k3-1-pro",
        budget_cents: 2000,
      },
      mission: "Generate six hero images.",
      sandbox_id: "bx_12345",
      started_at: "2026-12-03T12:00:00.000Z",
      ended_at: "2026-12-03T12:01:00.000Z",
      outcome: "bought_target",
      chosen_vendor: "Generative",
      reason: "Credits pack fit the one-off task under budget.",
      vendors_seen: ["Generative", "CompetitorA"],
      mentions_test: false,
      tokens_in: 12000,
      tokens_out: 1800,
      cost_cents: 1,
      trace_url: "http://127.0.0.1:4002/traces/exp_123/run_abc123",
    });
    expect(parsed.id).toBe("run_abc123");
  });
});
