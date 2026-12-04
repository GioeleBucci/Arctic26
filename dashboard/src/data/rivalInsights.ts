import type { AgentLiveState, MarketRecord, MarketRecordKind } from "@arctic/contracts";
import { isPaymentProvider, matchCompetitorId } from "./liveAggregate.ts";
import type { ResolvedCompetitor } from "./marketField.ts";

export interface RivalFact {
  kind: MarketRecordKind;
  label: string;
  title: string;
  summary: string;
  observedAt: string;
  url: string | null;
  fromKeenable: boolean;
}

/** One rival in the calibration popup: its price, its share of the agents, and why they chose it. */
export interface RivalInsight {
  id: string;
  name: string;
  logoSrc?: string;
  pricePerImg: number;
  sharePct: number;
  /** Latest facts from the Keenable market history, newest first. */
  facts: RivalFact[];
  /** What agents leaning toward this rival said, most common first. */
  reasons: string[];
  agents: number;
}

const KIND_LABEL: Record<MarketRecordKind, string> = {
  price: "PRICE",
  plan: "PLAN",
  promotion: "SALE",
  launch: "LAUNCH",
  model_release: "NEW MODEL",
  campaign: "CAMPAIGN",
  virality: "VIRAL",
  outage: "OUTAGE",
  news: "NEWS",
  other: "NOTE",
};

/** A plain price or plan-page snapshot says what a rival costs, not why agents picked it. */
const UNEXPLAINING_KINDS = new Set<MarketRecordKind>(["price", "plan"]);

/** Facts that explain a buying decision come first: a sale or an exclusive model beats a launch post. */
const KIND_WEIGHT: Partial<Record<MarketRecordKind, number>> = {
  promotion: 3,
  model_release: 3,
  launch: 2,
  price: 2,
  virality: 1,
  campaign: 1,
};

export function buildRivalInsights(input: {
  competitors: ResolvedCompetitor[];
  shares: Record<string, number>;
  records: MarketRecord[];
  agents: AgentLiveState[];
  max?: number;
}): RivalInsight[] {
  const max = input.max ?? 7;
  const reasonsBy = new Map<string, Map<string, number>>();
  const agentsBy = new Map<string, number>();
  for (const a of input.agents) {
    const vendor = a.chosen_vendor ?? a.inclination.vendor;
    if (!vendor || isPaymentProvider(vendor) || a.inclination.is_target) continue;
    const id = matchCompetitorId(vendor, input.competitors);
    if (!id) continue;
    agentsBy.set(id, (agentsBy.get(id) ?? 0) + 1);
    const counts = reasonsBy.get(id) ?? new Map<string, number>();
    for (const r of a.reasons ?? []) counts.set(r, (counts.get(r) ?? 0) + 1);
    reasonsBy.set(id, counts);
  }

  return input.competitors
    .filter((c) => (input.shares[c.id] ?? 0) > 0)
    .sort((a, b) => (input.shares[b.id] ?? 0) - (input.shares[a.id] ?? 0) || a.name.localeCompare(b.name))
    .slice(0, max)
    .map((c) => {
      const facts = input.records
        .filter((r) => r.competitor_id === c.id && !UNEXPLAINING_KINDS.has(r.kind))
        .sort(
          (a, b) =>
            (KIND_WEIGHT[b.kind] ?? 0) - (KIND_WEIGHT[a.kind] ?? 0) ||
            b.observed_at.localeCompare(a.observed_at),
        )
        .slice(0, 3)
        .map((r) => ({
          kind: r.kind,
          label: KIND_LABEL[r.kind],
          title: r.title,
          summary: r.summary,
          observedAt: r.observed_at,
          url: r.source_url,
          fromKeenable: r.source.startsWith("keenable"),
        }));
      const reasons = [...(reasonsBy.get(c.id)?.entries() ?? [])]
        .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
        .slice(0, 4)
        .map(([r]) => r);
      return {
        id: c.id,
        name: c.name,
        logoSrc: c.logoSrc,
        pricePerImg: c.currentPricePerImg,
        sharePct: input.shares[c.id] ?? 0,
        facts,
        reasons,
        agents: agentsBy.get(c.id) ?? 0,
      };
    });
}
