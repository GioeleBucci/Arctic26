import {
  ActiveSitePrice,
  type AgentRun,
  type ApplyPriceRequest,
  ApplyPriceResponse,
  type Experiment,
  PricingAgentDecisionResponse,
} from "@arctic/contracts";
import type { KeenableEnrichResponse } from "./marketSnapshot.ts";

export interface PricingDecisionRequestPayload {
  experiment?: Experiment | null;
  runs?: AgentRun[];
  keenable_enrich?: KeenableEnrichResponse | null;
  unit_cost_eur?: number | null;
  auto_apply?: boolean;
  creem_strategy?: "auto" | "patch_existing" | "create_new";
}

/** Reads LumenFrame's live active pricing configuration & Creem test-mode products. */
export async function fetchActiveSitePrice(): Promise<ActiveSitePrice> {
  const res = await fetch("/api/pricing-agent/active-price", {
    headers: { Accept: "application/json" },
  });
  const text = await res.text();
  const parsed = text ? (JSON.parse(text) as Record<string, unknown>) : {};
  if (!res.ok) {
    const msg = typeof parsed.message === "string" ? parsed.message : `Active price HTTP ${res.status}`;
    throw new Error(msg);
  }
  return ActiveSitePrice.parse(parsed);
}

/** Runs DeepSeek on Verda against the active Creem price, swarm runs, and Keenable insights. */
export async function requestPricingDecision(
  payload: PricingDecisionRequestPayload,
): Promise<PricingAgentDecisionResponse> {
  const res = await fetch("/api/pricing-agent/decide", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    body: JSON.stringify(payload),
  });
  const text = await res.text();
  const parsed = text ? (JSON.parse(text) as Record<string, unknown>) : {};
  if (!res.ok) {
    const msg = typeof parsed.message === "string" ? parsed.message : `Pricing agent HTTP ${res.status}`;
    throw new Error(msg);
  }
  return PricingAgentDecisionResponse.parse(parsed);
}

/** Pushes a pricing configuration change live to Creem test mode and LumenFrame. */
export async function applyRecommendedPrice(payload: ApplyPriceRequest): Promise<ApplyPriceResponse> {
  const res = await fetch("/api/pricing-agent/apply", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    body: JSON.stringify(payload),
  });
  const text = await res.text();
  const parsed = text ? (JSON.parse(text) as Record<string, unknown>) : {};
  if (!res.ok) {
    const msg = typeof parsed.message === "string" ? parsed.message : `Apply price HTTP ${res.status}`;
    throw new Error(msg);
  }
  return ApplyPriceResponse.parse(parsed);
}
