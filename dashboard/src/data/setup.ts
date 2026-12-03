import type { SwarmPersonaSummary } from "./swarmClient.ts";

/** A seller that uses Calibre. Only `live` companies have a mock product, Creem products and a market map. */
export interface CompanyOption {
  id: string;
  name: string;
  niche: string;
  live: boolean;
  note: string;
}

export const COMPANIES: CompanyOption[] = [
  {
    id: "lumenframe",
    name: "LumenFrame",
    niche: "AI image generation API",
    live: true,
    note: "Live product, Creem test checkout and Keenable competitor map.",
  },
  {
    id: "keenable",
    name: "Keenable",
    niche: "Web search API for agents",
    live: false,
    note: "Preview. Keenable would map this niche's competitors and buyers before a run.",
  },
  {
    id: "custom",
    name: "Your company",
    niche: "Any niche, via Keenable",
    live: false,
    note: "Preview. Paste a product URL and Keenable builds the market and the personas.",
  },
];

export interface BuyerPersona {
  persona_id: string;
  persona_label: string;
  short: string;
  budget_cents: number;
  currency: string;
  policy: string;
}

export const MIXED_PERSONA_ID = "mixed";

/**
 * Mirrors the swarm's persona list so the setup renders when the swarm worker is offline.
 * The swarm preflight overrides labels and budgets when it answers.
 */
const LOCAL_PERSONAS: BuyerPersona[] = [
  {
    persona_id: "indie_dev",
    persona_label: "Solo developer building one landing page",
    short: "Solo developer",
    budget_cents: 2000,
    currency: "EUR",
    policy: "Pays out of pocket. Avoids monthly plans.",
  },
  {
    persona_id: "startup_founder",
    persona_label: "Seed-stage founder preparing a product launch",
    short: "Startup founder",
    budget_cents: 3500,
    currency: "EUR",
    policy: "Wants fast setup and predictable spend.",
  },
  {
    persona_id: "agency_designer",
    persona_label: "Design studio lead delivering client assets",
    short: "Design studio",
    budget_cents: 8000,
    currency: "EUR",
    policy: "Needs volume quotas and clean terms.",
  },
  {
    persona_id: "bootstrapped_maker",
    persona_label: "Bootstrapped creator on a tight budget",
    short: "Bootstrapped maker",
    budget_cents: 1200,
    currency: "EUR",
    policy: "Picks the cheapest fit. Prefers small packs.",
  },
  {
    persona_id: "growth_marketer",
    persona_label: "Marketing lead running seasonal campaigns",
    short: "Growth marketer",
    budget_cents: 5000,
    currency: "EUR",
    policy: "Compares per-unit cost before committing.",
  },
];

export function resolvePersonas(remote: SwarmPersonaSummary[] | undefined): BuyerPersona[] {
  if (!remote || remote.length === 0) return LOCAL_PERSONAS;
  return remote.map((r) => {
    const local = LOCAL_PERSONAS.find((p) => p.persona_id === r.persona_id);
    return {
      persona_id: r.persona_id,
      persona_label: r.persona_label,
      short: local?.short ?? r.persona_label,
      budget_cents: r.budget_cents,
      currency: r.currency,
      policy: local?.policy ?? "",
    };
  });
}

export function formatBudget(cents: number, currency: string): string {
  const symbol = currency === "EUR" ? "€" : currency === "USD" ? "$" : `${currency} `;
  return `${symbol}${Math.round(cents / 100)}`;
}
