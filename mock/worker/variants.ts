import { Currency, Experiment, Id, PricingModel, type Variant } from "@arctic/contracts";
import { randomHex } from "./db.ts";

export const MIN_CREEM_PRICE_CENTS = 100;

export interface VariantSpecInput {
  id?: string;
  label?: string;
  pricing_model: PricingModel;
  price_cents: number;
  currency?: string;
  unit?: string;
  units_included?: number | null;
  billing_period?: "month" | "year" | null;
}

export interface GenerateExperimentRequest {
  id?: string;
  name?: string;
  seed?: number;
  assignment?: string;
  parent_experiment_id?: string | null;
  notes?: string;
  currency?: string;
  preset?: "all_models" | "low_price" | "high_volume";
  models?: PricingModel[];
  price_points_cents?: number[];
  specs?: VariantSpecInput[];
}

const ExpId = Id("exp");
const VarId = Id("var");

function formatShortPrice(priceCents: number, currency: string): string {
  const major = (priceCents / 100).toFixed(priceCents % 100 === 0 ? 0 : 2);
  return `${major} ${currency}`;
}

function defaultUnitsForModel(
  model: PricingModel,
  priceCents: number,
): {
  unit: string;
  unitsIncluded: number;
  billingPeriod: "month" | "year" | null;
} {
  switch (model) {
    case "one_time": {
      const units = Math.max(15, Math.round(priceCents / 3.2));
      return { unit: `${units} images`, unitsIncluded: units, billingPeriod: null };
    }
    case "credits": {
      const units = Math.max(40, Math.round(priceCents / 2.6));
      return { unit: `${units} images`, unitsIncluded: units, billingPeriod: null };
    }
    case "subscription": {
      const units = Math.max(100, Math.round(priceCents / 2.0));
      return { unit: "month", unitsIncluded: units, billingPeriod: "month" };
    }
    case "usage": {
      const units = Math.max(40, Math.round(priceCents / 2.5));
      return { unit: `${units} metered images`, unitsIncluded: units, billingPeriod: null };
    }
  }
}

function buildPresetSpecs(preset: "all_models" | "low_price" | "high_volume"): VariantSpecInput[] {
  if (preset === "low_price") {
    return [
      { pricing_model: "one_time", price_cents: 150, units_included: 50, unit: "50 images" },
      { pricing_model: "credits", price_cents: 290, units_included: 120, unit: "120 images" },
      { pricing_model: "usage", price_cents: 200, units_included: 90, unit: "90 metered images" },
      {
        pricing_model: "subscription",
        price_cents: 790,
        units_included: 400,
        unit: "month",
        billing_period: "month",
      },
    ];
  }

  if (preset === "high_volume") {
    return [
      { pricing_model: "credits", price_cents: 990, units_included: 450, unit: "450 images" },
      { pricing_model: "one_time", price_cents: 590, units_included: 220, unit: "220 images" },
      {
        pricing_model: "subscription",
        price_cents: 1900,
        units_included: 1200,
        unit: "month",
        billing_period: "month",
      },
      {
        pricing_model: "subscription",
        price_cents: 14900,
        units_included: 12000,
        unit: "year",
        billing_period: "year",
      },
      { pricing_model: "usage", price_cents: 500, units_included: 250, unit: "250 metered images" },
    ];
  }

  return [
    { pricing_model: "one_time", price_cents: 190, units_included: 60, unit: "60 images" },
    { pricing_model: "credits", price_cents: 390, units_included: 150, unit: "150 images" },
    { pricing_model: "usage", price_cents: 250, units_included: 100, unit: "100 metered images" },
    {
      pricing_model: "subscription",
      price_cents: 1200,
      units_included: 600,
      unit: "month",
      billing_period: "month",
    },
  ];
}

function defaultLabel(spec: {
  pricing_model: PricingModel;
  price_cents: number;
  currency: string;
  unit: string;
  units_included: number | null;
  billing_period: "month" | "year" | null;
}): string {
  const price = formatShortPrice(spec.price_cents, spec.currency);
  switch (spec.pricing_model) {
    case "credits":
      return `Credit Pack, ${spec.unit} for ${price}`;
    case "one_time":
      return `Starter Pack, ${spec.unit} for ${price}`;
    case "subscription":
      return `${spec.billing_period === "year" ? "Annual" : "Monthly"}, ${price}, ${spec.units_included ?? 0} images`;
    case "usage":
      return `Pay-As-You-Go, ${price}, ${spec.unit}`;
  }
}

