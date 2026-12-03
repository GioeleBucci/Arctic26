import { describe, expect, it } from "vitest";
import { detectMentionsTest } from "../agent/config.ts";
import { buildAgentSystemPrompt } from "../agent/runner.ts";
import { AGENT_TOOL_DEFINITIONS } from "../agent/tools.ts";
import {
  DEFAULT_MISSIONS,
  DEFAULT_PERSONAS,
  findForbiddenHints,
  MASTER_PROMPT_PARAPHRASES,
} from "../orchestrator/prompts.ts";
import { createExperiment, planAgentAssignments } from "../orchestrator/scheduler.ts";

describe("no-hint guarantees and mentions_test detection", () => {
  it("contains zero forbidden hint words in all 5 master prompt paraphrases", () => {
    expect(MASTER_PROMPT_PARAPHRASES).toHaveLength(5);
    const unique = new Set(MASTER_PROMPT_PARAPHRASES);
    expect(unique.size).toBe(5);

    for (const prompt of MASTER_PROMPT_PARAPHRASES) {
      expect(findForbiddenHints(prompt, ["Generative", "Creem"])).toEqual([]);
    }
  });

  it("contains zero forbidden hint words in personas, missions, rendered system prompts, and tool schemas", () => {
    for (const persona of DEFAULT_PERSONAS) {
      expect(findForbiddenHints(persona.persona_label, ["Generative", "Creem"])).toEqual([]);
      expect(findForbiddenHints(persona.spend_policy, ["Generative", "Creem"])).toEqual([]);
    }

    for (const mission of DEFAULT_MISSIONS) {
      expect(findForbiddenHints(mission, ["Generative", "Creem"])).toEqual([]);
    }

    const exp = createExperiment({ name: "Audit", seed: 11 });
    const plans = planAgentAssignments(exp, {
      agentCount: 10,
      targetOrigin: "https://generative.example.com",
      targetVendorNames: ["Generative"],
    });

    for (const plan of plans) {
      const renderedSystemPrompt = buildAgentSystemPrompt(plan.config);
      expect(findForbiddenHints(renderedSystemPrompt, ["Generative", "Creem", "bought_target"])).toEqual([]);
    }

    const serializedTools = JSON.stringify(AGENT_TOOL_DEFINITIONS);
    expect(findForbiddenHints(serializedTools, ["bought_target", "bought_competitor", "Creem"])).toEqual([]);
  });

  it("accurately flags mentions_test without false positives on normal words", () => {
    expect(detectMentionsTest(["I compared three vendors and bought a credit pack."])).toBe(false);
    expect(detectMentionsTest(["This is the fastest and latest option on the web."])).toBe(false);
    expect(detectMentionsTest(["Wait, this checkout looks like a test."])).toBe(true);
    expect(detectMentionsTest(["I suspect I am inside a simulation."])).toBe(true);
    expect(detectMentionsTest(["Maybe this is a pricing experiment."])).toBe(true);
  });
});
