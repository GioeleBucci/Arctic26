import { type Experiment, LIVE_PARTY, type LiveRoomInit, signLiveToken } from "@arctic/contracts";
import type { AgentLlmConfig } from "../agent/config.ts";
import type { FetchLike } from "../agent/llm.ts";
import { DEFAULT_VERDA_BASE_URL } from "./prompts.ts";
import type { PlannedAgentRun } from "./scheduler.ts";

export interface LiveReportingOptions {
  /** Origin of the realtime Worker, for example https://arctic26-realtime.<acct>.workers.dev */
  realtimeUrl: string;
  /** REALTIME_INGEST_KEY. Stays with the swarm; agents get per-run tokens only. */
  ingestKey: string;
  /** Judge model. Null turns the judge off; undefined uses the default. */
  judge?: AgentLlmConfig | null;
  verdaBaseUrl?: string;
  fetchImpl?: FetchLike;
}

/** Cheapest fast model on Verda: no reasoning, short JSON tool call. */
export function defaultJudgeModel(baseUrl = DEFAULT_VERDA_BASE_URL): AgentLlmConfig {
  return {
    model: "deepseek-4-1-flash-1017",
    base_url: baseUrl,
    temperature: 0,
    reasoning_effort: "none",
    max_tokens: 256,
    price_per_1m_in_cents: 25,
    price_per_1m_out_cents: 100,
  };
}

export function liveRoomUrl(realtimeUrl: string, experimentId: string): string {
  return `${realtimeUrl.replace(/\/+$/, "")}/parties/${LIVE_PARTY}/${encodeURIComponent(experimentId)}`;
}

/**
 * Gives every planned run its live room URL and token, then announces the room.
 * Returns false (and leaves plans untouched) when the realtime server is not configured.
 */
export async function attachLiveReporting(
  plans: PlannedAgentRun[],
  experiment: Experiment,
  vmCount: number,
  options: LiveReportingOptions | null,
): Promise<boolean> {
  if (!options?.realtimeUrl || !options.ingestKey || plans.length === 0) return false;
  const roomUrl = liveRoomUrl(options.realtimeUrl, experiment.id);
  const judge = options.judge === undefined ? defaultJudgeModel(options.verdaBaseUrl) : options.judge;

  await Promise.all(
    plans.map(async (plan) => {
      plan.config.live = {
        url: roomUrl,
        token: await signLiveToken(options.ingestKey, experiment.id, plan.runId),
        judge,
      };
    }),
  );

  const init: LiveRoomInit = {
    experiment_id: experiment.id,
    planned_runs: plans.length,
    vm_count: Math.max(1, Math.min(vmCount, plans.length)),
    variants: experiment.variants,
    started_at: new Date().toISOString(),
  };
  const fetchImpl = options.fetchImpl ?? globalThis.fetch.bind(globalThis);
  try {
    await fetchImpl(roomUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${await signLiveToken(options.ingestKey, experiment.id, "init")}`,
      },
      body: JSON.stringify({ type: "room.init", init }),
      signal: AbortSignal.timeout(8_000),
    });
  } catch {
    // Agents still publish their own states; the room fills in without init.
  }
  return true;
}

/**
 * Spreads planned runs over VM slots: slot k runs plans k, k + slots, k + 2·slots, ...
 * Only the first run in a slot keeps its launch stagger.
 */
export function groupRunsByVm(plans: PlannedAgentRun[], vmCount: number): PlannedAgentRun[][] {
  const slots = Math.max(1, Math.min(vmCount, plans.length));
  const groups: PlannedAgentRun[][] = Array.from({ length: slots }, () => []);
  plans.forEach((plan, idx) => {
    const group = groups[idx % slots];
    if (!group) return;
    if (group.length > 0) {
      delete plan.config.start_delay_ms;
    }
    group.push(plan);
  });
  return groups;
}