function makeVariantId(model: PricingModel, priceCents: number, index: number): string {
  const shortModel =
    model === "one_time" ? "once" : model === "subscription" ? "sub" : model === "credits" ? "cred" : "use";
  return `var_${shortModel}${priceCents}n${index + 1}${randomHex(3)}`;
}

/** Builds a contract-validated Experiment with variants across any selling models and price points. */
export function buildGeneratedExperiment(raw: unknown): Experiment {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    throw new Error("Generator body must be a JSON object.");
  }

  const input = raw as GenerateExperimentRequest;
  const currency = Currency.parse((input.currency ?? "EUR").toUpperCase());
  const experimentId = input.id ? ExpId.parse(input.id) : `exp_${randomHex(6)}`;
  const parentExperimentId =
    input.parent_experiment_id === undefined || input.parent_experiment_id === null
      ? null
      : ExpId.parse(input.parent_experiment_id);
  const seed =
    typeof input.seed === "number" && Number.isInteger(input.seed)
      ? input.seed
      : Math.floor(Date.now() % 100000);

  let rawSpecs: VariantSpecInput[] = [];

  if (Array.isArray(input.specs) && input.specs.length > 0) {
    rawSpecs = input.specs;
  } else if (Array.isArray(input.models) && input.models.length > 0) {
    const models = input.models.map((m) => PricingModel.parse(m));
    const prices =
      Array.isArray(input.price_points_cents) && input.price_points_cents.length > 0
        ? input.price_points_cents
        : [190, 390, 790];

    for (const model of models) {
      for (const price of prices) {
        if (!Number.isInteger(price) || price < MIN_CREEM_PRICE_CENTS) {
          throw new Error(
            `Every price_points_cents entry must be an integer >= ${MIN_CREEM_PRICE_CENTS} (Creem minimum).`,
          );
        }
        const defaults = defaultUnitsForModel(model, price);
        rawSpecs.push({
          pricing_model: model,
          price_cents: price,
          currency,
          unit: defaults.unit,
          units_included: defaults.unitsIncluded,
          billing_period: defaults.billingPeriod,
        });
      }
    }
  } else {
    rawSpecs = buildPresetSpecs(input.preset ?? "all_models");
  }

  if (rawSpecs.length === 0) {
    throw new Error("At least one variant spec is required.");
  }
  if (rawSpecs.length > 32) {
    throw new Error("Maximum 32 variants per generated experiment.");
  }

  const variants: Variant[] = rawSpecs.map((spec, idx) => {
    const pricingModel = PricingModel.parse(spec.pricing_model);
    if (!Number.isInteger(spec.price_cents) || spec.price_cents < 1) {
      throw new Error(`Variant #${idx + 1}: price_cents must be a positive integer.`);
    }
    if (pricingModel !== "usage" && spec.price_cents < MIN_CREEM_PRICE_CENTS) {
      throw new Error(
        `Variant #${idx + 1} (${pricingModel}): Creem test mode requires price_cents >= ${MIN_CREEM_PRICE_CENTS}.`,
      );
    }

    const itemCurrency = Currency.parse((spec.currency ?? currency).toUpperCase());
    const defaults = defaultUnitsForModel(pricingModel, Math.max(spec.price_cents, MIN_CREEM_PRICE_CENTS));
    const billingPeriod =
      pricingModel === "subscription" ? (spec.billing_period ?? defaults.billingPeriod ?? "month") : null;
    const unitsIncluded = spec.units_included === undefined ? defaults.unitsIncluded : spec.units_included;
    const unit = spec.unit?.trim() || defaults.unit;
    const id = spec.id ? VarId.parse(spec.id) : makeVariantId(pricingModel, spec.price_cents, idx);
    const label =
      spec.label?.trim() ||
      defaultLabel({
        pricing_model: pricingModel,
        price_cents: spec.price_cents,
        currency: itemCurrency,
        unit,
        units_included: unitsIncluded,
        billing_period: billingPeriod,
      });

    return {
      id,
      experiment_id: experimentId,
      label,
      pricing_model: pricingModel,
      price_cents: spec.price_cents,
      currency: itemCurrency,
      unit,
      units_included: unitsIncluded,
      billing_period: billingPeriod,
      creem_product_id: null,
    };
  });

  return Experiment.parse({
    id: experimentId,
    name: input.name?.trim() || `Swarm pricing grid (${variants.length} variants)`,
    status: "running",
    created_at: new Date().toISOString(),
    seed,
    assignment: input.assignment?.trim() || "uniform_random",
    variants,
    parent_experiment_id: parentExperimentId,
    notes:
      input.notes?.trim() || "Dynamically generated swarm experiment synced to Creem test-mode products.",
  });
}
