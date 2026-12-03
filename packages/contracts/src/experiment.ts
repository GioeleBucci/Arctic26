import { z } from "zod";
import { Currency, Id, Timestamp } from "./common.ts";

export const PricingModel = z.enum(["one_time", "subscription", "credits", "usage"]);
export type PricingModel = z.infer<typeof PricingModel>;

/** One price point under test. Its price is set before any agent sees it and never changes during a run. */
export const Variant = z.object({
  id: Id("var"),
  experiment_id: Id("exp"),
  label: z.string(),
  pricing_model: PricingModel,
  price_cents: z.number().int().nonnegative(),
  currency: Currency,
  /** The unit the price buys, for example "image" or "1,000 credits". */
  unit: z.string(),
  units_included: z.number().int().nonnegative().nullable(),
  billing_period: z.enum(["month", "year"]).nullable(),
  /** Null until the mock workstream has created the Creem test product. */
  creem_product_id: z.string().nullable(),
});
export type Variant = z.infer<typeof Variant>;

export const Experiment = z.object({
  id: Id("exp"),
  name: z.string(),
  status: z.enum(["draft", "running", "done"]),
  created_at: Timestamp,
  seed: z.number().int(),
  /** How agents are spread over the variants, for example "uniform_random". */
  assignment: z.string(),
  variants: z.array(Variant).min(1),
  /** The experiment whose results set these prices, if any. */
  parent_experiment_id: Id("exp").nullable(),
  notes: z.string(),
});
export type Experiment = z.infer<typeof Experiment>;
