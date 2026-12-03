/**
 * Deterministic PRNG (mulberry32) and strict contract ID helpers.
 * Every random step in an experiment replays identically from Experiment.seed.
 */

export interface SeededPrng {
  nextFloat(): number;
  nextInt(maxExclusive: number): number;
  pick<T>(items: readonly T[]): T;
  nextAlnum(length: number): string;
}

const ALNUM_CHARS = "0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ";

export function createPrng(seed: number): SeededPrng {
  let state = seed >>> 0;

  const nextFloat = (): number => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };

  const nextInt = (maxExclusive: number): number => {
    if (!Number.isInteger(maxExclusive) || maxExclusive <= 0) {
      throw new Error(`nextInt requires a positive integer maxExclusive; received ${String(maxExclusive)}.`);
    }
    return Math.floor(nextFloat() * maxExclusive);
  };

  const pick = <T>(items: readonly T[]): T => {
    if (items.length === 0) {
      throw new Error("Cannot pick from an empty array.");
    }
    const chosen = items[nextInt(items.length)];
    if (chosen === undefined) {
      throw new Error("PRNG index out of bounds.");
    }
    return chosen;
  };

  const nextAlnum = (length: number): string => {
    if (!Number.isInteger(length) || length <= 0) {
      throw new Error(`nextAlnum requires a positive integer length; received ${String(length)}.`);
    }
    let out = "";
    for (let i = 0; i < length; i += 1) {
      out += ALNUM_CHARS[nextInt(ALNUM_CHARS.length)] ?? "0";
    }
    return out;
  };

  return { nextFloat, nextInt, pick, nextAlnum };
}

export type SwarmIdPrefix = "exp" | "var" | "run";

export function makeContractId(prefix: SwarmIdPrefix, rawSuffix: string): string {
  const cleanSuffix = rawSuffix.replace(/[^A-Za-z0-9]/g, "");
  if (!cleanSuffix) {
    throw new Error(`Cannot build ${prefix} ID from empty alphanumeric suffix '${rawSuffix}'.`);
  }
  return `${prefix}_${cleanSuffix}`;
}
