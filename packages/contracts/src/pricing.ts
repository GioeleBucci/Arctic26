import { z } from "zod";
import { Currency, Id, Timestamp } from "./common.ts";
import { PricingModel, Variant } from "./experiment.ts";

/** Summary of a Creem test-mode product returned by GET /v1/products/search or GET /v1/products/{id}. */
export const CreemProductSummary = z.object({
  id: z.string().min(1),
  name: z.string(),
  price_cents: z.number().int().nonnegative(),
  currency: Currency,
  billing_type: z.string(),
  billing_period: z.string().nullable(),
  status: z.string().nullable(),
  description: z.string().nullable(),
});
export type CreemProductSummary = z.infer<typeof CreemProductSummary>;

export const CreemSyncAction = z.enum(["patched", "created", "offline_fallback"]);
export type CreemSyncAction = z.infer<typeof CreemSyncAction>;

/** One persisted pricing configuration change applied to LumenFrame and Creem test mode. */
export const PricingChangeRecord = z.object({
  id: Id("chg"),
  previous_variant_id: Id("var").nullable(),
  new_variant_id: Id("var"),
  previous_price_cents: z.number().int().nonnegative().nullable(),
  new_price_cents: z.number().int().nonnegative(),
  previous_pricing_model: PricingModel.nullable(),
  new_pricing_model: PricingModel,
  previous_creem_product_id: z.string().nullable(),
  new_creem_product_id: z.string().nullable(),
  creem_action: CreemSyncAction,
  updated_by: z.string(),
  rationale: z.string(),
  applied_at: Timestamp,
});
export type PricingChangeRecord = z.infer<typeof PricingChangeRecord>;

/** Current live pricing configuration on LumenFrame (mock/) plus live Creem test-store state. */
export const ActiveSitePrice = z.object({
  site: z.string(),
  site_url: z.string(),
  active_experiment_id: Id("exp"),
  active_variant: Variant,
  creem_mode: z.literal("test"),
  creem_configured: z.boolean(),
  creem_active_product: CreemProductSummary.nullable(),
  creem_products: z.array(CreemProductSummary),
  creem_error: z.string().nullable(),
  updated_at: Timestamp.nullable(),
  updated_by: z.string().nullable(),
  decision_rationale: z.string().nullable(),
  available_variants: z.array(Variant),
  history: z.array(PricingChangeRecord),
});
export type ActiveSitePrice = z.infer<typeof ActiveSitePrice>;

/** Payload accepted by POST /api/internal/creem/apply-price on mock/ to switch the live price. */
export const ApplyPriceRequest = z.object({
  pricing_model: PricingModel,
  /** Total checkout price in integer minor units (cents). Creem requires >= 100. */
  price_cents: z.number().int().min(100),
  currency: Currency.default("EUR"),
  /** Image quota included in the pack, subscription period, or metered bundle. */
  units_included: z.number().int().positive(),
  unit: z.string().min(1).max(80).optional(),
  billing_period: z.enum(["month", "year"]).nullable().optional(),
  label: z.string().min(1).max(160).optional(),
  rationale: z.string().min(1).max(1200),
  updated_by: z.string().min(1).max(120).default("pricing-agent"),
  experiment_id: Id("exp").nullable().optional(),
  creem_strategy: z.enum(["auto", "patch_existing", "create_new"]).default("auto"),
  /**
   * True when Calibre set the price from a swarm run. The site then shows it as a dynamic price.
   * A price set by hand (the site's /admin page) is not dynamic.
   */
  dynamic: z.boolean().default(false),
});
export type ApplyPriceRequest = z.infer<typeof ApplyPriceRequest>;

/** Response returned by POST /api/internal/creem/apply-price after updating Creem and LumenFrame. */
export const ApplyPriceResponse = z.object({
  ok: z.literal(true),
  history_id: Id("chg"),
  previous_variant: Variant.nullable(),
  active_variant: Variant,
  creem_mode: z.literal("test"),
  creem_action: CreemSyncAction,
  creem_product: CreemProductSummary.nullable(),
  site_url: z.string(),
  updated_at: Timestamp,
});
export type ApplyPriceResponse = z.infer<typeof ApplyPriceResponse>;

/** Structured diff item produced by the post-run pricing decision agent. */
export const PricingConfigChange = z.object({
  field: z.string(),
  from: z.string(),
  to: z.string(),
  reason: z.string(),
});
export type PricingConfigChange = z.infer<typeof PricingConfigChange>;

/** Structured pricing recommendation returned by DeepSeek on Verda. */
export const PricingAgentRecommendation = z.object({
  action: z.enum(["keep", "update"]),
  confidence: z.enum(["high", "medium", "low"]),
  summary: z.string(),
  reasoning: z.array(z.string()).min(1),
  expected_impact: z.string(),
  config_changes: z.array(PricingConfigChange),
  recommended_pricing: z.object({
    pricing_model: PricingModel,
    price_cents: z.number().int().min(100),
    currency: Currency,
    units_included: z.number().int().positive(),
    unit: z.string().min(1),
    billing_period: z.enum(["month", "year"]).nullable(),
    label: z.string().min(1),
  }),
});
export type PricingAgentRecommendation = z.infer<typeof PricingAgentRecommendation>;

/** One tool invocation executed by the pricing decision agent against the Creem hooks. */
export const PricingAgentToolStep = z.object({
  step: z.number().int().positive(),
  tool: z.string(),
  status: z.enum(["ok", "error"]),
  summary: z.string(),
  timestamp: Timestamp,
});
export type PricingAgentToolStep = z.infer<typeof PricingAgentToolStep>;

/** Full response from POST /api/pricing-agent/decide on dashboard/. */
export const PricingAgentDecisionResponse = z.object({
  ok: z.literal(true),
  model_used: z.string(),
  tokens_in: z.number().int().nonnegative(),
  tokens_out: z.number().int().nonnegative(),
  active_price_before: ActiveSitePrice,
  decision: PricingAgentRecommendation,
  tool_trace: z.array(PricingAgentToolStep),
  applied: ApplyPriceResponse.nullable(),
  decided_at: Timestamp,
});
export type PricingAgentDecisionResponse = z.infer<typeof PricingAgentDecisionResponse>;
