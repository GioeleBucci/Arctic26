import { z } from "zod";
import { Id, Timestamp } from "./common.ts";

export const Competitor = z.object({
  id: Id("cmp"),
  name: z.string(),
  homepage: z.url(),
  pricing_url: z.url().nullable(),
  category: z.string(),
});
export type Competitor = z.infer<typeof Competitor>;

export const MarketRecordKind = z.enum([
  "price",
  "plan",
  "promotion",
  "launch",
  "model_release",
  "campaign",
  "virality",
  "outage",
  "news",
  "other",
]);
export type MarketRecordKind = z.infer<typeof MarketRecordKind>;

export const MarketSource = z.enum([
  "keenable_search",
  "keenable_fetch",
  "keenable_select",
  "keenable_monitor",
  "keenable_time_machine",
  "fixture",
  "manual",
]);
export type MarketSource = z.infer<typeof MarketSource>;

/** One fact about a competitor at one moment. Written by the market workstream. */
export const MarketRecord = z.object({
  id: Id("mkt"),
  competitor_id: Id("cmp"),
  /** When the fact was true in the world. The dashboard time slider uses this field. */
  observed_at: Timestamp,
  /** When we stored it. */
  captured_at: Timestamp,
  kind: MarketRecordKind,
  title: z.string(),
  summary: z.string(),
  /** Structured detail, for example the plans on a pricing page. Shape depends on kind. */
  data: z.record(z.string(), z.unknown()),
  source: MarketSource,
  source_url: z.url().nullable(),
});
export type MarketRecord = z.infer<typeof MarketRecord>;
