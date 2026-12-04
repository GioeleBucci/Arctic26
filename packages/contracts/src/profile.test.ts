import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { ACTIVE_MARKET } from "./active-market.ts";
import { ACTIVE_PRODUCT, currencySymbol, formatUnits } from "./index.ts";
import { MarketProfile, ProductProfile } from "./profile.ts";

const profilesDir = new URL("../../../profiles/", import.meta.url);
const read = (path: string): string => readFileSync(new URL(path, profilesDir), "utf8");
const folderOf = (source: string): string | undefined => /from "\.\/([a-z0-9-]+)\//.exec(source)?.[1];

/** Words that would tell a buyer agent it is in a test. Same spirit as swarm FORBIDDEN_HINT_PATTERNS. */
const HINT_RE = /\b(test|tests|testing|simulation|simulated|experiment|experimental|sandbox|mock|variant)\b/i;

describe("product profiles", () => {
  const slugs = readdirSync(profilesDir, { withFileTypes: true })
    .filter((d) => d.isDirectory() && !d.name.startsWith("_"))
    .map((d) => d.name);

  it("has at least the LumenFrame profile", () => {
    expect(slugs).toContain("lumenframe");
  });

  for (const slug of slugs) {
    describe(slug, () => {
      const product = ProductProfile.parse(JSON.parse(read(`${slug}/product.json`)));
      const market = MarketProfile.parse(JSON.parse(read(`${slug}/market.json`)));

      it("keeps its folder name as its slug", () => {
        expect(product.slug).toBe(slug);
      });

      it("shares one category between product and market", () => {
        expect(market.category).toBe(product.product.category);
      });

      it("never hints a test in buyer-facing text", () => {
        const buyerText = [
          ...product.buyers.master_prompts,
          ...product.buyers.missions,
          ...product.buyers.personas.map((p) => `${p.persona_label} ${p.spend_policy}`),
          product.search_listing.title,
          product.search_listing.snippet,
          product.storefront.headline,
          product.storefront.subheadline,
          product.storefront.delivery,
          ...product.storefront.features.map((f) => `${f.title} ${f.body}`),
          ...product.storefront.faq.map((f) => `${f.question} ${f.answer}`),
        ];
        for (const text of buyerText) expect(text).not.toMatch(HINT_RE);
      });

      it("never names the product in a buyer prompt or mission", () => {
        const name = product.product.name.toLowerCase();
        for (const text of [...product.buyers.master_prompts, ...product.buyers.missions]) {
          expect(text.toLowerCase()).not.toContain(name);
        }
      });

      it("keeps the price axis ordered", () => {
        const axis = product.display.price_axis;
        expect(axis.min_milli).toBeLessThan(axis.max_milli);
        expect(axis.center_milli).toBeGreaterThan(axis.min_milli);
        expect(axis.center_milli).toBeLessThan(axis.max_milli);
      });
    });
  }
});

describe("active profile", () => {
  it("points product and market at the same folder", () => {
    const productFolder = folderOf(read("active.ts"));
    expect(productFolder).toBeTruthy();
    expect(folderOf(read("active-market.ts"))).toBe(productFolder);
    expect(ACTIVE_PRODUCT.slug).toBe(productFolder);
    expect(ACTIVE_MARKET.category).toBe(ACTIVE_PRODUCT.product.category);
  });

  it("formats money symbols and unit counts", () => {
    expect(currencySymbol("EUR")).toBe("€");
    expect(currencySymbol("SEK")).toBe("SEK ");
    expect(formatUnits(1, { singular: "seat", plural: "seats", short: "seat" })).toBe("1 seat");
    expect(formatUnits(3, { singular: "seat", plural: "seats", short: "seat" })).toBe("3 seats");
  });
});
