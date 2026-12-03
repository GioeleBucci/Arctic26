import type { AgentRun, Experiment, PricingModel, Purchase } from "@arctic/contracts";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  buildBoatSnapshot,
  computeExperimentAnalytics,
  DEFAULT_CREEM_CURVE_POINTS,
  DEFAULT_MOCK_TARGET_URL,
  DEFAULT_SWARM_API_BASE,
  type ExperimentAnalytics,
  FALLBACK_PERSONAS,
  FALLBACK_VERDA_MODELS,
  fetchBoatSnapshotStatus,
  fetchLiveMockExperiments,
  fetchLiveMockPurchases,
  fetchSwarmExperiments,
  fetchSwarmPreflight,
  fetchSwarmRunsForExperiment,
  fetchSwarmTrace,
  launchSwarmExperiment,
  type SwarmAgentTrace,
  type SwarmPreflightResponse,
  type SwarmSnapshotStatus,
  type SwarmVariantDraft,
} from "../data/swarmClient.ts";

interface SimulationViewProps {
  onBackToMap: () => void;
}

interface EditableVariant {
  draftKey: string;
  enabled: boolean;
  id?: string;
  label: string;
  pricing_model: PricingModel;
  price_euros: string;
  units_included: string;
  creem_product_id?: string | null;
}

type ResultTab = "summary" | "decisions" | "orders";
type DecisionFilter = "all" | "bought_target" | "bought_competitor" | "gave_up";

const AGENT_PRESETS = [3, 5, 10, 20, 30] as const;

