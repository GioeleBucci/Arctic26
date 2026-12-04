import { product } from "../../../profiles/active.ts";
import { type ProductProfile, ProductProfile as ProductProfileSchema } from "./profile.ts";

/** The product profile selected in `profiles/active.ts`, validated once at import. */
export const ACTIVE_PRODUCT: ProductProfile = ProductProfileSchema.parse(product);

const SYMBOLS: Record<string, string> = { EUR: "€", USD: "$", GBP: "£", JPY: "¥", INR: "₹" };

/** "€" for EUR, "$" for USD; other currencies show their code followed by a space. */
export function currencySymbol(currency: string): string {
  return SYMBOLS[currency] ?? `${currency} `;
}

/** "1 image", "12 images". */
export function formatUnits(count: number, unit = ACTIVE_PRODUCT.product.unit): string {
  return `${count} ${count === 1 ? unit.singular : unit.plural}`;
}
