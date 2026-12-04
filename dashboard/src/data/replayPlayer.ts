import type { AgentLiveState, LiveRoomInit, Outcome, Purchase, Variant } from "@arctic/contracts";
import { estimateRun, type FinishedRunRow, type RunEstimate } from "./runEstimate.ts";

export type ReplaySourceKind = "realtime" | "reconstructed" | "client";

export interface ReplayTimelineEvent {
  /** Milliseconds from the start of the recording (t = 0). */
  offset_ms: number;
  state: AgentLiveState;
}

export interface ReplaySummary {
  final_price_per_img: number | null;
  final_pack_images: number | null;
  final_cut_pct: number;
  final_margin_pct: number;
  total_agents: number;
  finished_runs: number;
  verified_orders: number;
  verified_revenue_cents: number;
  source: ReplaySourceKind;
}

export interface RunRecording {
  version: 1;
  id: string;
  experiment_id: string;
  title: string;
  created_at: string;
  started_at: string;
  duration_ms: number;
  unit_cost_eur: number;
  data_mode: "market" | "mock";
  agent_target: number;
  init: LiveRoomInit | null;
  variants: Variant[];
  purchases: Purchase[];
  events: ReplayTimelineEvent[];
  summary: ReplaySummary;
}

export interface ReplayListItem {
  id: string;
  experiment_id: string;
  title: string;
  agent_target: number;
  unit_cost_eur: number;
  data_mode: "market" | "mock";
  duration_ms: number;
  event_count: number;
  summary: ReplaySummary;
  /** Set when someone named the run; the picker falls back to its date. */
  custom_name?: string | null;
  created_at: string;
}

export interface ReplayExperimentOption {
  id: string;
  name: string;
  status: string;
  expected_runs: number;
  saved_runs: number;
  created_at: string;
}

export interface ReplayFrame {
  playheadMs: number;
  durationMs: number;
  init: LiveRoomInit | null;
  agents: AgentLiveState[];
  purchases: Purchase[];
  estimate: RunEstimate | null;
  appliedEvents: number;
  totalEvents: number;
  completedRunMarkers: Array<{ runId: string; offsetMs: number }>;
}

function isTerminalOutcome(outcome: Outcome | null | undefined): outcome is Outcome {
  return (
    outcome === "bought_target" ||
    outcome === "bought_competitor" ||
    outcome === "built_it_myself" ||
    outcome === "gave_up" ||
    outcome === "error"
  );
}

/**
 * Pure, deterministic evaluator: replays all events and Creem purchases up to `playheadMs`
 * and computes the exact backend-identical `RunEstimate` at that instant.
 */
export function evaluateReplayAt(recording: RunRecording, rawPlayheadMs: number): ReplayFrame {
  const durationMs = Math.max(0, recording.duration_ms);
  const playheadMs = Math.max(0, Math.min(durationMs, rawPlayheadMs));

  const agentMap = new Map<string, AgentLiveState>();
  const completedOffsetsByRun = new Map<string, number>();
  let appliedEvents = 0;

  for (const ev of recording.events) {
    if (isTerminalOutcome(ev.state.outcome) && !completedOffsetsByRun.has(ev.state.run_id)) {
      completedOffsetsByRun.set(ev.state.run_id, ev.offset_ms);
    }
    if (ev.offset_ms > playheadMs) continue;
    appliedEvents += 1;
    const prev = agentMap.get(ev.state.run_id);
    if (!prev || prev.seq <= ev.state.seq) {
      agentMap.set(ev.state.run_id, ev.state);
    }
  }

  const agents = [...agentMap.values()];
  const startMs = Date.parse(recording.started_at);
  const cutoffMs = Number.isFinite(startMs) ? startMs + playheadMs : Number.POSITIVE_INFINITY;

  // Include purchases whose paid_at/created_at is at or before playheadMs, or whose run has finished by playheadMs.
  const finishedRunIds = new Set(agents.filter((a) => isTerminalOutcome(a.outcome)).map((a) => a.run_id));
  const visiblePurchases = recording.purchases.filter((p) => {
    if (p.run_id && finishedRunIds.has(p.run_id)) return true;
    const ts = Date.parse(p.paid_at ?? p.created_at);
    if (!Number.isFinite(ts)) return playheadMs >= durationMs;
    return ts <= cutoffMs;
  });

  const finishedRuns: FinishedRunRow[] = [];
  for (const a of agents) {
    if (!isTerminalOutcome(a.outcome)) continue;
    finishedRuns.push({
      run_id: a.run_id,
      variant_id: a.variant_id,
      outcome: a.outcome,
      tokens: a.tokens_used ?? 0,
    });
  }

  const plannedRuns = recording.init?.planned_runs || recording.agent_target || Math.max(agents.length, 1);
  const variants = recording.variants.length > 0 ? recording.variants : (recording.init?.variants ?? []);

  const estimate =
    variants.length > 0
      ? estimateRun({
          plannedRuns,
          experimentDone: playheadMs >= durationMs && finishedRuns.length >= plannedRuns,
          variants,
          agents,
          finishedRuns,
          purchases: visiblePurchases,
          unitCostEur: recording.unit_cost_eur,
        })
      : null;

  return {
    playheadMs,
    durationMs,
    init: recording.init,
    agents,
    purchases: visiblePurchases,
    estimate,
    appliedEvents,
    totalEvents: recording.events.length,
    completedRunMarkers: [...completedOffsetsByRun.entries()]
      .map(([runId, offsetMs]) => ({ runId, offsetMs }))
      .sort((a, b) => a.offsetMs - b.offsetMs),
  };
}

