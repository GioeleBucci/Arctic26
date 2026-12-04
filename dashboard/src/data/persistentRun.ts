import { type PricingModel, Purchase } from "@arctic/contracts";
import { useCallback, useEffect, useState } from "react";
import type { TriedPricePoint } from "./liveOptimizer.ts";
import type { RunEstimate } from "./runEstimate.ts";

export type PersistentRunPhase = "idle" | "optimizing" | "confirmed";
export type PersistentDataMode = "market" | "mock";
export type BoatRunStatus = "idle" | "launching" | "running" | "done" | "offline" | "error";

export interface PersistentRunOffer {
  pricePerImg: number;
  packImages: number;
  billingMode: PricingModel;
}

export interface PersistentRunState {
  active: boolean;
  phase: PersistentRunPhase;
  dataMode: PersistentDataMode;
  agentTarget: number;
  day: number;
  offer: PersistentRunOffer;
  packPriceCents: number;
  youPct: number;
  marginPct: number;
  profitPerAgentEur: number;
  iteration: number;
  swarmExperimentId: string | null;
  boatStatus: BoatRunStatus;
  boatNote: string | null;
  triedHistory: TriedPricePoint[];
  unitCostEur: number;
  runHourly: boolean;
  startedAt: string | null;
  updatedAt: string | null;
  stoppedAt: string | null;
}

export interface StartPersistentRunPayload {
  dataMode: PersistentDataMode;
  agentTarget: number;
  day: number;
  offer: PersistentRunOffer;
  youPct: number;
  marginPct: number;
  profitPerAgentEur: number;
  boatStatus?: BoatRunStatus;
  boatNote?: string | null;
  triedHistory?: TriedPricePoint[];
  unitCostEur?: number;
}

export interface PatchPersistentRunPayload {
  phase?: "optimizing" | "confirmed";
  dataMode?: PersistentDataMode;
  day?: number;
  offer?: PersistentRunOffer;
  youPct?: number;
  marginPct?: number;
  profitPerAgentEur?: number;
  iteration?: number;
  swarmExperimentId?: string | null;
  boatStatus?: BoatRunStatus;
  boatNote?: string | null;
  triedHistory?: TriedPricePoint[];
}

const DEFAULT_IDLE_RUN: PersistentRunState = {
  active: false,
  phase: "idle",
  dataMode: "market",
  agentTarget: 25,
  day: 90,
  offer: { pricePerImg: 0.068, packImages: 260, billingMode: "credits" },
  packPriceCents: 1768,
  youPct: 0,
  marginPct: 0,
  profitPerAgentEur: 0,
  iteration: 0,
  swarmExperimentId: null,
  boatStatus: "idle",
  boatNote: null,
  triedHistory: [],
  unitCostEur: 0.01,
  runHourly: false,
  startedAt: null,
  updatedAt: null,
  stoppedAt: null,
};

export async function fetchPersistentRun(): Promise<{
  run: PersistentRunState;
  estimate: RunEstimate | null;
  dbLive: boolean;
}> {
  const res = await fetch("/api/run", { headers: { Accept: "application/json" } });
  if (!res.ok) {
    throw new Error(`Failed to fetch run state (HTTP ${res.status})`);
  }
  const json = (await res.json()) as {
    run?: PersistentRunState;
    estimate?: RunEstimate | null;
    db_live?: boolean;
  };
  return {
    run: json.run ?? DEFAULT_IDLE_RUN,
    estimate: json.estimate ?? null,
    dbLive: Boolean(json.db_live),
  };
}

export async function startPersistentRun(
  payload: StartPersistentRunPayload,
): Promise<{ status: "started" | "already_active"; run: PersistentRunState }> {
  const res = await fetch("/api/run/start", {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify(payload),
  });
  const json = (await res.json().catch(() => ({}))) as {
    run?: PersistentRunState;
    error?: string;
    message?: string;
  };
  if (res.status === 409 && json.run) {
    return { status: "already_active", run: json.run };
  }
  if (!res.ok || !json.run) {
    throw new Error(json.message ?? json.error ?? `Failed to start run (HTTP ${res.status})`);
  }
  return { status: "started", run: json.run };
}

export async function patchPersistentRun(
  patch: PatchPersistentRunPayload,
): Promise<PersistentRunState | null> {
  const res = await fetch("/api/run", {
    method: "PATCH",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify(patch),
  });
  if (res.status === 409) return null;
  if (!res.ok) return null;
  const json = (await res.json().catch(() => ({}))) as { run?: PersistentRunState };
  return json.run ?? null;
}

/** Ends a running swarm early: the backend confirms it with the results so far, like a natural finish. */
export async function finishPersistentRun(): Promise<{
  run: PersistentRunState;
  estimate: RunEstimate | null;
}> {
  const res = await fetch("/api/run/finish", { method: "POST", headers: { Accept: "application/json" } });
  const json = (await res.json().catch(() => ({}))) as {
    run?: PersistentRunState;
    estimate?: RunEstimate | null;
    message?: string;
  };
  if (!res.ok || !json.run) throw new Error(json.message ?? `Failed to stop run (HTTP ${res.status})`);
  return { run: json.run, estimate: json.estimate ?? null };
}

