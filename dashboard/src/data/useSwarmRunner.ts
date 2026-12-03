import type { AgentRun, Experiment, PricingModel, Purchase } from "@arctic/contracts";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  buildBoatSnapshot,
  computeExperimentAnalytics,
  DEFAULT_CREEM_CURVE_POINTS,
  DEFAULT_MOCK_TARGET_URL,
  DEFAULT_SWARM_API_BASE,
  type ExperimentAnalytics,
  FALLBACK_VERDA_MODELS,
  fetchBoatSnapshotStatus,
  fetchLiveMockExperiments,
  fetchLiveMockPurchases,
  fetchSwarmExperiments,
  fetchSwarmPreflight,
  fetchSwarmRunsForExperiment,
  fetchSwarmTrace,
  type LaunchSwarmRequest,
  launchSwarmExperiment,
  type SwarmAgentTrace,
  type SwarmPreflightResponse,
  type SwarmSnapshotStatus,
} from "./swarmClient.ts";

export interface EditableVariant {
  draftKey: string;
  enabled: boolean;
  id?: string;
  label: string;
  pricing_model: PricingModel;
  price_euros: string;
  units_included: string;
  creem_product_id?: string | null;
}

export const MODEL_LABELS: Record<PricingModel, string> = {
  credits: "Credit Pack",
  one_time: "Starter Pack",
  subscription: "Monthly Plan",
  usage: "Pay-As-You-Go",
};

const SEED_EXPERIMENT: Experiment = {
  id: "exp_live01",
  name: "LumenFrame Creem Test Lineup",
  status: "done",
  created_at: "2026-12-03T12:00:00Z",
  seed: 42,
  assignment: "uniform_random",
  parent_experiment_id: null,
  notes: "Creem test-mode pricing lineup for LumenFrame.",
  variants: DEFAULT_CREEM_CURVE_POINTS.slice(0, 4).map((p) => ({
    id: p.id,
    experiment_id: "exp_live01",
    label: p.label,
    pricing_model: p.pricingModel,
    price_cents: p.priceCents,
    currency: p.currency,
    unit: "image",
    units_included: p.packImages,
    billing_period: p.pricingModel === "subscription" ? "month" : null,
    creem_product_id: p.creemProductId,
  })),
};

export function toEditableVariants(exp: Experiment): EditableVariant[] {
  return exp.variants.map((v, idx) => ({
    draftKey: v.id || `variant_${idx}`,
    enabled: true,
    id: v.id,
    label: v.label,
    pricing_model: v.pricing_model,
    price_euros: (v.price_cents / 100).toFixed(2),
    units_included: v.units_included ? String(v.units_included) : "100",
    creem_product_id: v.creem_product_id,
  }));
}

export interface SharedSwarmState {
  swarmBase: string;
  setSwarmBase: (next: string) => void;
  preflight: SwarmPreflightResponse | null;
  swarmOnline: boolean;
  preflightLoading: boolean;
  d1DbLive: boolean;
  purchases: Purchase[];
  verifiedOrders: Purchase[];
  verifiedRevenueCents: number;
  allExperiments: Array<{ exp: Experiment; source: "swarm" | "d1" }>;
  selectedExpId: string;
  setSelectedExpId: (id: string) => void;
  activeEntry: { exp: Experiment; source: "swarm" | "d1" } | null;
  selectedRuns: AgentRun[];
  runsLoading: boolean;
  expectedRunCount: number;
  isRunning: boolean;
  analytics: ExperimentAnalytics;
  variantDrafts: EditableVariant[];
  updateVariantDraft: (draftKey: string, patch: Partial<EditableVariant>) => void;
  snapshotStatus: SwarmSnapshotStatus | null;
  traceMap: Record<string, SwarmAgentTrace | "loading" | "missing">;
  loadSwarmData: () => Promise<void>;
  loadD1Data: () => Promise<void>;
  loadActiveRuns: () => Promise<void>;
  launchRun: (req: LaunchSwarmRequest) => Promise<Experiment>;
  triggerBuildSnapshot: (name: string, vmType: "small" | "default") => Promise<void>;
  fetchTraceForRun: (run: AgentRun) => Promise<void>;
  availableModels: string[];
  targetOriginDefault: string;
  boatSnapshotDefault: string;
}

/**
 * Shared live swarm + D1 Creem state hoisted in App so Price Map (/) and
 * Swarm Runner (/simulation) reflect the exact same running swarm & agent decisions.
 */