const MODEL_LABELS: Record<PricingModel, string> = {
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

function formatEuroCents(cents: number, currency = "EUR"): string {
  const symbol = currency === "USD" ? "$" : "€";
  return `${symbol}${(cents / 100).toFixed(2)}`;
}

function shortModelName(modelId: string): string {
  const parts = modelId.split("/");
  return parts[parts.length - 1] ?? modelId;
}

function outcomeBadge(outcome: AgentRun["outcome"]): { label: string; cls: string } {
  switch (outcome) {
    case "bought_target":
      return { label: "BOUGHT", cls: "is-target" };
    case "bought_competitor":
      return { label: "RIVAL", cls: "is-rival" };
    case "built_it_myself":
      return { label: "BUILT OWN", cls: "is-abandon" };
    case "gave_up":
      return { label: "NO BUY", cls: "is-abandon" };
    case "error":
      return { label: "ERROR", cls: "is-fail" };
    default:
      return { label: "RUNNING", cls: "is-pending" };
  }
}

function toEditableVariants(exp: Experiment): EditableVariant[] {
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

export function SimulationView({ onBackToMap }: SimulationViewProps) {
  // Swarm connection & preflight
  const [swarmBase, setSwarmBase] = useState<string>(() => {
    try {
      return window.localStorage.getItem("arctic_swarm_base") || DEFAULT_SWARM_API_BASE;
    } catch {
      return DEFAULT_SWARM_API_BASE;
    }
  });
  const [preflight, setPreflight] = useState<SwarmPreflightResponse | null>(null);
  const [swarmOnline, setSwarmOnline] = useState<boolean>(false);
  const [preflightLoading, setPreflightLoading] = useState<boolean>(false);

  // Live D1 data (LumenFrame Creem experiments + verified purchases)
  const [d1Experiments, setD1Experiments] = useState<Experiment[]>([SEED_EXPERIMENT]);
  const [d1DbLive, setD1DbLive] = useState<boolean>(false);
  const [purchases, setPurchases] = useState<Purchase[]>([]);
  const [verifiedRevenueCents, setVerifiedRevenueCents] = useState<number>(0);

  // Swarm experiments & runs
  const [swarmExperiments, setSwarmExperiments] = useState<Experiment[]>([]);
  const [selectedExpId, setSelectedExpId] = useState<string>(SEED_EXPERIMENT.id);
  const [selectedRuns, setSelectedRuns] = useState<AgentRun[]>([]);
  const [runsLoading, setRunsLoading] = useState<boolean>(false);
  const [expectedRunCount, setExpectedRunCount] = useState<number>(10);

  // Simple primary launcher state
  const [sandboxInBoat, setSandboxInBoat] = useState<boolean>(false);
  const [agentCount, setAgentCount] = useState<number>(10);
  const [variantDrafts, setVariantDrafts] = useState<EditableVariant[]>(() =>
    toEditableVariants(SEED_EXPERIMENT),
  );
  const [draftsHydrated, setDraftsHydrated] = useState<boolean>(false);

  // Advanced launcher state (tucked in collapsible panel)
  const [advancedOpen, setAdvancedOpen] = useState<boolean>(false);
  const [maxConcurrency, setMaxConcurrency] = useState<number>(12);
  const [seed, setSeed] = useState<number>(42);
  const [maxSteps, setMaxSteps] = useState<number>(14);
  const [targetOrigin, setTargetOrigin] = useState<string>(DEFAULT_MOCK_TARGET_URL);
  const [selectedModels, setSelectedModels] = useState<string[]>([]);
  const [personaId, setPersonaId] = useState<string>("");
  const [budgetEuros, setBudgetEuros] = useState<string>("");
  const [promptVariant, setPromptVariant] = useState<string>("");
  const [customMission, setCustomMission] = useState<string>("");
  const [vmType, setVmType] = useState<"small" | "default">("small");
  const [boatSnapshot, setBoatSnapshot] = useState<string>("");
  const [allowBaseImage, setAllowBaseImage] = useState<boolean>(false);
  const [snapshotStatus, setSnapshotStatus] = useState<SwarmSnapshotStatus | null>(null);

  // Launch & UI tabs
  const [launching, setLaunching] = useState<boolean>(false);
  const [feedback, setFeedback] = useState<{ tone: "ok" | "err"; text: string } | null>(null);
  const [activeTab, setActiveTab] = useState<ResultTab>("summary");
  const [decisionFilter, setDecisionFilter] = useState<DecisionFilter>("all");
  const [expandedRunId, setExpandedRunId] = useState<string | null>(null);
  const [traceMap, setTraceMap] = useState<Record<string, SwarmAgentTrace | "loading" | "missing">>({});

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

      if (pf.env.target_origin && targetOrigin === DEFAULT_MOCK_TARGET_URL) {
        setTargetOrigin(pf.env.target_origin);
      }
      if (pf.env.boat_snapshot && !boatSnapshot) {
        setBoatSnapshot(pf.env.boat_snapshot);
      }
      const liveModels = pf.verda.ok ? pf.verda.models : [];
      const fallbackModel = pf.default_models[0]?.id ?? FALLBACK_VERDA_MODELS[0]?.id ?? "";
      const firstLive = liveModels[0] ?? fallbackModel;
      if (firstLive) {
        setSelectedModels((prev) => (prev.length > 0 ? prev : [firstLive]));
      }
    } catch {
      setSwarmOnline(false);
    } finally {
      setPreflightLoading(false);
    }
  }, [swarmBase, targetOrigin, boatSnapshot]);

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

  // Load runs for active experiment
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
      // Keep last known runs during transient drops
    } finally {
      setRunsLoading(false);
    }
  }, [activeEntry, swarmOnline, swarmBase]);

  useEffect(() => {
    void loadActiveRuns();
  }, [loadActiveRuns]);

  // 1-second live streaming poll while an experiment is running (matches Gioele's ee37e85 pool)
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

  // Poll Boat snapshot build only while running
  useEffect(() => {
    if (!swarmOnline || snapshotStatus?.status !== "running") return;
    const timer = window.setInterval(() => {
      void fetchBoatSnapshotStatus(swarmBase)
        .then((st) => {
          setSnapshotStatus(st);
          if (st.status === "done" && st.result?.snapshotName) {
            setBoatSnapshot(st.result.snapshotName);
          }
        })
        .catch(() => {});
    }, 2000);
    return () => window.clearInterval(timer);
  }, [swarmOnline, snapshotStatus?.status, swarmBase]);

  const analytics: ExperimentAnalytics = useMemo(
    () => computeExperimentAnalytics(activeEntry?.exp ?? null, selectedRuns, purchases),
    [activeEntry, selectedRuns, purchases],
  );

  const filteredRuns = useMemo(() => {
    if (decisionFilter === "all") return selectedRuns;
    if (decisionFilter === "gave_up") {
      return selectedRuns.filter(
        (r) => r.outcome === "gave_up" || r.outcome === "built_it_myself" || r.outcome === "error",
      );
    }
    return selectedRuns.filter((r) => r.outcome === decisionFilter);
  }, [selectedRuns, decisionFilter]);

  const verifiedOrders = useMemo(() => purchases.filter((p) => p.verified), [purchases]);

  function handleModeSwitch(useBoat: boolean) {
    setSandboxInBoat(useBoat);
    setMaxConcurrency(useBoat ? 4 : 12);
    if (useBoat && !boatSnapshot) {
      setAdvancedOpen(true);
    }
  }

  function handleSaveSwarmBase(next: string) {
    setSwarmBase(next);
    try {
      window.localStorage.setItem("arctic_swarm_base", next);
    } catch {
      // ignore
    }
  }

  function toggleModel(modelId: string) {
    setSelectedModels((prev) =>
      prev.includes(modelId)
        ? prev.length > 1
          ? prev.filter((m) => m !== modelId)
          : prev
        : [...prev, modelId],
    );
  }

  function updateVariantDraft(draftKey: string, patch: Partial<EditableVariant>) {
    setVariantDrafts((prev) => prev.map((v) => (v.draftKey === draftKey ? { ...v, ...patch } : v)));
  }

  async function handleLaunchSwarm() {
    if (launching) return;
    const enabledVariants: SwarmVariantDraft[] = variantDrafts
      .filter((v) => v.enabled)
      .map((v) => {
        const euros = Number.parseFloat(v.price_euros);
        const cents = Number.isFinite(euros) && euros > 0 ? Math.round(euros * 100) : 390;
        const units = Number.parseInt(v.units_included, 10);
        return {
          id: v.id,
          label: v.label.trim() || MODEL_LABELS[v.pricing_model],
          pricing_model: v.pricing_model,
          price_cents: cents,
          currency: "EUR",
          unit: "image",
          units_included: Number.isFinite(units) && units > 0 ? units : 100,
          billing_period: v.pricing_model === "subscription" ? "month" : null,
          creem_product_id: v.creem_product_id ?? null,
        };
      });

    if (enabledVariants.length === 0) {
      setFeedback({ tone: "err", text: "Select at least one Creem test price." });
      return;
    }

    const fallbackModelId = preflight?.default_models[0]?.id ?? FALLBACK_VERDA_MODELS[0]?.id ?? "";
    const modelsToUse = selectedModels.length > 0 ? selectedModels : fallbackModelId ? [fallbackModelId] : [];
    if (modelsToUse.length === 0) {
      setFeedback({
        tone: "err",
        text: "Swarm server offline or no Verda model available. Start the local swarm server first.",
      });
      return;
    }

    setLaunching(true);
    setFeedback(null);
    try {
      const budgetCents =
        budgetEuros.trim() !== "" && Number.isFinite(Number(budgetEuros))
          ? Math.round(Number(budgetEuros) * 100)
          : undefined;
      const pv =
        promptVariant.trim() !== "" && Number.isFinite(Number(promptVariant))
          ? Number(promptVariant)
          : undefined;

      const launched = await launchSwarmExperiment(swarmBase, {
        name: `LumenFrame · ${sandboxInBoat ? "Boat VM" : "HTTP"} (${agentCount} agents)`,
        sandbox_in_boat: sandboxInBoat,
        agent_count: agentCount,
        max_concurrency: maxConcurrency,
        seed,
        max_steps: maxSteps,
        models: modelsToUse,
        target_origin: targetOrigin.trim() || DEFAULT_MOCK_TARGET_URL,
        variants: enabledVariants,
        persona_id: personaId || undefined,
        budget_cents: budgetCents,
        prompt_variant: pv,
        missions: customMission.trim() ? [customMission.trim()] : undefined,
        vm_type: sandboxInBoat ? vmType : undefined,
        boat_snapshot: sandboxInBoat && boatSnapshot.trim() ? boatSnapshot.trim() : undefined,
        allow_base_image: sandboxInBoat ? allowBaseImage : undefined,
      });

      setExpectedRunCount(agentCount);
      setSwarmExperiments((prev) => [
        launched.experiment,
        ...prev.filter((e) => e.id !== launched.experiment.id),
      ]);
      setSelectedExpId(launched.experiment.id);
      setSelectedRuns([]);
      setActiveTab("summary");
      setFeedback({
        tone: "ok",
        text: `Launched ${agentCount} buyer agents (${sandboxInBoat ? "Boat VM" : `Fast HTTP · ${maxConcurrency}× parallel`}). Streaming results every 1s.`,
      });
    } catch (err) {
      setFeedback({
        tone: "err",
        text: err instanceof Error ? err.message : "Could not launch swarm experiment.",
      });
    } finally {
      setLaunching(false);
    }
  }

  async function handleBuildSnapshot() {
    try {
      const snapName = boatSnapshot.trim() || "chromium-ready";
      await buildBoatSnapshot(swarmBase, snapName, vmType);
      const st = await fetchBoatSnapshotStatus(swarmBase);
      setSnapshotStatus(st);
    } catch (err) {
      setFeedback({
        tone: "err",
        text: err instanceof Error ? err.message : "Failed to start Boat snapshot build.",
      });
    }
  }

  async function handleToggleTrace(run: AgentRun) {
    if (expandedRunId === run.id) {
      setExpandedRunId(null);
      return;
    }
    setExpandedRunId(run.id);
    if (traceMap[run.id] || !activeEntry) return;
    setTraceMap((prev) => ({ ...prev, [run.id]: "loading" }));
    try {
      const trace = await fetchSwarmTrace(swarmBase, activeEntry.exp.id, run.id);
      setTraceMap((prev) => ({ ...prev, [run.id]: trace }));
    } catch {
      setTraceMap((prev) => ({ ...prev, [run.id]: "missing" }));
    }
  }

  const availableModels = useMemo(() => {
    if (preflight?.verda.ok && preflight.verda.models.length > 0) {
      return preflight.verda.models;
    }
    return (preflight?.default_models ?? FALLBACK_VERDA_MODELS).map((m) => m.id);
  }, [preflight]);

  const personasList = preflight?.personas ?? FALLBACK_PERSONAS;
  const isRunning = activeEntry?.exp.status === "running";
  const progressPct =
    expectedRunCount > 0 ? Math.min(100, Math.round((selectedRuns.length / expectedRunCount) * 100)) : 0;

  const winningVariant = analytics.winner;
  const firstVariant = activeEntry?.exp.variants[0] ?? null;

  return (
    <main className="sim-page">
      {/* Calm Header */}
      <header className="sim-header">
        <div>
          <div className="sim-eyebrow mono">SWARM RUNNER · REAL CREEM CHECKOUTS</div>
          <h1 className="sim-title">
            Test prices on <em>real</em> buyer agents.
          </h1>
          <p className="sim-lead">
            Launch autonomous agents against your Creem test plans and watch which price wins in real time.
          </p>
        </div>

        <div className="sim-status-row mono">
          <span className={`sim-pill ${d1DbLive ? "is-ok" : "is-warn"}`}>
            <span className={d1DbLive ? "dot-live" : "dot-amber"} />
            {d1DbLive ? "Creem D1 Live" : "Creem Seed"}
          </span>
          <span className={`sim-pill ${swarmOnline ? "is-ok" : "is-muted"}`}>
            <span className={swarmOnline ? "dot-live" : "dot-off"} />
            {swarmOnline ? "Swarm Engine Online" : "Swarm Engine Offline"}
          </span>
          <button type="button" className="ghost-btn" onClick={onBackToMap}>
            ← Price Map
          </button>
        </div>
      </header>

      {/* 3 Calm Summary Metrics */}
      <section className="sim-kpi-grid" aria-label="Experiment summary">
        <article className="sim-kpi-card">
          <div className="sim-kpi-label mono">WINNING TEST PRICE</div>
          <div className="sim-kpi-val mono">
            {winningVariant
              ? formatEuroCents(winningVariant.variant.price_cents, winningVariant.variant.currency)
              : firstVariant
                ? formatEuroCents(firstVariant.price_cents, firstVariant.currency)
                : "€3.90"}
          </div>
          <div className="sim-kpi-sub mono">
            {winningVariant
              ? `${MODEL_LABELS[winningVariant.variant.pricing_model]} · ${winningVariant.variant.units_included ?? 100} img`
              : "Run agents to find the winning price"}
          </div>
        </article>

        <article className="sim-kpi-card">
          <div className="sim-kpi-label mono">AGENTS BUYING LUMENFRAME</div>
          <div
            className={`sim-kpi-val mono ${
              analytics.validRuns > 0
                ? analytics.overallConversionPct >= 50
                  ? "is-high"
                  : analytics.overallConversionPct <= 30
                    ? "is-low"
                    : ""
                : ""
            }`}
          >
            {analytics.validRuns > 0 ? `${Math.round(analytics.overallConversionPct)}%` : "—"}
          </div>
          <div className="sim-kpi-sub mono">
            {analytics.validRuns > 0
              ? `${analytics.boughtTarget} of ${analytics.validRuns} valid runs (±${Math.round(analytics.overallCiHalfPct)}%)${isRunning ? " · streaming" : ""}`
              : `${activeEntry?.exp.variants.length ?? 4} Creem test plans ready`}
          </div>
        </article>

        <article className="sim-kpi-card">
          <div className="sim-kpi-label mono">CREEM WEBHOOK VERIFIED</div>
          <div className="sim-kpi-val mono is-high">{verifiedOrders.length} orders</div>
          <div className="sim-kpi-sub mono">
            {formatEuroCents(verifiedRevenueCents)} confirmed in test mode
          </div>
        </article>
      </section>

      {/* Clean 2-Column Workspace */}
      <div className="sim-workspace">
        {/* LEFT: Simple, Intuitive Launch Card */}
        <section className="sim-panel sim-launch" aria-label="Launch buyer swarm">
          <div className="sim-panel-head">
            <h2>New Run</h2>
            <span className="mono sim-subtle">
              {sandboxInBoat ? "Chromium Boat VM" : `HTTP · ${maxConcurrency}× parallel`}
            </span>
          </div>

          {/* 1. Runner Mode */}
          <div className="sim-field">
            <div className="sim-label mono">1. RUNNER MODE</div>
            <div className="sim-seg mono" role="tablist" aria-label="Runner mode">
              <button
                type="button"
                role="tab"
                aria-selected={!sandboxInBoat}
                className={!sandboxInBoat ? "sim-seg-btn active" : "sim-seg-btn"}
                onClick={() => handleModeSwitch(false)}
              >
                Fast HTTP
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={sandboxInBoat}
                className={sandboxInBoat ? "sim-seg-btn active" : "sim-seg-btn"}
                onClick={() => handleModeSwitch(true)}
              >
                Boat VM
              </button>
            </div>
          </div>

          {/* 2. Agent Count */}
          <div className="sim-field">
            <div className="sim-label mono">2. BUYER AGENTS</div>
            <div className="sim-preset-row mono">
              {AGENT_PRESETS.map((n) => (
                <button
                  key={n}
                  type="button"
                  className={agentCount === n ? "sim-chip active" : "sim-chip"}
                  onClick={() => setAgentCount(n)}
                >
                  {n}
                </button>
              ))}
            </div>
          </div>

          {/* 3. Creem Test Prices */}
          <div className="sim-field">
            <div className="sim-label-row mono">
              <span className="sim-label">3. CREEM TEST PRICES</span>
              <span className="sim-subtle">{variantDrafts.filter((v) => v.enabled).length} active</span>
            </div>

            <div className="sim-variant-list">
              {variantDrafts.map((v) => (
                <div key={v.draftKey} className={`sim-variant-row ${v.enabled ? "" : "is-off"}`}>
                  <label className="sim-variant-check">
                    <input
                      type="checkbox"
                      checked={v.enabled}
                      onChange={(e) => updateVariantDraft(v.draftKey, { enabled: e.target.checked })}
                    />
                    <span className="sim-variant-name">{MODEL_LABELS[v.pricing_model]}</span>
                    {v.creem_product_id ? <span className="sim-creem-badge mono">Creem</span> : null}
                  </label>

                  <div className="sim-variant-inputs mono">
                    <span className="sim-euro">€</span>
                    <input
                      type="number"
                      step="0.10"
                      min="0.10"
                      className="sim-price-input mono"
                      value={v.price_euros}
                      onChange={(e) => updateVariantDraft(v.draftKey, { price_euros: e.target.value })}
                      aria-label={`Price in euros for ${v.label}`}
                    />
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* 4. Launch CTA */}
          <button
            type="button"
            className="sim-primary-btn mono"
            disabled={launching || !swarmOnline}
            onClick={() => void handleLaunchSwarm()}
          >
            {launching ? "Launching swarm…" : `Run ${agentCount} buyer agents →`}
          </button>

          {!swarmOnline ? (
            <p className="sim-hint mono">
              Local swarm server not detected at <code>{swarmBase}</code>. Start it with{" "}
              <code>pnpm --filter @arctic/swarm run server</code> or click Reconnect below.
            </p>
          ) : null}

          {feedback ? (
            <div className={`sim-feedback mono ${feedback.tone === "err" ? "is-err" : "is-ok"}`}>
              {feedback.text}
            </div>
          ) : null}

          {/* Collapsible Advanced Settings (keeps main UI calm!) */}
          <details
            className="sim-advanced"
            open={advancedOpen}
            onToggle={(e) => setAdvancedOpen((e.target as HTMLDetailsElement).open)}
          >
            <summary className="sim-advanced-summary mono">
              <span>Advanced settings & Boat VM</span>
              <span>{advancedOpen ? "▴" : "▾"}</span>
            </summary>

            <div className="sim-advanced-body">
              <div className="sim-adv-row">
                <label className="sim-label mono" htmlFor="swarm-url-input">
                  SWARM SERVER URL
                </label>
                <div className="sim-inline-group">
                  <input
                    id="swarm-url-input"
                    type="url"
                    className="sim-input mono"
                    value={swarmBase}
                    onChange={(e) => handleSaveSwarmBase(e.target.value)}
                  />
                  <button
                    type="button"
                    className="sim-mini-btn mono"
                    disabled={preflightLoading}
                    onClick={() => void loadSwarmData()}
                  >
                    {preflightLoading ? "…" : "Reconnect"}
                  </button>
                </div>
              </div>

              <div className="sim-adv-grid">
                <label className="sim-adv-cell">
                  <span className="sim-label mono">PARALLEL WORKERS</span>
                  <input
                    type="number"
                    min={1}
                    max={25}
                    className="sim-input mono"
                    value={maxConcurrency}
                    onChange={(e) => setMaxConcurrency(Math.max(1, Number(e.target.value) || 1))}
                  />
                </label>
                <label className="sim-adv-cell">
                  <span className="sim-label mono">SEED</span>
                  <input
                    type="number"
                    className="sim-input mono"
                    value={seed}
                    onChange={(e) => setSeed(Number(e.target.value) || 42)}
                  />
                </label>
                <label className="sim-adv-cell">
                  <span className="sim-label mono">MAX STEPS</span>
                  <input
                    type="number"
                    min={4}
                    max={40}
                    className="sim-input mono"
                    value={maxSteps}
                    onChange={(e) => setMaxSteps(Math.max(4, Number(e.target.value) || 14))}
                  />
                </label>
              </div>

              {availableModels.length > 0 ? (
                <div className="sim-adv-row">
                  <div className="sim-label mono">VERDA MODELS</div>
                  <div className="sim-model-chips mono">
                    {availableModels.map((m) => (
                      <button
                        key={m}
                        type="button"
                        className={selectedModels.includes(m) ? "sim-chip active" : "sim-chip"}
                        onClick={() => toggleModel(m)}
                      >
                        {shortModelName(m)}
                      </button>
                    ))}
                  </div>
                </div>
              ) : null}

              <div className="sim-adv-grid-2">
                <label className="sim-adv-cell">
                  <span className="sim-label mono">PERSONA</span>
                  <select
                    className="sim-input mono"
                    value={personaId}
                    onChange={(e) => setPersonaId(e.target.value)}
                  >
                    <option value="">All personas (random)</option>
                    {personasList.map((p) => (
                      <option key={p.persona_id} value={p.persona_id}>
                        {p.persona_label} (€{(p.budget_cents / 100).toFixed(0)})
                      </option>
                    ))}
                  </select>
                </label>
                <label className="sim-adv-cell">
                  <span className="sim-label mono">BUDGET (€)</span>
                  <input
                    type="number"
                    placeholder="Auto"
                    className="sim-input mono"
                    value={budgetEuros}
                    onChange={(e) => setBudgetEuros(e.target.value)}
                  />
                </label>
              </div>

              <div className="sim-adv-grid-2">
                <label className="sim-adv-cell">
                  <span className="sim-label mono">PROMPT VARIANT</span>
                  <input
                    type="number"
                    placeholder="Random"
                    min={0}
                    max={Math.max(0, (preflight?.prompt_count ?? 10) - 1)}
                    className="sim-input mono"
                    value={promptVariant}
                    onChange={(e) => setPromptVariant(e.target.value)}
                  />
                </label>
                <label className="sim-adv-cell">
                  <span className="sim-label mono">TARGET ORIGIN</span>
                  <input
                    type="url"
                    className="sim-input mono"
                    value={targetOrigin}
                    onChange={(e) => setTargetOrigin(e.target.value)}
                  />
                </label>
              </div>

              <label className="sim-adv-cell">
                <span className="sim-label mono">CUSTOM MISSION (OPTIONAL)</span>
                <input
                  type="text"
                  placeholder="Leave blank for default buyer missions…"
                  className="sim-input"
                  value={customMission}
                  onChange={(e) => setCustomMission(e.target.value)}
                />
              </label>

              {sandboxInBoat ? (
                <div className="sim-boat-box">
                  <div className="sim-label mono">BOAT VM SANDBOX</div>
                  <div className="sim-adv-grid-2">
                    <label className="sim-adv-cell">
                      <span className="sim-subtle mono">VM Size</span>
                      <select
                        className="sim-input mono"
                        value={vmType}
                        onChange={(e) => setVmType(e.target.value as "small" | "default")}
                      >
                        <option value="small">small</option>
                        <option value="default">default</option>
                      </select>
                    </label>
                    <label className="sim-adv-cell">
                      <span className="sim-subtle mono">Snapshot</span>
                      <input
                        type="text"
                        placeholder="chromium-ready"
                        className="sim-input mono"
                        value={boatSnapshot}
                        onChange={(e) => setBoatSnapshot(e.target.value)}
                      />
                    </label>
                  </div>

                  <div className="sim-boat-actions mono">
                    <label className="sim-check-inline">
                      <input
                        type="checkbox"
                        checked={allowBaseImage}
                        onChange={(e) => setAllowBaseImage(e.target.checked)}
                      />
                      <span>Allow base image</span>
                    </label>
                    <button
                      type="button"
                      className="sim-mini-btn mono"
                      disabled={!swarmOnline || snapshotStatus?.status === "running"}
                      onClick={() => void handleBuildSnapshot()}
                    >
                      {snapshotStatus?.status === "running" ? "Building…" : "Build Snapshot"}
                    </button>
                  </div>
                </div>
              ) : null}
            </div>
          </details>
        </section>

        {/* RIGHT: Calm Results & Decisions */}
        <section className="sim-panel sim-results" aria-label="Experiment results">
          <div className="sim-results-bar">
            <div className="sim-exp-picker">
              <label className="sim-label mono" htmlFor="exp-select">
                EXPERIMENT
              </label>
              <select
                id="exp-select"
                className="sim-select mono"
                value={activeEntry?.exp.id ?? ""}
                onChange={(e) => {
                  setSelectedExpId(e.target.value);
                  setExpandedRunId(null);
                }}
              >
                {allExperiments.map((item) => (
                  <option key={item.exp.id} value={item.exp.id}>
                    {item.exp.name} [{item.source === "swarm" ? "SWARM" : d1DbLive ? "D1 LIVE" : "SEED"}]
                  </option>
                ))}
              </select>
            </div>

            <div className="sim-results-actions mono">
              {isRunning ? (
                <span className="sim-live-badge">
                  <span className="dot-live" />
                  LIVE · {selectedRuns.length} completed
                </span>
              ) : null}
              <button
                type="button"
                className="sim-mini-btn mono"
                onClick={() => {
                  void loadD1Data();
                  void loadSwarmData();
                  void loadActiveRuns();
                }}
              >
                Refresh
              </button>
            </div>
          </div>

          {isRunning ? (
            <div
              className="sim-progress-track"
              role="progressbar"
              aria-valuenow={progressPct}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-label="Swarm progress"
            >
              <div className="sim-progress-fill" style={{ width: `${progressPct}%` }} />
            </div>
          ) : null}

          {/* Clean 3-Tab Switcher */}
          <div className="sim-tabs mono" role="tablist">
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "summary"}
              className={activeTab === "summary" ? "sim-tab active" : "sim-tab"}
              onClick={() => setActiveTab("summary")}
            >
              Price Comparison
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "decisions"}
              className={activeTab === "decisions" ? "sim-tab active" : "sim-tab"}
              onClick={() => setActiveTab("decisions")}
            >
              Agent Decisions ({selectedRuns.length})
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "orders"}
              className={activeTab === "orders" ? "sim-tab active" : "sim-tab"}
              onClick={() => setActiveTab("orders")}
            >
              Creem Orders ({verifiedOrders.length})
            </button>
          </div>

          {/* TAB 1: Price Comparison Table */}
          {activeTab === "summary" ? (
            <div className="sim-tab-body">
              <div className="sim-table-wrap">
                <table className="sim-table">
                  <thead className="mono">
                    <tr>
                      <th>Creem Test Plan</th>
                      <th>Sample</th>
                      <th>Conversion (95% CI)</th>
                      <th>Creem Paid</th>
                    </tr>
                  </thead>
                  <tbody>
                    {analytics.variants.map((vm) => {
                      const pct = Math.round(vm.conversionPct);
                      const ciMargin = Math.round(vm.ciHalfPct);
                      return (
                        <tr key={vm.variant.id} className={vm.isWinner ? "is-winner" : ""}>
                          <td>
                            <div className="sim-plan-title">
                              <strong>{formatEuroCents(vm.variant.price_cents, vm.variant.currency)}</strong>
                              <span>{MODEL_LABELS[vm.variant.pricing_model]}</span>
                              {vm.isWinner ? <span className="sim-best-tag mono">BEST</span> : null}
                            </div>
                            <div className="sim-plan-sub mono">
                              {vm.variant.units_included
                                ? `${vm.variant.units_included} img · €${(vm.variant.price_cents / 100 / vm.variant.units_included).toFixed(3)}/img`
                                : vm.variant.label}
                              {vm.variant.creem_product_id ? " · Creem linked" : ""}
                            </div>
                          </td>

                          <td className="mono">
                            {vm.validRuns > 0 ? `${vm.boughtTarget}/${vm.validRuns}` : "—"}
                          </td>

                          <td>
                            {vm.validRuns > 0 ? (
                              <div className="sim-conv-cell">
                                <div className="sim-conv-nums mono">
                                  <strong>{pct}%</strong>
                                  <span>± {ciMargin}%</span>
                                </div>
                                <div className="sim-bar-track">
                                  <div className="sim-bar-fill" style={{ width: `${pct}%` }} />
                                </div>
                              </div>
                            ) : (
                              <span className="sim-subtle mono">Waiting for runs</span>
                            )}
                          </td>

                          <td className="mono">
                            {vm.verifiedCreemCount > 0 ? (
                              <span className="sim-verified-pill">{vm.verifiedCreemCount} verified</span>
                            ) : (
                              <span className="sim-subtle">0</span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              <div className="sim-integrity-bar mono">
                <span>
                  Blind-test integrity:{" "}
                  <strong>
                    {analytics.mentionsTestCount}/{analytics.totalRuns}
                  </strong>{" "}
                  hints leaked
                </span>
                <span>·</span>
                <span>
                  Avg model cost: <strong>{formatEuroCents(analytics.avgCostCents)}</strong>/agent
                </span>
                {activeEntry?.source === "d1" ? (
                  <>
                    <span>·</span>
                    <span>
                      {d1DbLive
                        ? "Showing live LumenFrame D1 variants — run agents on the left to test them."
                        : "Showing Creem seed variants."}
                    </span>
                  </>
                ) : null}
              </div>
            </div>
          ) : null}

          {/* TAB 2: Agent Decisions */}
          {activeTab === "decisions" ? (
            <div className="sim-tab-body">
              <div className="sim-filter-row mono">
                {(
                  [
                    ["all", "All"],
                    ["bought_target", "Bought"],
                    ["bought_competitor", "Rival"],
                    ["gave_up", "No buy"],
                  ] as const
                ).map(([key, lbl]) => (
                  <button
                    key={key}
                    type="button"
                    className={decisionFilter === key ? "sim-chip active" : "sim-chip"}
                    onClick={() => setDecisionFilter(key)}
                  >
                    {lbl}
                  </button>
                ))}
              </div>

              {runsLoading && selectedRuns.length === 0 ? (
                <div className="sim-empty mono">Loading buyer agent runs…</div>
              ) : filteredRuns.length === 0 ? (
                <div className="sim-empty">
                  No agent decisions recorded for this experiment yet. Launch a run on the left to see live
                  buyer reasoning and step traces.
                </div>
              ) : (
                <div className="sim-decision-list">
                  {filteredRuns.map((run) => {
                    const badge = outcomeBadge(run.outcome);
                    const variant = activeEntry?.exp.variants.find((v) => v.id === run.variant_id);
                    const isOpen = expandedRunId === run.id;
                    const trace = traceMap[run.id];
                    return (
                      <article key={run.id} className="sim-decision-card">
                        <div className="sim-decision-top mono">
                          <span className={`sim-outcome ${badge.cls}`}>{badge.label}</span>
                          <span>
                            {variant
                              ? `${formatEuroCents(variant.price_cents, variant.currency)} ${MODEL_LABELS[variant.pricing_model]}`
                              : run.variant_id}
                          </span>
                          <span className="sim-subtle">{shortModelName(run.agent.model)}</span>
                          <span className="sim-subtle">{formatEuroCents(Math.round(run.cost_cents))}</span>
                          <button
                            type="button"
                            className="sim-trace-btn mono"
                            onClick={() => void handleToggleTrace(run)}
                          >
                            {isOpen ? "Hide steps ▴" : "Steps ▾"}
                          </button>
                        </div>

                        <blockquote className="sim-decision-quote">
                          “{run.reason || "No reasoning note recorded."}”
                        </blockquote>

                        {isOpen ? (
                          <div className="sim-trace-box mono">
                            {trace === "loading" ? (
                              <div>Loading execution trace…</div>
                            ) : trace === "missing" || !trace ? (
                              <div>No step trace saved for this run.</div>
                            ) : (
                              trace.steps.map((s) => (
                                <div key={`${s.step}_${s.kind}`} className="sim-trace-step">
                                  <span className="sim-trace-kind">
                                    #{s.step} {s.tool_name || s.kind}
                                  </span>
                                  <span className="sim-trace-text">
                                    {s.content.slice(0, 260)}
                                    {s.content.length > 260 ? "…" : ""}
                                  </span>
                                </div>
                              ))
                            )}
                          </div>
                        ) : null}
                      </article>
                    );
                  })}
                </div>
              )}
            </div>
          ) : null}

          {/* TAB 3: Verified Creem Orders */}
          {activeTab === "orders" ? (
            <div className="sim-tab-body">
              {verifiedOrders.length === 0 ? (
                <div className="sim-empty">
                  No webhook-verified Creem orders yet. Completed agent checkouts appear here as soon as Creem
                  delivers the signed webhook.
                </div>
              ) : (
                <div className="sim-table-wrap">
                  <table className="sim-table">
                    <thead className="mono">
                      <tr>
                        <th>Creem Checkout</th>
                        <th>Variant</th>
                        <th>Amount</th>
                        <th>Status</th>
                        <th>Time</th>
                      </tr>
                    </thead>
                    <tbody className="mono">
                      {verifiedOrders.map((p) => (
                        <tr key={p.id}>
                          <td>{p.creem_checkout_id.slice(0, 18)}…</td>
                          <td>{p.variant_id}</td>
                          <td>
                            <strong>{formatEuroCents(p.amount_cents, p.currency)}</strong>
                          </td>
                          <td>
                            <span className="sim-verified-pill">VERIFIED</span>
                          </td>
                          <td className="sim-subtle">
                            {new Date(p.created_at).toLocaleString(undefined, {
                              month: "short",
                              day: "2-digit",
                              hour: "2-digit",
                              minute: "2-digit",
                            })}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          ) : null}
        </section>
      </div>
    </main>
  );
}
