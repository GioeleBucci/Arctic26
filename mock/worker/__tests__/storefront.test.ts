import { ProductProfile, type Variant } from "@arctic/contracts";
import { describe, expect, it } from "vitest";
import example from "../../../profiles/example-transcription/product.json" with { type: "json" };
import { createGenericStorefront, storefrontFor } from "../storefront.ts";

const profile = ProductProfile.parse(example);
const storefront = createGenericStorefront(profile);
const url = "https://quillmark.example";

const variant: Variant = {
  id: "var_cred900",
  experiment_id: "exp_demo1",
  label: "Credits",
  pricing_model: "credits",
  price_cents: 900,
  currency: "USD",
  unit: "600 audio minutes",
  units_included: 600,
  billing_period: null,
  creem_product_id: null,
};

/** Same words worker.test.ts forbids on LumenFrame pages. */
const HINT_RE = /\b(test|demo|mock|simulation|experiment|variant|shadow market|arctic26)\b/i;

/** The shared stylesheet names CSS properties like mask-image; only the copy matters here. */
const withoutCss = (html: string): string => html.replace(/<style>[\s\S]*?<\/style>/, "");

describe("generic storefront", () => {
  const pages = {
    home: storefront.home("Quillmark", url, variant),
    pricing: storefront.pricing("Quillmark", variant),
    docs: storefront.docs("Quillmark", url),
    llms: storefront.llms("Quillmark", url, variant),
    success: storefront.success({
      brandName: "Quillmark",
      publicUrl: url,
      apiKey: null,
      statusMessage: "Waiting.",
    }),
  };

  it("shows the price, the units and the agent checkout", () => {
    expect(pages.home).toContain("$9.00");
    expect(pages.home).toContain("600 audio minutes");
    expect(pages.home).toContain("$0.02 per audio minute");
    expect(pages.llms).toContain(`POST ${url}/api/checkout`);
    expect(pages.llms).toContain("Example Cost (A month of support calls, 1500 audio minutes): $27.00");
  });

  it("never mentions images or LumenFrame", () => {
    for (const html of Object.values(pages)) {
      expect(withoutCss(html)).not.toMatch(/\bimages?\b|lumenframe|v1\/images/i);
    }
  });

  it("never hints a test", () => {
    for (const html of Object.values(pages)) {
      expect(withoutCss(html)).not.toMatch(HINT_RE);
    }
  });

  it("reports units under a neutral field name", () => {
    expect(storefront.includedField).toBe("units_included");
    expect(storefront.nextStep(url)).toBe(profile.storefront.delivery);
  });
});

describe("storefrontFor", () => {
  it("keeps the hand-built LumenFrame pages for the LumenFrame template", () => {
    const lumenframe = { ...profile, storefront: { ...profile.storefront, template: "lumenframe" as const } };
    expect(storefrontFor(lumenframe).includedField).toBe("images_included");
    expect(storefrontFor(profile).includedField).toBe("units_included");
  });
});
