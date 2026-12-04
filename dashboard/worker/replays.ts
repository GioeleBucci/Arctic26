import { AgentLiveState, AgentRun, LiveRoomInit, Purchase, Variant } from "@arctic/contracts";
import { PRODUCT_CATEGORY_LABEL, PRODUCT_NAME } from "../src/data/product.ts";
import {
  type ReplayExperimentOption,
  type ReplayListItem,
  type ReplaySourceKind,
  type ReplaySummary,
  type ReplayTimelineEvent,
  type RunRecording,
  summarizeRecording,
} from "../src/data/replayPlayer.ts";
import type { EstimateEnv } from "./estimate.ts";

const DEFAULT_REALTIME_URL = "https://arctic26-realtime.derewah.workers.dev";
const REPLAY_ID_RE = /^rep_[A-Za-z0-9]+$/;
const EXP_ID_RE = /^exp_[A-Za-z0-9]+$/;

interface ReplayDbRow {
  id: string;
  experiment_id: string;
  title: string;
  agent_target: number;
  unit_cost_micro_eur: number;
  data_mode: string;
  duration_ms: number;
  event_count: number;
  summary_json: string;
  custom_name?: string | null;
  recording_json?: string;
  created_at: string;
}

interface ExperimentSummaryRow {
  id: string;
  name: string;
  status: string;
  expected_runs: number;
  created_at: string;
  saved_runs: number;
}

interface VariantRow {
  id: string;
  experiment_id: string;
  label: string;
  pricing_model: string;
  price_cents: number;
  currency: string;
  unit: string;
  units_included: number | null;
  billing_period: string | null;
  creem_product_id: string | null;
}

interface PurchaseRow {
  id: string;
  experiment_id: string;
  variant_id: string;
  run_id: string | null;
  creem_checkout_id: string;
  creem_order_id: string | null;
  creem_customer_id: string | null;
  amount_cents: number;
  currency: string;
  status: string;
  verified: number;
  created_at: string;
  paid_at: string | null;
  units_used: number;
}

interface SwarmRunPayloadRow {
  id: string;
  variant_id: string;
  outcome: string | null;
  payload_json: string;
}

