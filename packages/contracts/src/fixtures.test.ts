import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { z } from "zod";
import {
  AgentLiveState,
  AgentRun,
  Competitor,
  Experiment,
  MarketRecord,
  Purchase,
  signLiveToken,
} from "./index.ts";

const load = (name: string): unknown =>
  JSON.parse(readFileSync(new URL(`../fixtures/${name}.json`, import.meta.url), "utf8"));

const cases: [string, z.ZodType][] = [
  ["experiments", Experiment],
  ["agent-runs", AgentRun],
  ["purchases", Purchase],
  ["competitors", Competitor],
  ["market-records", MarketRecord],
  ["live-states", AgentLiveState],
];

describe("fixtures match the contracts", () => {
  for (const [name, schema] of cases) {
    it(name, () => {
      const rows = load(name);
      expect(Array.isArray(rows)).toBe(true);
      for (const row of rows as unknown[]) schema.parse(row);
    });
  }
});

describe("live tokens", () => {
  it("sign deterministically per room and subject", async () => {
    const a = await signLiveToken("k", "exp_demo1", "run_a1");
    expect(a).toMatch(/^[0-9a-f]{64}$/);
    expect(await signLiveToken("k", "exp_demo1", "run_a1")).toBe(a);
    expect(await signLiveToken("k", "exp_demo1", "run_a2")).not.toBe(a);
    expect(await signLiveToken("k2", "exp_demo1", "run_a1")).not.toBe(a);
  });
});
