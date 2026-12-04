import { z } from "zod";
import { Currency, Id } from "./common.ts";
import { PricingModel } from "./experiment.ts";
import { Competitor } from "./market.ts";

/**
 * A product profile describes the product a swarm benchmarks. It is the one boundary a fork edits:
 * `profiles/<slug>/product.json` and `profiles/<slug>/market.json`, selected in `profiles/active.ts`.
 * The guide is `.cursor/skills/run-on-your-product/SKILL.md`.
 */

/** What one unit of the product is called, for example image / images / img, or seat / seats / seat. */
export const ProductUnit = z.object({
  singular: z.string().min(1),
  plural: z.string().min(1),
  /** Short label for tight spots such as map axes and price tags: "€0.068/img". */
  short: z.string().min(1).max(8),
});
export type ProductUnit = z.infer<typeof ProductUnit>;

/** A buyer brief. The agent works for this person and spends within this cap. */
export const BuyerPersona = z.object({
  persona_id: z.string().regex(/^[a-z0-9_]+$/),
  persona_label: z.string().min(1),
  budget_cents: z.number().int().nonnegative(),
  currency: Currency,
  buyer_name: z.string().min(1),
  email_local_prefix: z.string().regex(/^[a-z0-9._-]+$/),
  /** Use a reserved `.example` domain so no real inbox receives checkout mail. */
  email_domain: z.string().min(3),
  spend_policy: z.string().min(1),
});
export type BuyerPersona = z.infer<typeof BuyerPersona>;

/** One fixed-price offer to test. Same fields as `Variant`, before an experiment gives it an id. */
export const OfferVariant = z.object({
  id: Id("var").optional(),
  label: z.string().min(1),
  pricing_model: PricingModel,
  price_cents: z.number().int().positive(),
  currency: Currency,
  unit: z.string().min(1),
  units_included: z.number().int().positive().nullable(),
  billing_period: z.enum(["month", "year"]).nullable(),
  creem_product_id: z.string().nullable().optional(),
});
export type OfferVariant = z.infer<typeof OfferVariant>;

/**
 * Prices on the dashboard map are in milli units: 1/1000 of the major currency unit, so 68 is €0.068.
 * The axis spans price per unit (x) against units per pack or plan (y).
 */
export const DisplayProfile = z.object({
  price_axis: z.object({
    min_milli: z.number().int().nonnegative(),
    max_milli: z.number().int().positive(),
    center_milli: z.number().int().positive(),
    span_milli: z.number().int().positive(),
    ticks_milli: z.array(z.number().int().positive()).min(2),
    /** Price per unit the simulated herd still accepts: base plus up to `spread` for the most tolerant agent. */
    agent_ceiling_base_milli: z.number().int().positive(),
    agent_ceiling_spread_milli: z.number().int().positive(),
  }),
  units_axis: z.object({
    center: z.number().int().positive(),
    span: z.number().int().positive(),
    max: z.number().int().positive(),
  }),
  /** Where the offer marker starts before any run. */
  start_offer: z.object({
    pricing_model: PricingModel,
    price_per_unit_milli: z.number().int().positive(),
    units: z.number().int().positive(),
  }),
  /** Units per pack or plan the map uses when the user switches pricing model. */
  default_units: z.object({
    credits: z.number().int().positive(),
    usage: z.number().int().positive(),
    one_time: z.number().int().positive(),
    subscription: z.number().int().positive(),
  }),
  /** What one unit costs the seller to serve, before Creem fees. */
  unit_cost_milli: z.number().int().nonnegative(),
});
export type DisplayProfile = z.infer<typeof DisplayProfile>;

export const StorefrontProfile = z.object({
  /** `lumenframe` keeps the hand-built LumenFrame pages; `generic` renders pages from this profile. */
  template: z.enum(["lumenframe", "generic"]),
  headline: z.string().min(1),
  subheadline: z.string().min(1),
  features: z.array(z.object({ title: z.string().min(1), body: z.string().min(1) })).min(1),
  /** Typical jobs and how many units each needs. The pricing page turns them into cost examples. */
  use_cases: z.array(z.object({ title: z.string().min(1), units: z.number().int().positive() })).min(1),
  faq: z.array(z.object({ question: z.string().min(1), answer: z.string().min(1) })),
  /** What the buyer receives once paid, in one sentence. */
  delivery: z.string().min(1),
});
export type StorefrontProfile = z.infer<typeof StorefrontProfile>;

export const ProductProfile = z.object({
  slug: z.string().regex(/^[a-z0-9-]+$/),
  product: z.object({
    name: z.string().min(1),
    /** Public origin of the storefront the agents shop at (the deployed `mock/` Worker). */
    url: z.url(),
    /** Machine category shared with the market profile, for example `image_generation`. */
    category: z.string().regex(/^[a-z0-9_]+$/),
    /** Plain category for prompts and copy, for example "AI image generation API". */
    category_label: z.string().min(1),
    summary: z.string().min(1),
    currency: Currency,
    unit: ProductUnit,
  }),
  /**
   * The organic search result that lists the storefront when an agent's own query matches the category.
   * It never reaches a prompt. It must read like any other search result.
   */
  search_listing: z.object({
    title: z.string().min(1),
    snippet: z.string().min(1),
    intent_keywords: z.array(z.string().min(1)).min(1),
  }),
  buyers: z.object({
    /** Paraphrases of the master prompt. Never name the product or say test, simulation or experiment. */
    master_prompts: z.array(z.string().min(1)).min(1),
    personas: z.array(BuyerPersona).min(1),
    missions: z.array(z.string().min(1)).min(1),
  }),
  offer: z.object({
    variants: z.array(OfferVariant).min(1),
    /** Optional URL that receives the winning price as JSON when a run is confirmed. */
    price_hook_url: z.url().nullable().default(null),
  }),
  storefront: StorefrontProfile,
  display: DisplayProfile,
});
export type ProductProfile = z.infer<typeof ProductProfile>;

/** A competitor as the profile lists it. `logo` is a path under `dashboard/public`. */
export const ProfileCompetitor = Competitor.extend({
  logo: z.string().startsWith("/").nullable().default(null),
});
export type ProfileCompetitor = z.infer<typeof ProfileCompetitor>;

/**
 * The competitor side of a profile. Only `market/` and `dashboard/` read it. It never reaches the swarm.
 */
export const MarketProfile = z.object({
  category: z.string().regex(/^[a-z0-9_]+$/),
  competitors: z.array(ProfileCompetitor).min(1),
  /** Keenable Search queries for launches, price changes and news about the competitors. */
  search_queries: z.array(z.string().min(1)),
  /** Keenable Fetch prompt for a pricing page when no API key allows a typed schema. */
  pricing_prompt: z.string().min(1),
  /** Keenable Search query that finds a new vendor's pricing page; `{name}` is the vendor name. */
  discovery_query: z.string().includes("{name}"),
  /** Lowercase tokens that mark the target itself in agent answers, so it never counts as a rival. */
  target_tokens: z.array(z.string().min(1)).min(1),
});
export type MarketProfile = z.infer<typeof MarketProfile>;