export function useSwarmRunner(): SharedSwarmState {
  const [swarmBase, setSwarmBaseRaw] = useState<string>(() => {
    try {
      return window.localStorage.getItem("arctic_swarm_base") || DEFAULT_SWARM_API_BASE;
    } catch {
      return DEFAULT_SWARM_API_BASE;
    }
  });
  const [preflight, setPreflight] = useState<SwarmPreflightResponse | null>(null);
  const [swarmOnline, setSwarmOnline] = useState<boolean>(false);
  const [preflightLoading, setPreflightLoading] = useState<boolean>(false);

  const [d1Experiments, setD1Experiments] = useState<Experiment[]>([SEED_EXPERIMENT]);
  const [d1DbLive, setD1DbLive] = useState<boolean>(false);
  const [purchases, setPurchases] = useState<Purchase[]>([]);
  const [verifiedRevenueCents, setVerifiedRevenueCents] = useState<number>(0);

  const [swarmExperiments, setSwarmExperiments] = useState<Experiment[]>([]);
  const [selectedExpId, setSelectedExpId] = useState<string>(SEED_EXPERIMENT.id);
  const [selectedRuns, setSelectedRuns] = useState<AgentRun[]>([]);
  const [runsLoading, setRunsLoading] = useState<boolean>(false);
  const [expectedRunCount, setExpectedRunCount] = useState<number>(10);

  const [variantDrafts, setVariantDrafts] = useState<EditableVariant[]>(() =>
    toEditableVariants(SEED_EXPERIMENT),
  );
  const [draftsHydrated, setDraftsHydrated] = useState<boolean>(false);
  const [snapshotStatus, setSnapshotStatus] = useState<SwarmSnapshotStatus | null>(null);
  const [traceMap, setTraceMap] = useState<Record<string, SwarmAgentTrace | "loading" | "missing">>({});

  const setSwarmBase = useCallback((next: string) => {
    setSwarmBaseRaw(next);
    try {
      window.localStorage.setItem("arctic_swarm_base", next);
    } catch {
      // ignore
    }
  }, []);

  const loadD1Data = useCallback(async () => {
    try {
      const [expsRes, purchRes] = await Promise.all([fetchLiveMockExperiments(), fetchLiveMockPurchases()]);
      if (expsRes.experiments.length > 0) {
        setD1Experiments(expsRes.experiments);
      }
      setD1DbLive(expsRes.db_live);
      setPurchases(purchRes.purchases);
      setVerifiedRevenueCents(purchRes.verified_revenue_cents);
      const firstExp = expsRes.experiments[0];
      if (!draftsHydrated && firstExp) {
        setVariantDrafts(toEditableVariants(firstExp));
        setDraftsHydrated(true);
      }
    } catch {
      setD1DbLive(false);
    }
  }, [draftsHydrated]);

  const loadSwarmData = useCallback(async () => {
    setPreflightLoading(true);
    try {
      const [pf, expsRes, snap] = await Promise.all([
        fetchSwarmPreflight(swarmBase),
        fetchSwarmExperiments(swarmBase),
        fetchBoatSnapshotStatus(swarmBase).catch(() => null),
      ]);
      setPreflight(pf);
      setSwarmOnline(true);
      setSwarmExperiments(expsRes.experiments);
      if (snap) setSnapshotStatus(snap);
    } catch {
      setSwarmOnline(false);
    } finally {
      setPreflightLoading(false);
    }
  }, [swarmBase]);

  useEffect(() => {
    void loadD1Data();
  }, [loadD1Data]);

  useEffect(() => {
    void loadSwarmData();
  }, [loadSwarmData]);

  const allExperiments = useMemo(() => {
    const map = new Map<string, { exp: Experiment; source: "swarm" | "d1" }>();
    for (const exp of swarmExperiments) {
      map.set(exp.id, { exp, source: "swarm" });
    }
    for (const exp of d1Experiments) {
      if (!map.has(exp.id)) {
        map.set(exp.id, { exp, source: "d1" });
      }
    }
    return [...map.values()].sort((a, b) => b.exp.created_at.localeCompare(a.exp.created_at));
  }, [swarmExperiments, d1Experiments]);

  useEffect(() => {
    const first = allExperiments[0];
    if (!first) return;
    if (!selectedExpId || !allExperiments.some((item) => item.exp.id === selectedExpId)) {
      setSelectedExpId(first.exp.id);
    }
  }, [allExperiments, selectedExpId]);

  const activeEntry = useMemo(
    () => allExperiments.find((item) => item.exp.id === selectedExpId) ?? allExperiments[0] ?? null,
    [allExperiments, selectedExpId],
  );

  const loadActiveRuns = useCallback(async () => {
    if (activeEntry?.source !== "swarm" || !swarmOnline) {
      setSelectedRuns([]);
      return;
    }
    setRunsLoading(true);
    try {
      const res = await fetchSwarmRunsForExperiment(swarmBase, activeEntry.exp.id);
      setSelectedRuns(res.runs);
    } catch {
      // keep last known runs
    } finally {
      setRunsLoading(false);
    }
  }, [activeEntry, swarmOnline, swarmBase]);

  useEffect(() => {
    void loadActiveRuns();
  }, [loadActiveRuns]);

  useEffect(() => {
    if (!swarmOnline || activeEntry?.exp.status !== "running") return;
    const expId = activeEntry.exp.id;
    const timer = window.setInterval(() => {
      void fetchSwarmExperiments(swarmBase)
        .then((res) => setSwarmExperiments(res.experiments))
        .catch(() => {});
      void fetchSwarmRunsForExperiment(swarmBase, expId)
        .then((res) => setSelectedRuns(res.runs))
        .catch(() => {});
      void loadD1Data();
    }, 1000);
    return () => window.clearInterval(timer);
  }, [swarmOnline, activeEntry?.exp.status, activeEntry?.exp.id, swarmBase, loadD1Data]);

  useEffect(() => {
    if (!swarmOnline || snapshotStatus?.status !== "running") return;
    const timer = window.setInterval(() => {
      void fetchBoatSnapshotStatus(swarmBase)
        .then((st) => setSnapshotStatus(st))
        .catch(() => {});
    }, 2000);
    return () => window.clearInterval(timer);
  }, [swarmOnline, snapshotStatus?.status, swarmBase]);

  const analytics = useMemo(
    () => computeExperimentAnalytics(activeEntry?.exp ?? null, selectedRuns, purchases),
    [activeEntry, selectedRuns, purchases],
  );

  const verifiedOrders = useMemo(() => purchases.filter((p) => p.verified), [purchases]);

  const updateVariantDraft = useCallback((draftKey: string, patch: Partial<EditableVariant>) => {
    setVariantDrafts((prev) => prev.map((v) => (v.draftKey === draftKey ? { ...v, ...patch } : v)));
  }, []);

  const launchRun = useCallback(
    async (req: LaunchSwarmRequest): Promise<Experiment> => {
      const launched = await launchSwarmExperiment(swarmBase, req);
      setExpectedRunCount(req.agent_count);
      setSwarmExperiments((prev) => [
        launched.experiment,
        ...prev.filter((e) => e.id !== launched.experiment.id),
      ]);
      setSelectedExpId(launched.experiment.id);
      setSelectedRuns([]);
      return launched.experiment;
    },
    [swarmBase],
  );

  const triggerBuildSnapshot = useCallback(
    async (name: string, vmType: "small" | "default") => {
      await buildBoatSnapshot(swarmBase, name, vmType);
      const st = await fetchBoatSnapshotStatus(swarmBase);
      setSnapshotStatus(st);
    },
    [swarmBase],
  );

  const fetchTraceForRun = useCallback(
    async (run: AgentRun) => {
      if (traceMap[run.id] || !activeEntry) return;
      setTraceMap((prev) => ({ ...prev, [run.id]: "loading" }));
      try {
        const trace = await fetchSwarmTrace(swarmBase, activeEntry.exp.id, run.id);
        setTraceMap((prev) => ({ ...prev, [run.id]: trace }));
      } catch {
        setTraceMap((prev) => ({ ...prev, [run.id]: "missing" }));
      }
    },
    [activeEntry, swarmBase, traceMap],
  );

  const availableModels = useMemo(() => {
    if (preflight?.verda.ok && preflight.verda.models.length > 0) {
      return preflight.verda.models;
    }
    return (preflight?.default_models ?? FALLBACK_VERDA_MODELS).map((m) => m.id);
  }, [preflight]);

  return {
    swarmBase,
    setSwarmBase,
    preflight,
    swarmOnline,
    preflightLoading,
    d1DbLive,
    purchases,
    verifiedOrders,
    verifiedRevenueCents,
    allExperiments,
    selectedExpId,
    setSelectedExpId,
    activeEntry,
    selectedRuns,
    runsLoading,
    expectedRunCount,
    isRunning: activeEntry?.exp.status === "running",
    analytics,
    variantDrafts,
    updateVariantDraft,
    snapshotStatus,
    traceMap,
    loadSwarmData,
    loadD1Data,
    loadActiveRuns,
    launchRun,
    triggerBuildSnapshot,
    fetchTraceForRun,
    availableModels,
    targetOriginDefault: preflight?.env.target_origin || DEFAULT_MOCK_TARGET_URL,
    boatSnapshotDefault: preflight?.env.boat_snapshot || "",
  };
}
