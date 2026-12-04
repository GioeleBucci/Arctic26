import type { AgentRun, Experiment, PricingModel, Purchase } from "@arctic/contracts";
import { useCallback, useEffect, useMemo, useState } from "react";
import { fetchActiveRunPurchases } from "./persistentRun.ts";
import {
  buildBoatSnapshot,
  computeExperimentAnalytics,
  DEFAULT_CREEM_CURVE_POINTS,
  DEFAULT_MOCK_TARGET_URL,
  DEFAULT_SWARM_API_BASE,
  type ExperimentAnalytics,
  FALLBACK_VERDA_MODELS,
  fetchBoatSnapshotStatus,
  fetchSwarmExperimentById,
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

export interface ScopedSwarmTarget {
  active: boolean;
  swarmExperimentId: string | null;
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
  activeExperiment: Experiment | null;
  selectedRuns: AgentRun[];
  /** Strictly non-fixture AgentRun rows from live swarm D1 storage (empty if swarm is in fixture mode). */
  realRuns: AgentRun[];
  swarmFixtureMode: boolean;
  runsLoading: boolean;
  isRunning: boolean;
  analytics: ExperimentAnalytics;
  variantDrafts: EditableVariant[];
  updateVariantDraft: (draftKey: string, patch: Partial<EditableVariant>) => void;
  snapshotStatus: SwarmSnapshotStatus | null;
  traceMap: Record<string, SwarmAgentTrace | "loading" | "missing">;
  loadSwarmPreflight: () => Promise<void>;
  loadScopedRunData: () => Promise<void>;
  launchRun: (req: LaunchSwarmRequest) => Promise<Experiment>;
  triggerBuildSnapshot: (name: string, vmType: "small" | "default") => Promise<void>;
  fetchTraceForRun: (run: AgentRun) => Promise<void>;
  availableModels: string[];
  targetOriginDefault: string;
  boatSnapshotDefault: string;
}

/**
 * Tracks ONLY the Boat experiment and Creem purchases linked to the single
 * persistent active run. When the run is inactive, clears all live state.
 */
export function useSwarmRunner(target: ScopedSwarmTarget): SharedSwarmState {
  const { active, swarmExperimentId } = target;
  const [swarmBase, setSwarmBaseRaw] = useState<string>(DEFAULT_SWARM_API_BASE);
  const [preflight, setPreflight] = useState<SwarmPreflightResponse | null>(null);
  const [swarmOnline, setSwarmOnline] = useState<boolean>(false);
  const [preflightLoading, setPreflightLoading] = useState<boolean>(true);

  const [d1DbLive, setD1DbLive] = useState<boolean>(false);
  const [purchases, setPurchases] = useState<Purchase[]>([]);
  const [verifiedRevenueCents, setVerifiedRevenueCents] = useState<number>(0);

  const [activeExperiment, setActiveExperiment] = useState<Experiment | null>(null);
  const [swarmFixtureMode, setSwarmFixtureMode] = useState<boolean>(false);
  const [runsFixtureMode, setRunsFixtureMode] = useState<boolean>(false);
  const [selectedRuns, setSelectedRuns] = useState<AgentRun[]>([]);
  const [runsLoading, setRunsLoading] = useState<boolean>(false);

  const [variantDrafts, setVariantDrafts] = useState<EditableVariant[]>(() =>
    toEditableVariants(SEED_EXPERIMENT),
  );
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

  const loadSwarmPreflight = useCallback(async () => {
    setPreflightLoading(true);
    try {
      const [pf, snap] = await Promise.all([
        fetchSwarmPreflight(swarmBase),
        fetchBoatSnapshotStatus(swarmBase).catch(() => null),
      ]);
      setPreflight(pf);
      setSwarmOnline(true);
      if (snap) setSnapshotStatus(snap);
    } catch {
      setSwarmOnline(false);
    } finally {
      setPreflightLoading(false);
    }
  }, [swarmBase]);

  useEffect(() => {
    void loadSwarmPreflight();
  }, [loadSwarmPreflight]);

  const loadScopedRunData = useCallback(async () => {
    if (!active || !swarmExperimentId) {
      setActiveExperiment(null);
      setSwarmFixtureMode(false);
      setRunsFixtureMode(false);
      setSelectedRuns([]);
      setPurchases([]);
      setVerifiedRevenueCents(0);
      return;
    }

    setRunsLoading(true);
    try {
      const [purchRes, expRes, runsRes] = await Promise.all([
        fetchActiveRunPurchases(),
        swarmOnline ? fetchSwarmExperimentById(swarmBase, swarmExperimentId).catch(() => null) : null,
        swarmOnline ? fetchSwarmRunsForExperiment(swarmBase, swarmExperimentId).catch(() => null) : null,
      ]);
      setPurchases(purchRes.purchases);
      setVerifiedRevenueCents(purchRes.verified_revenue_cents);
      setD1DbLive(purchRes.db_live);
      if (expRes) {
        setSwarmFixtureMode(expRes.fixture_mode);
        setActiveExperiment(expRes.fixture_mode ? null : expRes.experiment);
      }
      if (runsRes) {
        setRunsFixtureMode(runsRes.fixture_mode);
        setSelectedRuns(runsRes.fixture_mode ? [] : runsRes.runs);
      }
    } finally {
      setRunsLoading(false);
    }
  }, [active, swarmExperimentId, swarmOnline, swarmBase]);

  useEffect(() => {
    void loadScopedRunData();
  }, [loadScopedRunData]);

  // Poll the active run's linked Boat experiment while it is running.
  useEffect(() => {
    if (!swarmOnline || !active || !swarmExperimentId) return;
    if (activeExperiment && activeExperiment.status !== "running") return;

    const timer = window.setInterval(() => {
      void fetchSwarmExperimentById(swarmBase, swarmExperimentId)
        .then((res) => {
          setSwarmFixtureMode(res.fixture_mode);
          setActiveExperiment(res.fixture_mode ? null : res.experiment);
        })
        .catch(() => {});
      void fetchSwarmRunsForExperiment(swarmBase, swarmExperimentId)
        .then((res) => {
          setRunsFixtureMode(res.fixture_mode);
          setSelectedRuns(res.fixture_mode ? [] : res.runs);
        })
        .catch(() => {});
      void fetchActiveRunPurchases()
        .then((res) => {
          setPurchases(res.purchases);
          setVerifiedRevenueCents(res.verified_revenue_cents);
          setD1DbLive(res.db_live);
        })
        .catch(() => {});
    }, 2000);
    return () => window.clearInterval(timer);
  }, [swarmOnline, active, swarmExperimentId, activeExperiment?.status, swarmBase, activeExperiment]);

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
    () => computeExperimentAnalytics(activeExperiment, selectedRuns, purchases),
    [activeExperiment, selectedRuns, purchases],
  );

  const verifiedOrders = useMemo(() => purchases.filter((p) => p.verified), [purchases]);

  const updateVariantDraft = useCallback((draftKey: string, patch: Partial<EditableVariant>) => {
    setVariantDrafts((prev) => prev.map((v) => (v.draftKey === draftKey ? { ...v, ...patch } : v)));
  }, []);

  const launchRun = useCallback(
    async (req: LaunchSwarmRequest): Promise<Experiment> => {
      const launched = await launchSwarmExperiment(swarmBase, req);
      setActiveExperiment(launched.experiment);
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
      if (traceMap[run.id] || !activeExperiment) return;
      setTraceMap((prev) => ({ ...prev, [run.id]: "loading" }));
      try {
        const trace = await fetchSwarmTrace(swarmBase, activeExperiment.id, run.id);
        setTraceMap((prev) => ({ ...prev, [run.id]: trace }));
      } catch {
        setTraceMap((prev) => ({ ...prev, [run.id]: "missing" }));
      }
    },
    [activeExperiment, swarmBase, traceMap],
  );

  const availableModels = useMemo(() => {
    if (preflight?.verda.ok && preflight.verda.models.length > 0) {
      return preflight.verda.models;
    }
    return (preflight?.default_models ?? FALLBACK_VERDA_MODELS).map((m) => m.id);
  }, [preflight]);

  const realRuns = useMemo(
    () => (swarmFixtureMode || runsFixtureMode ? [] : selectedRuns),
    [swarmFixtureMode, runsFixtureMode, selectedRuns],
  );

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
    activeExperiment,
    selectedRuns,
    realRuns,
    swarmFixtureMode: swarmFixtureMode || runsFixtureMode,
    runsLoading,
    isRunning: active && activeExperiment?.status === "running",
    analytics,
    variantDrafts,
    updateVariantDraft,
    snapshotStatus,
    traceMap,
    loadSwarmPreflight,
    loadScopedRunData,
    launchRun,
    triggerBuildSnapshot,
    fetchTraceForRun,
    availableModels,
    targetOriginDefault: preflight?.env.target_origin || DEFAULT_MOCK_TARGET_URL,
    boatSnapshotDefault: preflight?.env.boat_snapshot || "",
  };
}
