import { market } from "../../../profiles/active-market.ts";
import { type MarketProfile, MarketProfile as MarketProfileSchema } from "./profile.ts";

/**
 * Competitors of the active product, from `profiles/active-market.ts`. Only `market/` and `dashboard/`
 * import this entry (`@arctic/contracts/market-profile`); `scripts/check-boundaries.sh` keeps the swarm out.
 */
export const ACTIVE_MARKET: MarketProfile = MarketProfileSchema.parse(market);
