// Competitors of the active product. Kept apart from active.ts so the swarm never imports them.
// Must point at the same folder as active.ts; packages/contracts/src/profile.test.ts checks it.
import market from "./lumenframe/market.json" with { type: "json" };

export { market };
