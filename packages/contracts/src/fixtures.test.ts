import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { z } from "zod";
import { AgentRun, Competitor, Experiment, MarketRecord, Purchase } from "./index.ts";

const load = (name: string): unknown =>
  JSON.parse(readFileSync(new URL(`../fixtures/${name}.json`, import.meta.url), "utf8"));

const cases: [string, z.ZodType][] = [
  ["experiments", Experiment],
  ["agent-runs", AgentRun],
  ["purchases", Purchase],
  ["competitors", Competitor],
  ["market-records", MarketRecord],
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
