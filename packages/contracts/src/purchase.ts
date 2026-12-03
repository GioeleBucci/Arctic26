import { z } from "zod";
import { Currency, Id, Timestamp } from "./common.ts";

/** One purchase of the mock product. Written by the mock workstream from Creem webhooks. */
export const Purchase = z.object({
  id: Id("pur"),
  experiment_id: Id("exp"),
  variant_id: Id("var"),
  /** Null when the mock cannot tie the checkout to a swarm run. */
  run_id: Id("run").nullable(),
  creem_checkout_id: z.string(),
  creem_order_id: z.string().nullable(),
  creem_customer_id: z.string().nullable(),
  amount_cents: z.number().int().nonnegative(),
  currency: Currency,
  status: z.enum(["pending", "paid", "failed", "refunded"]),
  /** True only when a signed Creem webhook confirmed the payment. */
  verified: z.boolean(),
  created_at: Timestamp,
  paid_at: Timestamp.nullable(),
  /** Units the buyer used after the purchase, for credits and usage variants. */
  units_used: z.number().int().nonnegative(),
});
export type Purchase = z.infer<typeof Purchase>;
