import { ACTIVE_PRODUCT, currencySymbol, formatUnits } from "@arctic/contracts";
import { ACTIVE_MARKET } from "@arctic/contracts/market-profile";

/**
 * Everything on screen that names the product, its unit or its currency comes from here, so the
 * dashboard follows `profiles/active.ts`. Shared by the app and the Worker; keep it free of DOM and Vite.
 */

const display = ACTIVE_PRODUCT.display;
const milli = (value: number): number => value / 1000;

export const PRODUCT_NAME = ACTIVE_PRODUCT.product.name;
export const PRODUCT_NAME_UPPER = PRODUCT_NAME.toUpperCase();
export const PRODUCT_CATEGORY_LABEL = ACTIVE_PRODUCT.product.category_label;
export const PRODUCT_SITE_URL = new URL(ACTIVE_PRODUCT.product.url).origin;
export const CURRENCY = ACTIVE_PRODUCT.product.currency;
export const CURRENCY_SYMBOL = currencySymbol(CURRENCY);
export const UNIT = ACTIVE_PRODUCT.product.unit;

/** Decimals for a price per unit: €0.068 for cheap units, $12.50 for a seat. */
export const PRICE_DECIMALS = display.price_axis.max_milli >= 1000 ? 2 : 3;

/** "€0.068" */
export function formatUnitPrice(price: number, decimals = PRICE_DECIMALS): string {
  return `${CURRENCY_SYMBOL}${price.toFixed(decimals)}`;
}

/** "€0.068/img" */
export function formatPerUnit(price: number, decimals = PRICE_DECIMALS): string {
  return `${formatUnitPrice(price, decimals)}/${UNIT.short}`;
}

/** "150 images" */
export function formatUnitCount(count: number): string {
  return formatUnits(count, UNIT);
}

const escapeRe = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Matches the target's name inside an agent's vendor string. */
export const TARGET_NAME_RE = new RegExp(escapeRe(PRODUCT_NAME), "i");

export const PRICE_AXIS = {
  minPrice: milli(display.price_axis.min_milli),
  maxPrice: milli(display.price_axis.max_milli),
  defaultCenterPrice: milli(display.price_axis.center_milli),
  defaultSpanPrice: milli(display.price_axis.span_milli),
  priceTicks: display.price_axis.ticks_milli.map(milli),
  agentCeilingBase: milli(display.price_axis.agent_ceiling_base_milli),
  agentCeilingSpread: milli(display.price_axis.agent_ceiling_spread_milli),
};

export const UNITS_AXIS = display.units_axis;
export const DEFAULT_UNITS = display.default_units;

export const START_OFFER = {
  pricePerImg: milli(display.start_offer.price_per_unit_milli),
  packImages: display.start_offer.units,
  billingMode: display.start_offer.pricing_model,
};

/** What one unit costs the seller, before Creem fees. */
export const DEFAULT_UNIT_COST = milli(display.unit_cost_milli);

/**
 * The simulated herd was tuned on LumenFrame's axes (€0.095 price span, 235 images per pack).
 * These factors stretch its constants to the active profile's axes. Both are exactly 1 for LumenFrame.
 */
export const PRICE_FACTOR = display.price_axis.span_milli / 95;
export const UNITS_FACTOR = display.units_axis.center / 235;

/** Static logos under dashboard/public, by competitor id. */
export const COMPETITOR_LOGOS: Record<string, string> = Object.fromEntries(
  ACTIVE_MARKET.competitors.flatMap((c) => (c.logo ? [[c.id, c.logo]] : [])),
);

export const IS_LUMENFRAME = ACTIVE_PRODUCT.slug === "lumenframe";