export async function stopPersistentRun(): Promise<PersistentRunState> {
  const res = await fetch("/api/run/stop", {
    method: "POST",
    headers: { Accept: "application/json" },
  });
  const json = (await res.json().catch(() => ({}))) as { run?: PersistentRunState; error?: string };
  if (!res.ok || !json.run) {
    throw new Error(json.error ?? `Failed to stop run (HTTP ${res.status})`);
  }
  return json.run;
}

export async function fetchActiveRunPurchases(): Promise<{
  purchases: Purchase[];
  verified_count: number;
  verified_revenue_cents: number;
  db_live: boolean;
}> {
  const res = await fetch("/api/run/purchases", { headers: { Accept: "application/json" } });
  if (!res.ok) {
    return { purchases: [], verified_count: 0, verified_revenue_cents: 0, db_live: false };
  }
  const json = (await res.json()) as {
    purchases?: unknown[];
    verified_count?: number;
    verified_revenue_cents?: number;
    db_live?: boolean;
  };
  const purchases = Array.isArray(json.purchases) ? json.purchases.map((item) => Purchase.parse(item)) : [];
  return {
    purchases,
    verified_count: json.verified_count ?? purchases.filter((p) => p.verified).length,
    verified_revenue_cents: json.verified_revenue_cents ?? 0,
    db_live: Boolean(json.db_live),
  };
}

/** Turns the hourly re-run on or off. The dashboard Worker's cron starts the runs. */
export async function setRunHourly(enabled: boolean): Promise<PersistentRunState | null> {
  const res = await fetch("/api/run/hourly", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ enabled }),
  });
  if (!res.ok) return null;
  const json = (await res.json().catch(() => ({}))) as { run?: PersistentRunState };
  return json.run ?? null;
}

export function formatRunElapsed(iso: string | null): string {
  if (!iso) return "";
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return "";
  const diffSec = Math.max(0, Math.round((Date.now() - ms) / 1000));
  if (diffSec < 60) return "just now";
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
  if (diffSec < 86_400) return `${Math.floor(diffSec / 3600)}h ago`;
  return new Date(ms).toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

export interface PersistentRunController {
  run: PersistentRunState;
  /** The backend's price estimate for a live Market DB run. Every tab reads the same one. */
  estimate: RunEstimate | null;
  loading: boolean;
  busy: boolean;
  dbLive: boolean;
  refreshRun: () => Promise<PersistentRunState>;
  startRun: (
    payload: StartPersistentRunPayload,
  ) => Promise<{ status: "started" | "already_active"; run: PersistentRunState }>;
  patchRun: (patch: PatchPersistentRunPayload) => Promise<PersistentRunState | null>;
  stopRun: () => Promise<PersistentRunState>;
  /** Stops a running swarm and confirms its results; the run stays open to show them. */
  finishRun: () => Promise<PersistentRunState>;
}

export function usePersistentRun(): PersistentRunController {
  const [run, setRun] = useState<PersistentRunState>(DEFAULT_IDLE_RUN);
  const [estimate, setEstimate] = useState<RunEstimate | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [busy, setBusy] = useState<boolean>(false);
  const [dbLive, setDbLive] = useState<boolean>(false);

  const refreshRun = useCallback(async (): Promise<PersistentRunState> => {
    try {
      const res = await fetchPersistentRun();
      setRun(res.run);
      setEstimate(res.estimate);
      setDbLive(res.dbLive);
      return res.run;
    } catch {
      setDbLive(false);
      return DEFAULT_IDLE_RUN;
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refreshRun();
  }, [refreshRun]);

  // Every tab polls the same backend state, so they all show one price and one progress.
  useEffect(() => {
    const id = window.setInterval(
      () => {
        void fetchPersistentRun()
          .then((res) => {
            setRun(res.run);
            setEstimate(res.estimate);
            setDbLive(res.dbLive);
          })
          .catch(() => {});
      },
      run.active ? 2000 : 4000,
    );
    return () => window.clearInterval(id);
  }, [run.active]);

  const startRun = useCallback(async (payload: StartPersistentRunPayload) => {
    setBusy(true);
    try {
      const result = await startPersistentRun(payload);
      setRun(result.run);
      return result;
    } finally {
      setBusy(false);
    }
  }, []);

  const patchRun = useCallback(async (patch: PatchPersistentRunPayload) => {
    const updated = await patchPersistentRun(patch);
    if (updated) {
      setRun(updated);
    }
    return updated;
  }, []);

  const stopRun = useCallback(async () => {
    setBusy(true);
    try {
      const stopped = await stopPersistentRun();
      setRun(stopped);
      setEstimate(null);
      return stopped;
    } finally {
      setBusy(false);
    }
  }, []);

  const finishRun = useCallback(async () => {
    setBusy(true);
    try {
      const res = await finishPersistentRun();
      setRun(res.run);
      if (res.estimate) setEstimate(res.estimate);
      return res.run;
    } finally {
      setBusy(false);
    }
  }, []);

  return {
    run,
    estimate,
    finishRun,
    loading,
    busy,
    dbLive,
    refreshRun,
    startRun,
    patchRun,
    stopRun,
  };
}
