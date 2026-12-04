import { describe, expect, it } from "vitest";
import {
  AGENTS,
  agentById,
  MAX_PROMPT_LENGTH,
  MAX_URL_LENGTH,
  REPO_URL,
  runOnYourProductPrompt,
  SKILL_PATH,
} from "../data/agents.ts";

describe("Run on your product", () => {
  const prompt = runOnYourProductPrompt();

  it("names the repository and the skill", () => {
    expect(prompt).toContain(REPO_URL);
    expect(prompt).toContain(SKILL_PATH);
  });

  it("fits every agent's prompt and URL cap", () => {
    expect(prompt.length).toBeLessThan(Math.min(1_000, MAX_PROMPT_LENGTH));
    for (const agent of AGENTS) {
      const href = agent.href(prompt);
      if (href) expect(href.length).toBeLessThan(MAX_URL_LENGTH);
    }
  });

  it("carries the whole prompt in every app link that takes one", () => {
    for (const agent of AGENTS) {
      if (agent.copiesPrompt) continue;
      const href = agent.href(prompt) ?? "";
      expect(decodeURIComponent(decodeURIComponent(href))).toContain(prompt);
    }
  });

  it("falls back to Cursor for an unknown stored choice", () => {
    expect(agentById("nope").id).toBe("cursor");
    expect(agentById("warp").copiesPrompt).toBe(true);
  });
});