/** Computes a quick summary for a recording at its final frame. */
export function summarizeRecording(
  recording: Omit<RunRecording, "summary">,
  source: ReplaySourceKind,
): ReplaySummary {
  const full: RunRecording = {
    ...recording,
    summary: {
      final_price_per_img: null,
      final_pack_images: null,
      final_cut_pct: 0,
      final_margin_pct: 0,
      total_agents: 0,
      finished_runs: 0,
      verified_orders: 0,
      verified_revenue_cents: 0,
      source,
    },
  };
  const end = evaluateReplayAt(full, full.duration_ms);
  return {
    final_price_per_img: end.estimate?.offer?.pricePerImg ?? null,
    final_pack_images: end.estimate?.offer?.packImages ?? null,
    final_cut_pct: end.estimate?.market_cut_pct ?? 0,
    final_margin_pct: end.estimate?.margin_pct ?? 0,
    total_agents: end.agents.length,
    finished_runs:
      end.estimate?.finished_runs ?? end.agents.filter((a) => isTerminalOutcome(a.outcome)).length,
    verified_orders: end.estimate?.verified_orders ?? 0,
    verified_revenue_cents: end.estimate?.verified_revenue_cents ?? 0,
    source,
  };
}

export async function fetchReplays(): Promise<{
  replays: ReplayListItem[];
  experiments: ReplayExperimentOption[];
}> {
  const res = await fetch("/api/replays", { headers: { Accept: "application/json" } });
  if (!res.ok) {
    throw new Error(`Failed to fetch replays (HTTP ${res.status})`);
  }
  const json = (await res.json()) as {
    replays?: ReplayListItem[];
    experiments?: ReplayExperimentOption[];
  };
  return {
    replays: json.replays ?? [],
    experiments: json.experiments ?? [],
  };
}

export async function fetchReplayById(id: string): Promise<RunRecording> {
  const res = await fetch(`/api/replays/${encodeURIComponent(id)}`, {
    headers: { Accept: "application/json" },
  });
  if (!res.ok) {
    throw new Error(`Failed to load replay ${id} (HTTP ${res.status})`);
  }
  const json = (await res.json()) as { replay?: RunRecording; error?: string };
  if (!json.replay) {
    throw new Error(json.error ?? "Replay payload missing");
  }
  return json.replay;
}

export async function saveReplay(payload: {
  experiment_id?: string | null;
  title?: string;
  unit_cost_eur?: number;
  agent_target?: number;
  client_events?: ReplayTimelineEvent[];
  client_init?: LiveRoomInit | null;
}): Promise<RunRecording> {
  const res = await fetch("/api/replays/save", {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify(payload),
  });
  const json = (await res.json().catch(() => ({}))) as {
    replay?: RunRecording;
    error?: string;
    message?: string;
  };
  if (!res.ok || !json.replay) {
    throw new Error(json.message ?? json.error ?? `Failed to save replay (HTTP ${res.status})`);
  }
  return json.replay;
}

export async function deleteReplay(id: string): Promise<void> {
  const res = await fetch(`/api/replays/${encodeURIComponent(id)}`, { method: "DELETE" });
  if (!res.ok) {
    throw new Error(`Failed to delete replay (HTTP ${res.status})`);
  }
}

export function parseRecordingJson(text: string): RunRecording {
  const raw = JSON.parse(text) as Partial<RunRecording>;
  if (raw.version !== 1 || !Array.isArray(raw.events) || typeof raw.experiment_id !== "string") {
    throw new Error("Invalid Calibre replay JSON file.");
  }
  return raw as RunRecording;
}

export function formatReplayClock(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

/** Names a saved run, by replay id or by the experiment it recorded. An empty name clears it. */
export async function renameSavedRun(target: { replayId: string } | { experimentId: string }, name: string) {
  const key = "replayId" in target ? target.replayId : `by-experiment/${target.experimentId}`;
  const res = await fetch(`/api/replays/${key}/name`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name }),
  });
  if (!res.ok) {
    const json = (await res.json().catch(() => ({}))) as { message?: string };
    throw new Error(json.message ?? `Rename failed (HTTP ${res.status})`);
  }
}