function jsonNoStore(body: unknown, status = 200): Response {
  return Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

function generateReplayId(): string {
  const rand = crypto.randomUUID().replace(/-/g, "").slice(0, 12);
  return `rep_${rand}`;
}

async function fetchRoomHistory(
  env: EstimateEnv,
  experimentId: string,
  fetchImpl: typeof fetch,
): Promise<{
  init: LiveRoomInit | null;
  agents: AgentLiveState[];
  events: Array<{ t_ms: number; state: AgentLiveState }>;
} | null> {
  const path = `/parties/swarm-room/${encodeURIComponent(experimentId)}?history=1`;
  const attempts: Array<() => Promise<Response>> = [];
  if (env.REALTIME_SERVICE) {
    const binding = env.REALTIME_SERVICE;
    attempts.push(() => binding.fetch(`https://realtime${path}`) as unknown as Promise<Response>);
  }
  const base = (env.REALTIME_URL?.trim() || DEFAULT_REALTIME_URL).replace(/\/+$/, "");
  attempts.push(() => fetchImpl(`${base}${path}`, { signal: AbortSignal.timeout(5_000) }));

  for (const attempt of attempts) {
    try {
      const res = await attempt();
      if (!res.ok) continue;
      const raw = (await res.json()) as {
        type?: string;
        init?: unknown;
        agents?: unknown[];
        events?: Array<{ t_ms?: unknown; state?: unknown }>;
      };
      const parsedInit = LiveRoomInit.safeParse(raw.init);
      const agents: AgentLiveState[] = [];
      if (Array.isArray(raw.agents)) {
        for (const a of raw.agents) {
          const parsed = AgentLiveState.safeParse(a);
          if (parsed.success) agents.push(parsed.data);
        }
      }
      const events: Array<{ t_ms: number; state: AgentLiveState }> = [];
      if (Array.isArray(raw.events)) {
        for (const ev of raw.events) {
          const parsed = AgentLiveState.safeParse(ev?.state);
          if (typeof ev?.t_ms === "number" && Number.isFinite(ev.t_ms) && parsed.success) {
            events.push({ t_ms: ev.t_ms, state: parsed.data });
          }
        }
      }
      return {
        init: parsedInit.success ? parsedInit.data : null,
        agents,
        events,
      };
    } catch {
      // Try next route.
    }
  }
  return null;
}

/**
 * Reconstructs a chronological timeline from saved D1 `swarm_runs` when realtime history is absent
 * (for example, experiments that ran before `realtime` event logging was deployed).
 */
function reconstructTimelineFromRuns(
  runs: AgentRun[],
  snapshotAgents: AgentLiveState[],
): { startedAt: string; events: ReplayTimelineEvent[]; durationMs: number } {
  const snapshotByRun = new Map(snapshotAgents.map((a) => [a.run_id, a]));
  const rawEvents: Array<{ t_ms: number; state: AgentLiveState }> = [];

  for (const r of runs) {
    const startMs = Date.parse(r.started_at);
    const endMs = r.ended_at ? Date.parse(r.ended_at) : startMs + 15_000;
    const tStart = Number.isFinite(startMs) ? startMs : Date.now();
    const tEnd = Number.isFinite(endMs) && endMs > tStart ? endMs : tStart + 12_000;
    const span = Math.max(2_000, tEnd - tStart);
    const snap = snapshotByRun.get(r.id);
    const tokensTotal = (r.tokens_in ?? 0) + (r.tokens_out ?? 0);
    const isTarget = r.outcome === "bought_target";
    const vendor = r.chosen_vendor ?? (isTarget ? PRODUCT_NAME : (r.vendors_seen[0] ?? null));

    // 1. Starting / searching state
    rawEvents.push({
      t_ms: tStart,
      state: {
        experiment_id: r.experiment_id,
        run_id: r.id,
        variant_id: r.variant_id,
        sandbox_id: r.sandbox_id,
        seq: 1,
        updated_at: new Date(tStart).toISOString(),
        phase: "searching",
        step: 1,
        max_steps: snap?.max_steps ?? 16,
        persona_id: r.agent.persona_id,
        model: r.agent.model,
        inclination: { vendor: null, is_target: false, conviction: 0, source: "heuristic" },
        considering: [],
        last_action: `Started mission as ${r.agent.persona_label}`,
        outcome: null,
        chosen_vendor: null,
        checkout_path: null,
        cites_agent_ready: false,
        tokens_used: Math.round(tokensTotal * 0.15),
      },
    });

    // 2. Comparing midpoint state
    const tMid = tStart + Math.round(span * 0.45);
    rawEvents.push({
      t_ms: tMid,
      state: {
        experiment_id: r.experiment_id,
        run_id: r.id,
        variant_id: r.variant_id,
        sandbox_id: r.sandbox_id,
        seq: 2,
        updated_at: new Date(tMid).toISOString(),
        phase: "comparing",
        step: 5,
        max_steps: snap?.max_steps ?? 16,
        persona_id: r.agent.persona_id,
        model: r.agent.model,
        inclination: {
          vendor,
          is_target: isTarget,
          conviction: vendor ? 0.5 : 0.15,
          source: "heuristic",
        },
        considering: r.vendors_seen.slice(0, 8),
        last_action:
          r.vendors_seen.length > 0
            ? `Comparing ${r.vendors_seen.slice(0, 3).join(", ")}`
            : `Comparing ${PRODUCT_CATEGORY_LABEL} pricing`,
        outcome: null,
        chosen_vendor: null,
        checkout_path: null,
        cites_agent_ready: false,
        tokens_used: Math.round(tokensTotal * 0.55),
      },
    });

    // 3. Checkout state (for buyers)
    if (r.outcome === "bought_target" || r.outcome === "bought_competitor") {
      const tCheckout = tStart + Math.round(span * 0.8);
      rawEvents.push({
        t_ms: tCheckout,
        state: {
          experiment_id: r.experiment_id,
          run_id: r.id,
          variant_id: r.variant_id,
          sandbox_id: r.sandbox_id,
          seq: 3,
          updated_at: new Date(tCheckout).toISOString(),
          phase: "checkout",
          step: 9,
          max_steps: snap?.max_steps ?? 16,
          persona_id: r.agent.persona_id,
          model: r.agent.model,
          inclination: {
            vendor,
            is_target: isTarget,
            conviction: 0.85,
            source: "judge",
          },
          considering: r.vendors_seen.slice(0, 8),
          last_action: isTarget
            ? `Initiated Creem checkout on ${PRODUCT_NAME}`
            : `Proceeding to checkout with ${vendor ?? "competitor"}`,
          outcome: null,
          chosen_vendor: null,
          checkout_path: r.checkout_path ?? null,
          cites_agent_ready: Boolean(r.cites_agent_ready),
          tokens_used: Math.round(tokensTotal * 0.85),
        },
      });
    }

    // 4. Final settled state
    rawEvents.push({
      t_ms: tEnd,
      state: snap
        ? { ...snap, seq: Math.max(snap.seq, 4), outcome: r.outcome ?? snap.outcome }
        : {
            experiment_id: r.experiment_id,
            run_id: r.id,
            variant_id: r.variant_id,
            sandbox_id: r.sandbox_id,
            seq: 4,
            updated_at: new Date(tEnd).toISOString(),
            phase: r.outcome === "error" ? "error" : "done",
            step: 12,
            max_steps: 16,
            persona_id: r.agent.persona_id,
            model: r.agent.model,
            inclination: {
              vendor,
              is_target: isTarget,
              conviction: r.outcome === "bought_target" || r.outcome === "bought_competitor" ? 1 : 0,
              source: "final",
            },
            considering: r.vendors_seen.slice(0, 8),
            last_action: r.reason.slice(0, 140) || `Finished (${r.outcome ?? "done"})`,
            outcome: r.outcome,
            chosen_vendor: r.chosen_vendor,
            checkout_path: r.checkout_path ?? null,
            cites_agent_ready: Boolean(r.cites_agent_ready),
            tokens_used: tokensTotal,
          },
    });
  }

  // Include any snapshot-only agents that haven't been persisted to swarm_runs yet.
  const seenRuns = new Set(runs.map((r) => r.id));
  for (const snap of snapshotAgents) {
    if (seenRuns.has(snap.run_id)) continue;
    const ts = Date.parse(snap.updated_at);
    rawEvents.push({
      t_ms: Number.isFinite(ts) ? ts : Date.now(),
      state: snap,
    });
  }

  rawEvents.sort((a, b) => a.t_ms - b.t_ms || a.state.seq - b.state.seq);
  const t0 = rawEvents[0]?.t_ms ?? Date.now();
  const events: ReplayTimelineEvent[] = rawEvents.map((e) => ({
    offset_ms: Math.max(0, Math.round(e.t_ms - t0)),
    state: e.state,
  }));
  const durationMs = events[events.length - 1]?.offset_ms ?? 0;

  return {
    startedAt: new Date(t0).toISOString(),
    events,
    durationMs,
  };
}

function parseSummary(raw: string): ReplaySummary {
  try {
    const parsed = JSON.parse(raw) as Partial<ReplaySummary>;
    return {
      final_price_per_img: typeof parsed.final_price_per_img === "number" ? parsed.final_price_per_img : null,
      final_pack_images: typeof parsed.final_pack_images === "number" ? parsed.final_pack_images : null,
      final_cut_pct: typeof parsed.final_cut_pct === "number" ? parsed.final_cut_pct : 0,
      final_margin_pct: typeof parsed.final_margin_pct === "number" ? parsed.final_margin_pct : 0,
      total_agents: typeof parsed.total_agents === "number" ? parsed.total_agents : 0,
      finished_runs: typeof parsed.finished_runs === "number" ? parsed.finished_runs : 0,
      verified_orders: typeof parsed.verified_orders === "number" ? parsed.verified_orders : 0,
      verified_revenue_cents:
        typeof parsed.verified_revenue_cents === "number" ? parsed.verified_revenue_cents : 0,
      source:
        parsed.source === "realtime" || parsed.source === "client" || parsed.source === "reconstructed"
          ? parsed.source
          : "reconstructed",
    };
  } catch {
    return {
      final_price_per_img: null,
      final_pack_images: null,
      final_cut_pct: 0,
      final_margin_pct: 0,
      total_agents: 0,
      finished_runs: 0,
      verified_orders: 0,
      verified_revenue_cents: 0,
      source: "reconstructed",
    };
  }
}

export interface SaveReplayInput {
  experimentId?: string | null;
  title?: unknown;
  unitCostEur?: unknown;
  agentTarget?: unknown;
  clientEvents?: unknown;
  clientInit?: unknown;
  /** Skip the save when this experiment already has a replay. Used by the automatic save. */
  onlyIfAbsent?: boolean;
}

/** Builds a replay for one experiment from the room history (or saved runs) and stores it in D1. */
export async function saveReplayForExperiment(
  env: EstimateEnv,
  input: SaveReplayInput,
  fetchImpl: typeof fetch = fetch,
): Promise<{ recording: RunRecording } | { error: string; message: string }> {
  const db = env.DB;
  const body = {
    experiment_id: input.experimentId,
    title: input.title,
    unit_cost_eur: input.unitCostEur,
    agent_target: input.agentTarget,
    client_events: input.clientEvents,
    client_init: input.clientInit,
  };
  const activeRow = await db
    .prepare(
      "SELECT swarm_experiment_id, agent_target, unit_cost_micro_eur, data_mode FROM dashboard_run WHERE id = 'primary'",
    )
    .first<{
      swarm_experiment_id: string | null;
      agent_target: number;
      unit_cost_micro_eur?: number | null;
      data_mode: string;
    }>()
    .catch(() => null);

  const experimentId =
    typeof body.experiment_id === "string" && EXP_ID_RE.test(body.experiment_id)
      ? body.experiment_id
      : (activeRow?.swarm_experiment_id ?? null);

  if (!experimentId) {
    return { error: "missing_experiment_id", message: "No active or specified experiment_id to save." };
  }

  const [roomHist, expRow, variantRows, purchaseRows, runRows] = await Promise.all([
    fetchRoomHistory(env, experimentId, fetchImpl),
    db
      .prepare("SELECT id, name, status, expected_runs, created_at FROM swarm_experiments WHERE id = ?")
      .bind(experimentId)
      .first<{ id: string; name: string; status: string; expected_runs: number; created_at: string }>()
      .catch(() => null),
    db
      .prepare("SELECT * FROM mock_variants WHERE experiment_id = ?")
      .bind(experimentId)
      .all<VariantRow>()
      .then((r) => r.results)
      .catch(() => [] as VariantRow[]),
    db
      .prepare("SELECT * FROM mock_purchases WHERE experiment_id = ? ORDER BY created_at ASC LIMIT 400")
      .bind(experimentId)
      .all<PurchaseRow>()
      .then((r) => r.results)
      .catch(() => [] as PurchaseRow[]),
    db
      .prepare("SELECT id, variant_id, outcome, payload_json FROM swarm_runs WHERE experiment_id = ?")
      .bind(experimentId)
      .all<SwarmRunPayloadRow>()
      .then((r) => r.results)
      .catch(() => [] as SwarmRunPayloadRow[]),
  ]);

  const variants: Variant[] = [];
  for (const row of variantRows) {
    const parsed = Variant.safeParse(row);
    if (parsed.success) variants.push(parsed.data);
  }
  const clientInitParsed = LiveRoomInit.safeParse(body.client_init);
  const resolvedInit = roomHist?.init ?? (clientInitParsed.success ? clientInitParsed.data : null);
  if (variants.length === 0 && resolvedInit) {
    variants.push(...resolvedInit.variants);
  }

  const purchases: Purchase[] = [];
  for (const row of purchaseRows) {
    const parsed = Purchase.safeParse({ ...row, verified: row.verified === 1 });
    if (parsed.success) purchases.push(parsed.data);
  }

  const parsedRuns: AgentRun[] = [];
  for (const row of runRows) {
    try {
      const parsed = AgentRun.safeParse(JSON.parse(row.payload_json));
      if (parsed.success) parsedRuns.push(parsed.data);
    } catch {
      // Ignore malformed run rows.
    }
  }

  // Parse optional client-buffered live events.
  const clientEvents: ReplayTimelineEvent[] = [];
  if (Array.isArray(body.client_events)) {
    for (const item of body.client_events.slice(0, 2000)) {
      if (!item || typeof item !== "object") continue;
      const rec = item as { offset_ms?: unknown; state?: unknown };
      const parsed = AgentLiveState.safeParse(rec.state);
      if (typeof rec.offset_ms === "number" && Number.isFinite(rec.offset_ms) && parsed.success) {
        clientEvents.push({ offset_ms: Math.max(0, Math.round(rec.offset_ms)), state: parsed.data });
      }
    }
  }

  let source: ReplaySourceKind = "reconstructed";
  let events: ReplayTimelineEvent[] = [];
  let startedAt = expRow?.created_at ?? resolvedInit?.started_at ?? new Date().toISOString();
  let durationMs = 0;

  if (roomHist && roomHist.events.length > 0) {
    source = "realtime";
    const sorted = [...roomHist.events].sort((a, b) => a.t_ms - b.t_ms || a.state.seq - b.state.seq);
    const t0 = sorted[0]?.t_ms ?? Date.now();
    startedAt = new Date(t0).toISOString();
    events = sorted.map((e) => ({
      offset_ms: Math.max(0, Math.round(e.t_ms - t0)),
      state: e.state,
    }));
    durationMs = events[events.length - 1]?.offset_ms ?? 0;
  } else if (clientEvents.length > 0) {
    source = "client";
    clientEvents.sort((a, b) => a.offset_ms - b.offset_ms || a.state.seq - b.state.seq);
    const baseOffset = clientEvents[0]?.offset_ms ?? 0;
    events = clientEvents.map((e) => ({
      offset_ms: Math.max(0, e.offset_ms - baseOffset),
      state: e.state,
    }));
    durationMs = events[events.length - 1]?.offset_ms ?? 0;
  } else {
    source = "reconstructed";
    const rebuilt = reconstructTimelineFromRuns(parsedRuns, roomHist?.agents ?? []);
    startedAt = rebuilt.startedAt;
    events = rebuilt.events;
    durationMs = rebuilt.durationMs;
  }

  if (events.length === 0) {
    return {
      error: "empty_recording",
      message: `Experiment ${experimentId} has no live events or saved agent runs yet.`,
    };
  }

  const unitCostEur =
    typeof body.unit_cost_eur === "number" && Number.isFinite(body.unit_cost_eur) && body.unit_cost_eur >= 0
      ? Math.round(body.unit_cost_eur * 10_000) / 10_000
      : typeof activeRow?.unit_cost_micro_eur === "number"
        ? activeRow.unit_cost_micro_eur / 1_000_000
        : 0.01;

  const agentTarget =
    typeof body.agent_target === "number" && Number.isFinite(body.agent_target) && body.agent_target > 0
      ? Math.round(body.agent_target)
      : expRow?.expected_runs || resolvedInit?.planned_runs || activeRow?.agent_target || 25;

  const now = new Date().toISOString();
  const id = generateReplayId();
  const title =
    typeof body.title === "string" && body.title.trim()
      ? body.title.trim().slice(0, 80)
      : expRow?.name?.trim() || `Swarm run ${experimentId}`;

  const baseRecording: Omit<RunRecording, "summary"> = {
    version: 1,
    id,
    experiment_id: experimentId,
    title,
    created_at: now,
    started_at: startedAt,
    duration_ms: durationMs,
    unit_cost_eur: unitCostEur,
    data_mode: "market",
    agent_target: agentTarget,
    init:
      resolvedInit ??
      (variants.length > 0
        ? {
            experiment_id: experimentId,
            planned_runs: agentTarget,
            vm_count: agentTarget,
            started_at: startedAt,
            variants,
          }
        : null),
    variants,
    purchases,
    events,
  };

  const summary = summarizeRecording(baseRecording, source);
  const recording: RunRecording = { ...baseRecording, summary };

  // Automatic saves keep one replay per experiment: the WHERE NOT EXISTS makes the check and the
  // insert one statement, so two tabs finishing the same run at once cannot both save it.
  const insert = await db
    .prepare(
      `INSERT INTO dashboard_run_replays (
         id, experiment_id, title, agent_target, unit_cost_micro_eur, data_mode,
         duration_ms, event_count, summary_json, recording_json, created_at
       ) SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
         WHERE ? = 0 OR NOT EXISTS (SELECT 1 FROM dashboard_run_replays WHERE experiment_id = ?)`,
    )
    .bind(
      recording.id,
      recording.experiment_id,
      recording.title,
      recording.agent_target,
      Math.round(recording.unit_cost_eur * 1_000_000),
      recording.data_mode,
      recording.duration_ms,
      recording.events.length,
      JSON.stringify(recording.summary),
      JSON.stringify(recording),
      recording.created_at,
      input.onlyIfAbsent ? 1 : 0,
      recording.experiment_id,
    )
    .run();
  if (input.onlyIfAbsent && !insert.meta.changes)
    return { error: "already_saved", message: "This run already has a replay." };
  return { recording };
}

export async function handleReplaysRequest(
  request: Request,
  url: URL,
  method: string,
  env: EstimateEnv,
  fetchImpl: typeof fetch = fetch,
): Promise<Response | null> {
  const db = env.DB;

  if (method === "GET" && url.pathname === "/api/replays") {
    const [replayRows, expRows] = await Promise.all([
      db
        .prepare(
          `SELECT id, experiment_id, title, agent_target, unit_cost_micro_eur, data_mode,
                  duration_ms, event_count, summary_json, custom_name, created_at
           FROM dashboard_run_replays
           ORDER BY created_at DESC
           LIMIT 40`,
        )
        .all<ReplayDbRow>()
        .then((r) => r.results)
        .catch(() => [] as ReplayDbRow[]),
      db
        .prepare(
          `SELECT e.id, e.name, e.status, e.expected_runs, e.created_at,
                  COUNT(r.id) AS saved_runs
           FROM swarm_experiments e
           LEFT JOIN swarm_runs r ON r.experiment_id = e.id
           GROUP BY e.id
           ORDER BY e.created_at DESC
           LIMIT 20`,
        )
        .all<ExperimentSummaryRow>()
        .then((r) => r.results)
        .catch(() => [] as ExperimentSummaryRow[]),
    ]);

    const replays: ReplayListItem[] = replayRows.map((row) => ({
      id: row.id,
      experiment_id: row.experiment_id,
      title: row.title,
      agent_target: row.agent_target,
      unit_cost_eur: row.unit_cost_micro_eur / 1_000_000,
      data_mode: row.data_mode === "mock" ? "mock" : "market",
      duration_ms: row.duration_ms,
      event_count: row.event_count,
      summary: parseSummary(row.summary_json),
      custom_name: row.custom_name ?? null,
      created_at: row.created_at,
    }));

    const experiments: ReplayExperimentOption[] = expRows.map((e) => ({
      id: e.id,
      name: e.name,
      status: e.status,
      expected_runs: e.expected_runs,
      saved_runs: Number(e.saved_runs) || 0,
      created_at: e.created_at,
    }));

    return jsonNoStore({ replays, experiments });
  }

  if (method === "POST" && url.pathname === "/api/replays/save") {
    let body: {
      experiment_id?: unknown;
      title?: unknown;
      unit_cost_eur?: unknown;
      agent_target?: unknown;
      client_events?: unknown;
      client_init?: unknown;
    } = {};
    try {
      const text = await request.text();
      if (text.trim()) body = JSON.parse(text) as typeof body;
    } catch {
      return jsonNoStore({ error: "invalid_json", message: "Request body must be valid JSON." }, 400);
    }
    const result = await saveReplayForExperiment(
      env,
      {
        experimentId: typeof body.experiment_id === "string" ? body.experiment_id : null,
        title: body.title,
        unitCostEur: body.unit_cost_eur,
        agentTarget: body.agent_target,
        clientEvents: body.client_events,
        clientInit: body.client_init,
      },
      fetchImpl,
    );
    if ("error" in result) return jsonNoStore(result, 400);
    return jsonNoStore({ ok: true, replay: result.recording }, 201);
  }

  // Rename a saved run. By experiment covers the live popup, which knows the experiment, not the replay.
  const renameMatch = url.pathname.match(
    /^\/api\/replays\/(rep_[A-Za-z0-9]+|by-experiment\/exp_[A-Za-z0-9]+)\/name$/,
  );
  if (method === "PUT" && renameMatch?.[1]) {
    let name: string | null = null;
    try {
      const raw = ((await request.json()) as { name?: unknown }).name;
      name = typeof raw === "string" && raw.trim() ? raw.trim().slice(0, 80) : null;
    } catch {
      return jsonNoStore({ error: "invalid_json" }, 400);
    }
    const key = renameMatch[1];
    const byExperiment = key.startsWith("by-experiment/");
    const res = await db
      .prepare(
        `UPDATE dashboard_run_replays SET custom_name = ? WHERE ${byExperiment ? "experiment_id" : "id"} = ?`,
      )
      .bind(name, byExperiment ? key.slice("by-experiment/".length) : key)
      .run();
    if (!res.meta.changes)
      return jsonNoStore({ error: "not_found", message: "No saved run to rename yet." }, 404);
    return jsonNoStore({ ok: true, name });
  }

  const itemMatch = url.pathname.match(/^\/api\/replays\/(rep_[A-Za-z0-9]+)$/);
  if (itemMatch) {
    const replayId = itemMatch[1];
    if (!replayId || !REPLAY_ID_RE.test(replayId)) {
      return jsonNoStore({ error: "invalid_replay_id" }, 400);
    }

    if (method === "GET") {
      const row = await db
        .prepare("SELECT recording_json FROM dashboard_run_replays WHERE id = ?")
        .bind(replayId)
        .first<{ recording_json: string }>()
        .catch(() => null);
      if (!row?.recording_json) {
        return jsonNoStore({ error: "not_found" }, 404);
      }
      try {
        const replay = JSON.parse(row.recording_json) as RunRecording;
        return jsonNoStore({ replay });
      } catch {
        return jsonNoStore({ error: "corrupt_recording" }, 500);
      }
    }

    if (method === "DELETE") {
      await db.prepare("DELETE FROM dashboard_run_replays WHERE id = ?").bind(replayId).run();
      return jsonNoStore({ ok: true, deleted: replayId });
    }
  }

  return null;
}
