import type { AgentRun, Experiment, PricingModel, Purchase, Variant } from "@arctic/contracts";
import { useCallback, useEffect, useMemo, useState } from "react";
import { fixtureAgentRuns, fixtureExperiments, fixturePurchases } from "../data/marketField.ts";
import {
  buildBoatSnapshot,
  computeExperimentAnalytics,
  DEFAULT_MOCK_TARGET_URL,
  DEFAULT_SWARM_API_BASE,
  FALLBACK_PERSONAS,
  FALLBACK_VERDA_MODELS,
  fetchBoatSnapshotStatus,
  fetchLiveMockExperiments,
  fetchLiveMockHealth,
  fetchLiveMockPurchases,
  fetchSwarmExperiments,
  fetchSwarmPreflight,
  fetchSwarmRunsForExperiment,
  fetchSwarmTrace,
  launchSwarmExperiment,
  type MockHealthPayload,
  type SwarmAgentTrace,
  type SwarmPersonaSummary,
  type SwarmPreflightResponse,
  type SwarmSnapshotStatus,
  type SwarmVariantDraft,
} from "../data/swarmClient.ts";

interface SimulationViewProps {
  onBackToMap: () => void;
}

type RightTab = "decisions" | "purchases";
type OutcomeFilter = "all" | "bought_target" | "bought_competitor" | "other";

const SWARM_URL_STORAGE_KEY = "calibre.swarm_api_url";

function loadInitialSwarmUrl(): string {
  try {
    const saved = window.localStorage.getItem(SWARM_URL_STORAGE_KEY);
    if (saved?.trim()) return saved.trim();
  } catch {
    // Ignore storage access errors in private contexts.
  }
  return DEFAULT_SWARM_API_BASE;
}

function formatEur(cents: number, currency = "EUR"): string {
  const sym = currency === "EUR" ? "€" : currency === "USD" ? "$" : `${currency} `;
  return `${sym}${(cents / 100).toFixed(2)}`;
}

function formatPerImage(variant: Variant): string {
  if (!variant.units_included || variant.units_included <= 0) {
    return `${formatEur(variant.price_cents, variant.currency)}/${variant.unit}`;
  }
  const perImg = variant.price_cents / 100 / variant.units_included;
  const sym = variant.currency === "EUR" ? "€" : variant.currency === "USD" ? "$" : `${variant.currency} `;
  return `${sym}${perImg.toFixed(3)}/img`;
}

function variantToDraft(v: Variant): SwarmVariantDraft & { enabled: boolean; draftKey: string } {
  return {
    id: v.id,
    label: v.label,
    pricing_model: v.pricing_model,
    price_cents: v.price_cents,
    currency: v.currency,
    unit: v.unit,
    units_included: v.units_included,
    billing_period: v.billing_period,
    creem_product_id: v.creem_product_id,
    enabled: true,
    draftKey: v.id,
  };
}

/**
 * /simulation — CALIBRE Swarm Control Room.
 *
 * Integrates Gioele's swarm runner (pure-HTTP fast default + opt-in Boat VM sandboxing,
 * Verda model selection, preflight checks, snapshot builder, and step-by-step trace viewer)
 * with live Cloudflare D1 mock_experiments and verified Creem mock_purchases.
 */
export function SimulationView({ onBackToMap }: SimulationViewProps) {
  // Swarm runner connection & preflight
  const [swarmApiBase, setSwarmApiBase] = useState<string>(loadInitialSwarmUrl);
  const [swarmOnline, setSwarmOnline] = useState<boolean>(false);
  const [swarmFixtureMode, setSwarmFixtureMode] = useState<boolean>(true);
  const [preflight, setPreflight] = useState<SwarmPreflightResponse | null>(null);
  const [preflightBusy, setPreflightBusy] = useState<boolean>(false);
  const [preflightError, setPreflightError] = useState<string | null>(null);

  // Live D1 mock state (always available from Cloudflare Worker DB)
  const [mockExperiments, setMockExperiments] = useState<Experiment[]>(fixtureExperiments);
  const [mockDbLive, setMockDbLive] = useState<boolean>(false);
  const [purchases, setPurchases] = useState<Purchase[]>(fixturePurchases);
  const [purchasesDbLive, setPurchasesDbLive] = useState<boolean>(false);
  const [mockHealth, setMockHealth] = useState<MockHealthPayload | null>(null);

  // Live swarm experiments & selected run results
  const [swarmExperiments, setSwarmExperiments] = useState<Experiment[]>([]);
  const [selectedExpId, setSelectedExpId] = useState<string>("");
  const [runs, setRuns] = useState<AgentRun[]>(fixtureAgentRuns);
  const [runsSource, setRunsSource] = useState<"live" | "fixture">("fixture");

  // Launch form state (matches Gioele's ba07f19 pure-HTTP default + opt-in Boat VM)
  const [sandboxInBoat, setSandboxInBoat] = useState<boolean>(false);
  const [experimentName, setExperimentName] = useState<string>("LumenFrame pricing grid");
  const [targetOrigin, setTargetOrigin] = useState<string>(DEFAULT_MOCK_TARGET_URL);
  const [agentCount, setAgentCount] = useState<number>(5);
  const [seed, setSeed] = useState<number>(42);
  const [maxSteps, setMaxSteps] = useState<number>(15);
  const [selectedModels, setSelectedModels] = useState<string[]>(["deepseek-4-1-flash-1017", "glm-5-4"]);
  const [variantDrafts, setVariantDrafts] = useState<
    Array<SwarmVariantDraft & { enabled: boolean; draftKey: string }>
  >(() => (fixtureExperiments[0]?.variants ?? []).map(variantToDraft));

  // Advanced overrides & Boat snapshot controls
  const [personaId, setPersonaId] = useState<string>("");
  const [budgetEurInput, setBudgetEurInput] = useState<string>("");
  const [promptVariantInput, setPromptVariantInput] = useState<string>("");
  const [customMission, setCustomMission] = useState<string>("");
  const [vmType, setVmType] = useState<"small" | "default" | "large" | "xlarge">("small");
  const [boatSnapshot, setBoatSnapshot] = useState<string>("shadow-market-buyer-v1");
  const [allowBaseImage, setAllowBaseImage] = useState<boolean>(false);
  const [snapshotStatus, setSnapshotStatus] = useState<SwarmSnapshotStatus | null>(null);
  const [snapshotBusy, setSnapshotBusy] = useState<boolean>(false);

  // Launch lifecycle & UI state
  const [launchBusy, setLaunchBusy] = useState<boolean>(false);
  const [launchError, setLaunchError] = useState<string | null>(null);
  const [launchInfo, setLaunchInfo] = useState<string | null>(null);
  const [rightTab, setRightTab] = useState<RightTab>("decisions");
  const [outcomeFilter, setOutcomeFilter] = useState<OutcomeFilter>("all");
  const [verifiedOnlyPurchases, setVerifiedOnlyPurchases] = useState<boolean>(false);

  // Expandable step traces
  const [expandedRunIds, setExpandedRunIds] = useState<Record<string, boolean>>({});
  const [tracesByRunId, setTracesByRunId] = useState<Record<string, SwarmAgentTrace | "loading" | string>>(
    {},
  );

  // Persist swarm URL changes
  useEffect(() => {
    try {
      window.localStorage.setItem(SWARM_URL_STORAGE_KEY, swarmApiBase);
    } catch {
      // Ignore storage errors.
    }
  }, [swarmApiBase]);

  // 1. Hydrate live D1 mock_experiments + mock_purchases + mock health
  const refreshMockD1 = useCallback(async () => {
    const [expRes, purRes, healthRes] = await Promise.allSettled([
      fetchLiveMockExperiments(),
      fetchLiveMockPurchases(),
      fetchLiveMockHealth(targetOrigin),
    ]);

    if (expRes.status === "fulfilled" && expRes.value.experiments.length > 0) {
      setMockExperiments(expRes.value.experiments);
      setMockDbLive(expRes.value.db_live);
      // Pre-populate editable variant grid from the latest live D1 experiment on first load
      setVariantDrafts((prev) => {
        const isStillFixture = prev.some((v) => v.id === "var_credits500" && !v.creem_product_id);
        const latest = expRes.value.experiments[0];
        if (latest && (prev.length === 0 || isStillFixture)) {
          return latest.variants.map(variantToDraft);
        }
        return prev;
      });
    }

    if (purRes.status === "fulfilled") {
      if (purRes.value.db_live) {
        setPurchases(purRes.value.purchases);
        setPurchasesDbLive(true);
      }
    }

    if (healthRes.status === "fulfilled") {
      setMockHealth(healthRes.value);
    }
  }, [targetOrigin]);

  // 2. Hydrate live swarm experiments & runs
  const refreshSwarmData = useCallback(
    async (preferredExpId?: string) => {
      try {
        const { fixture_mode, experiments } = await fetchSwarmExperiments(swarmApiBase);
        setSwarmOnline(true);
        setSwarmFixtureMode(fixture_mode);
        setSwarmExperiments(experiments);

        const targetId = preferredExpId || selectedExpId || experiments[0]?.id || "";
        if (targetId) {
          setSelectedExpId(targetId);
          const runData = await fetchSwarmRunsForExperiment(swarmApiBase, targetId);
          setRuns(runData.runs);
          setRunsSource(runData.fixture_mode ? "fixture" : "live");
        }
      } catch {
        setSwarmOnline(false);
      }
    },
    [swarmApiBase, selectedExpId],
  );

  const runPreflight = useCallback(async () => {
    setPreflightBusy(true);
    setPreflightError(null);
    try {
      const data = await fetchSwarmPreflight(swarmApiBase);
      setPreflight(data);
      setSwarmOnline(true);
      if (data.env.boat_snapshot) {
        setBoatSnapshot(data.env.boat_snapshot);
      }
      if (data.verda.ok && data.verda.models.length > 0) {
        const liveModels = data.verda.models;
        const liveSet = new Set(liveModels);
        setSelectedModels((prev) => {
          const kept = prev.filter((m) => liveSet.has(m));
          return kept.length > 0 ? kept : liveModels.slice(0, 2);
        });
      }
      await refreshSwarmData();
    } catch (err) {
      setSwarmOnline(false);
      setPreflight(null);
      setPreflightError(
        err instanceof Error
          ? `Swarm API unreachable at ${swarmApiBase} (${err.message}). Start locally with: node swarm/src/server/server.ts`
          : "Swarm API unreachable.",
      );
    } finally {
      setPreflightBusy(false);
    }
  }, [swarmApiBase, refreshSwarmData]);

  useEffect(() => {
    void refreshMockD1();
    void runPreflight();
  }, [refreshMockD1, runPreflight]);

  // Combined experiment list (live swarm experiments first, then D1 mock experiments, then fixtures)
  const availableExperiments = useMemo(() => {
    if (swarmOnline && swarmExperiments.length > 0) {
      return swarmExperiments;
    }
    if (mockDbLive && mockExperiments.length > 0) {
      return mockExperiments;
    }
    return fixtureExperiments;
  }, [swarmOnline, swarmExperiments, mockDbLive, mockExperiments]);

  const activeExperiment = useMemo(() => {
    return (
      availableExperiments.find((e) => e.id === selectedExpId) ??
      availableExperiments[0] ??
      fixtureExperiments[0] ??
      null
    );
  }, [availableExperiments, selectedExpId]);

  const isRunningExperiment = activeExperiment?.status === "running";

  // Poll while an experiment is running on the swarm server (and keep D1 Creem webhooks fresh)
  useEffect(() => {
    if (!swarmOnline || !isRunningExperiment || !activeExperiment) return;
    const timer = window.setInterval(() => {
      void refreshSwarmData(activeExperiment.id);
      void refreshMockD1();
    }, 2500);
    return () => window.clearInterval(timer);
  }, [swarmOnline, isRunningExperiment, activeExperiment, refreshSwarmData, refreshMockD1]);

  // Poll Boat snapshot build while running
  useEffect(() => {
    if (!swarmOnline || snapshotStatus?.status !== "running") return;
    const timer = window.setInterval(() => {
      void fetchBoatSnapshotStatus(swarmApiBase)
        .then((st) => {
          setSnapshotStatus(st);
          if (st.status === "done" && st.result?.snapshotName) {
            setBoatSnapshot(st.result.snapshotName);
          }
        })
        .catch(() => {});
    }, 2500);
    return () => window.clearInterval(timer);
  }, [swarmOnline, snapshotStatus?.status, swarmApiBase]);

  // Compute executive pricing analytics (conversion, Wilson 95% CI, expected revenue, robustness)
  const analytics = useMemo(
    () => computeExperimentAnalytics(activeExperiment, runs, purchases),
    [activeExperiment, runs, purchases],
  );

  const verifiedPurchases = useMemo(
    () => purchases.filter((p) => p.verified && p.status === "paid"),
    [purchases],
  );
  const verifiedRevenueCents = useMemo(
    () => verifiedPurchases.reduce((sum, p) => sum + p.amount_cents, 0),
    [verifiedPurchases],
  );

  const displayedPurchases = useMemo(
    () => (verifiedOnlyPurchases ? purchases.filter((p) => p.verified) : purchases),
    [purchases, verifiedOnlyPurchases],
  );

  const filteredRuns = useMemo(() => {
    if (outcomeFilter === "all") return runs;
    if (outcomeFilter === "bought_target") return runs.filter((r) => r.outcome === "bought_target");
    if (outcomeFilter === "bought_competitor") return runs.filter((r) => r.outcome === "bought_competitor");
    return runs.filter(
      (r) => r.outcome === "built_it_myself" || r.outcome === "gave_up" || r.outcome === "error",
    );
  }, [runs, outcomeFilter]);

  const modelChoices = useMemo(() => {
    if (preflight?.verda.ok && preflight.verda.models.length > 0) {
      return preflight.verda.models.map((id) => ({
        id,
        label: preflight.default_models.find((m) => m.id === id)?.label ?? id,
      }));
    }
    return FALLBACK_VERDA_MODELS.map((m) => ({ id: m.id, label: m.label }));
  }, [preflight]);

  const personaChoices: SwarmPersonaSummary[] = preflight?.personas ?? FALLBACK_PERSONAS;

  function toggleModel(modelId: string) {
    setSelectedModels((prev) =>
      prev.includes(modelId)
        ? prev.length > 1
          ? prev.filter((id) => id !== modelId)
          : prev
        : [...prev, modelId],
    );
  }

  function updateVariantPrice(index: number, eurText: string) {
    const parsed = Number.parseFloat(eurText);
    const cents = Number.isFinite(parsed) && parsed >= 0 ? Math.round(parsed * 100) : 100;
    setVariantDrafts((prev) =>
      prev.map((v, i) => (i === index ? { ...v, price_cents: Math.max(100, cents) } : v)),
    );
  }

  function toggleVariantEnabled(index: number) {
    setVariantDrafts((prev) => prev.map((v, i) => (i === index ? { ...v, enabled: !v.enabled } : v)));
  }

  function addCustomVariant() {
    const idx = variantDrafts.length + 1;
    setVariantDrafts((prev) => [
      ...prev,
      {
        label: `Custom Pack #${idx} (100 images)`,
        pricing_model: "credits" as PricingModel,
        price_cents: 490,
        currency: "EUR",
        unit: "100 images",
        units_included: 100,
        billing_period: null,
        creem_product_id: null,
        enabled: true,
        draftKey: `custom_${Date.now()}_${idx}`,
      },
    ]);
  }

  async function handleSelectExperiment(expId: string) {
    setSelectedExpId(expId);
    setExpandedRunIds({});
    if (!swarmOnline) return;
    try {
      const data = await fetchSwarmRunsForExperiment(swarmApiBase, expId);
      setRuns(data.runs);
      setRunsSource(data.fixture_mode ? "fixture" : "live");
    } catch {
      // Keep previous runs on transient error.
    }
  }

  async function handleLaunchSwarm() {
    setLaunchError(null);
    setLaunchInfo(null);

    const activeVariants = variantDrafts
      .filter((v) => v.enabled)
      .map(({ enabled: _ignored, draftKey: _key, ...rest }) => rest);
    if (activeVariants.length === 0) {
      setLaunchError("Enable at least one pricing variant before launching.");
      return;
    }

    setLaunchBusy(true);
    try {
      const payload = {
        name: experimentName.trim() || `Swarm run (${sandboxInBoat ? "Boat VM" : "Pure-HTTP"})`,
        sandbox_in_boat: sandboxInBoat,
        agent_count: agentCount,
        seed,
        max_steps: maxSteps,
        models: selectedModels,
        target_origin: targetOrigin.trim(),
        variants: activeVariants,
        ...(personaId ? { persona_id: personaId } : {}),
        ...(budgetEurInput.trim()
          ? { budget_cents: Math.round(Number.parseFloat(budgetEurInput) * 100) }
          : {}),
        ...(promptVariantInput !== "" ? { prompt_variant: Number(promptVariantInput) } : {}),
        ...(customMission.trim() ? { missions: [customMission.trim()] } : {}),
        ...(sandboxInBoat
          ? {
              vm_type: vmType,
              boat_snapshot: boatSnapshot.trim() || undefined,
              allow_base_image: allowBaseImage,
            }
          : {}),
      };

      const started = await launchSwarmExperiment(swarmApiBase, payload);
      setSelectedExpId(started.experiment.id);
      setLaunchInfo(
        `Started ${started.experiment.id} (${agentCount} agents · ${sandboxInBoat ? "Boat VM Chromium" : "Pure-HTTP fast mode"} · seed ${seed}). Polling live results every 2.5s…`,
      );
      await refreshSwarmData(started.experiment.id);
      await refreshMockD1();
    } catch (err) {
      setLaunchError(err instanceof Error ? err.message : "Failed to launch swarm.");
    } finally {
      setLaunchBusy(false);
    }
  }

  async function handleBuildSnapshot() {
    setSnapshotBusy(true);
    setLaunchError(null);
    try {
      const safeSize = vmType === "default" ? "default" : "small";
      await buildBoatSnapshot(swarmApiBase, boatSnapshot.trim() || "shadow-market-buyer-v1", safeSize);
      const st = await fetchBoatSnapshotStatus(swarmApiBase);
      setSnapshotStatus(st);
    } catch (err) {
      setLaunchError(err instanceof Error ? err.message : "Snapshot build failed.");
    } finally {
      setSnapshotBusy(false);
    }
  }

  async function handleToggleTrace(run: AgentRun) {
    const nextOpen = !expandedRunIds[run.id];
    setExpandedRunIds((prev) => ({ ...prev, [run.id]: nextOpen }));
    if (!nextOpen || tracesByRunId[run.id]) return;

    if (!swarmOnline) {
      setTracesByRunId((prev) => ({
        ...prev,
        [run.id]: "Step traces require a running local swarm server (node swarm/src/server/server.ts).",
      }));
      return;
    }

    setTracesByRunId((prev) => ({ ...prev, [run.id]: "loading" }));
    try {
      const trace = await fetchSwarmTrace(swarmApiBase, run.experiment_id, run.id);
      setTracesByRunId((prev) => ({ ...prev, [run.id]: trace }));
    } catch (err) {
      setTracesByRunId((prev) => ({
        ...prev,
        [run.id]: err instanceof Error ? err.message : "Trace unavailable.",
      }));
    }
  }

  const creemLiveReady = Boolean(mockHealth?.creem_configured && mockHealth?.creem_webhook_configured);

  return (
    <main className="sim-page">
      {/* HEADER */}
      <div className="sim-head">
        <div>
          <div className="sim-kicker mono">
            SIM2REAL SWARM RUNNER · PURE-HTTP OR BOAT VM · CREEM TEST MODE
          </div>
          <h1>
            Test your price on <em>autonomous</em> buyers.
          </h1>
        </div>

        <div className="sim-head-actions mono">
          <span className="sim-badge">
            <span className={purchasesDbLive ? "dot-live" : "dot-amber"} />
            {purchasesDbLive ? `D1 LIVE · ${verifiedPurchases.length} CREEM VERIFIED` : "D1 FIXTURE FALLBACK"}
          </span>
          <span className="sim-badge">
            <span className={swarmOnline ? "dot-live" : "dot-amber"} />
            {swarmOnline
              ? swarmFixtureMode
                ? "SWARM ONLINE · FIXTURES"
                : "SWARM ONLINE · LIVE"
              : "SWARM OFFLINE · FIXTURE"}
          </span>
          <button
            type="button"
            className="ghost-btn"
            onClick={() => {
              void refreshMockD1();
              void runPreflight();
            }}
          >
            Refresh
          </button>
          <button type="button" className="ghost-btn" onClick={onBackToMap}>
            ← Price Map
          </button>
        </div>
      </div>

      {/* EXECUTIVE FINDINGS STRIP (The pitch numbers at a glance) */}
      <section className="sim-kpi-strip" aria-label="Experiment findings summary">
        <div className="sim-kpi-card">
          <div className="sim-kpi-lbl mono">RECOMMENDED VARIANT</div>
          {analytics.winner ? (
            <>
              <div className="sim-kpi-val">
                {formatEur(analytics.winner.variant.price_cents, analytics.winner.variant.currency)}{" "}
                <span className="sim-kpi-unit mono">{analytics.winner.variant.pricing_model}</span>
              </div>
              <div className="sim-kpi-sub mono">
                {analytics.winner.variant.label} · {formatPerImage(analytics.winner.variant)}
              </div>
            </>
          ) : (
            <>
              <div className="sim-kpi-val">Awaiting runs</div>
              <div className="sim-kpi-sub mono">Launch a swarm to rank variants</div>
            </>
          )}
        </div>

        <div className="sim-kpi-card">
          <div className="sim-kpi-lbl mono">
            TARGET MARKET CUT ({runsSource === "live" ? "LIVE" : "FIXTURE"})
          </div>
          <div className="sim-kpi-val mono">
            <span
              className={
                analytics.overallConversionPct >= 50
                  ? "is-high"
                  : analytics.overallConversionPct <= 30 && analytics.validRuns > 0
                    ? "is-low"
                    : ""
              }
            >
              {analytics.overallConversionPct.toFixed(1)}%
            </span>
            <span className="sim-kpi-ci"> ± {analytics.overallCiHalfPct.toFixed(1)}%</span>
          </div>
          <div className="sim-kpi-sub mono">
            n={analytics.validRuns} valid · {analytics.boughtTarget} target · {analytics.boughtCompetitor}{" "}
            rival · {analytics.builtMyself} DIY
          </div>
        </div>

        <div className="sim-kpi-card">
          <div className="sim-kpi-lbl mono">VERIFIED CREEM CHECKOUTS (D1)</div>
          <div className="sim-kpi-val mono is-high">
            {verifiedPurchases.length}
            <span className="sim-kpi-ci"> · {formatEur(verifiedRevenueCents)}</span>
          </div>
          <div className="sim-kpi-sub mono">
            {creemLiveReady
              ? "Webhook HMAC-SHA256 active · Creem test mode"
              : `${purchases.length} total orders recorded in D1`}
          </div>
        </div>

        <div className="sim-kpi-card">
          <div className="sim-kpi-lbl mono">INTEGRITY &amp; INFERENCE COST</div>
          <div className="sim-kpi-val mono">
            {analytics.mentionsTestCount}/{analytics.totalRuns}
            <span className="sim-kpi-ci"> test hints</span>
          </div>
          <div className="sim-kpi-sub mono">
            {analytics.paraphrasesEvaluated > 0
              ? `Robustness ${analytics.paraphrasesConsistent}/${analytics.paraphrasesEvaluated} paraphrases · `
              : ""}
            Avg {formatEur(analytics.avgCostCents)}/agent
          </div>
        </div>
      </section>

      {/* VARIANT COMPARISON ANALYTICS TABLE */}
      {analytics.variants.length > 0 ? (
        <section className="sim-panel sim-matrix-panel">
          <div className="sim-panel-head">
            <div
              className="sim-panel-title mono"
              style={{ marginBottom: 0, paddingBottom: 0, border: "none" }}
            >
              VARIANT COMPARISON · {activeExperiment?.name ?? "EXPERIMENT"} ({activeExperiment?.id})
            </div>
            <span className="sim-inline-meta mono">
              Seed {activeExperiment?.seed ?? seed} · Assignment:{" "}
              {activeExperiment?.assignment ?? "uniform_random"} ·{" "}
              {runsSource === "live" ? "LIVE SWARM" : "FIXTURE RUNS"}
            </span>
          </div>

          <div className="sim-matrix-wrap">
            <table className="sim-matrix mono">
              <thead>
                <tr>
                  <th>VARIANT</th>
                  <th>MODEL</th>
                  <th>PRICE</th>
                  <th>CREEM TEST PRODUCT</th>
                  <th>SAMPLE</th>
                  <th>TARGET CUT (95% CI)</th>
                  <th>REV / 100 AGENTS</th>
                  <th>CREEM VERIFIED</th>
                </tr>
              </thead>
              <tbody>
                {analytics.variants.map((m) => (
                  <tr key={m.variant.id} className={m.isWinner ? "is-winner" : ""}>
                    <td className="sim-td-label">
                      <span className="sv-label">{m.variant.label}</span>
                      {m.isWinner ? <span className="sim-tag-win">WINNER</span> : null}
                    </td>
                    <td>{m.variant.pricing_model}</td>
                    <td>
                      <strong>{formatEur(m.variant.price_cents, m.variant.currency)}</strong>
                      <div className="sim-td-sub">{formatPerImage(m.variant)}</div>
                    </td>
                    <td>{m.variant.creem_product_id ?? "auto on launch"}</td>
                    <td>
                      n={m.validRuns}
                      {m.errors > 0 ? ` (${m.errors} err)` : ""}
                    </td>
                    <td
                      className={
                        m.conversionPct >= 50
                          ? "is-high"
                          : m.validRuns > 0 && m.conversionPct <= 25
                            ? "is-low"
                            : ""
                      }
                    >
                      {m.validRuns > 0 ? `${m.conversionPct.toFixed(1)}% ± ${m.ciHalfPct.toFixed(1)}%` : "—"}
                    </td>
                    <td>
                      {m.validRuns > 0 ? formatEur(m.expectedRevenuePer100Cents, m.variant.currency) : "—"}
                    </td>
                    <td className={m.verifiedCreemCount > 0 ? "is-high" : ""}>
                      {m.verifiedCreemCount > 0
                        ? `${m.verifiedCreemCount} (${formatEur(m.verifiedCreemCents, m.variant.currency)})`
                        : "0"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ) : null}

      {/* MAIN 2-COLUMN CONTROL ROOM */}
      <div className="sim-grid">
        {/* LEFT COLUMN: Launch Config + Gioele's Pure-HTTP / Boat VM Workbench */}
        <section className="sim-panel">
          <div className="sim-panel-title mono">01 · EXPERIMENT LAUNCHER &amp; PREFLIGHT</div>

          {/* Execution Mode Toggle (Gioele ba07f19: default Pure-HTTP, opt-in Boat VM) */}
          <div className="sim-field">
            <span className="sim-label-text mono">EXECUTION ENGINE</span>
            <div className="sim-seg-2 mono" role="tablist" aria-label="Execution mode">
              <button
                type="button"
                role="tab"
                aria-selected={!sandboxInBoat}
                className={!sandboxInBoat ? "mode-btn active" : "mode-btn"}
                onClick={() => setSandboxInBoat(false)}
              >
                Pure-HTTP (Fast · Default)
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={sandboxInBoat}
                className={sandboxInBoat ? "mode-btn active" : "mode-btn"}
                onClick={() => setSandboxInBoat(true)}
              >
                Boat VM Sandbox (Chromium)
              </button>
            </div>
            <div className="sim-hint">
              {sandboxInBoat
                ? "Forks one isolated Ubuntu VM per agent with Playwright Chromium & full Creem card checkout."
                : "Runs agents directly over HTTP with <a href> / <form> checkout parsing — zero VM boot latency."}
            </div>
          </div>

          {/* Swarm API Endpoint + Preflight Status */}
          <div className="sim-field">
            <label htmlFor="sim-swarm-url" className="mono">
              SWARM RUNNER API (`node swarm/src/server/server.ts`)
            </label>
            <div className="sim-inline-row">
              <input
                id="sim-swarm-url"
                type="url"
                value={swarmApiBase}
                onChange={(e) => setSwarmApiBase(e.target.value)}
                className="sim-input mono"
                style={{ flex: 1 }}
              />
              <button
                type="button"
                className="ghost-btn mono"
                disabled={preflightBusy}
                onClick={() => void runPreflight()}
              >
                {preflightBusy ? "Checking…" : "Preflight"}
              </button>
            </div>
          </div>

          {/* Live Readiness Chips */}
          <div className="sim-chips mono">
            <span className={`sim-chip ${preflight?.verda.ok ? "ok" : "warn"}`}>
              VERDA: {preflight?.verda.ok ? `${preflight.verda.models.length} MODELS` : "UNCHECKED"}
            </span>
            <span className={`sim-chip ${creemLiveReady ? "ok" : "warn"}`}>
              LUMENFRAME: {creemLiveReady ? "CREEM TEST LIVE" : mockHealth?.ok ? "ONLINE" : "CHECK"}
            </span>
            <span className={`sim-chip ${preflight?.boat.ok ? "ok" : ""}`}>
              BOAT:{" "}
              {preflight?.boat.ok
                ? `${preflight.boat.limits.currentSandboxes}/${preflight.boat.limits.maxConcurrent} VMs`
                : sandboxInBoat
                  ? "KEY NEEDED"
                  : "OPT-IN"}
            </span>
          </div>

          {preflightError ? <div className="sim-notice sim-notice-warn mono">{preflightError}</div> : null}

          <div className="sim-field" style={{ marginTop: "14px" }}>
            <label htmlFor="sim-exp-name" className="mono">
              EXPERIMENT NAME
            </label>
            <input
              id="sim-exp-name"
              type="text"
              value={experimentName}
              onChange={(e) => setExperimentName(e.target.value)}
              className="sim-input"
            />
          </div>

          <div className="sim-row-3">
            <div className="sim-field">
              <label htmlFor="sim-agents" className="mono">
                AGENTS
              </label>
              <select
                id="sim-agents"
                value={agentCount}
                onChange={(e) => setAgentCount(Number(e.target.value))}
                className="sim-input mono"
              >
                <option value={1}>1 (smoke)</option>
                <option value={3}>3</option>
                <option value={5}>5</option>
                <option value={10}>10 (stage live)</option>
                <option value={20}>20</option>
                <option value={30}>30</option>
                <option value={50}>50 (full grid)</option>
              </select>
            </div>

            <div className="sim-field">
              <label htmlFor="sim-seed" className="mono">
                SEED
              </label>
              <input
                id="sim-seed"
                type="number"
                value={seed}
                onChange={(e) => setSeed(Number(e.target.value))}
                className="sim-input mono"
              />
            </div>

            <div className="sim-field">
              <label htmlFor="sim-steps" className="mono">
                MAX STEPS
              </label>
              <input
                id="sim-steps"
                type="number"
                min={3}
                max={30}
                value={maxSteps}
                onChange={(e) => setMaxSteps(Number(e.target.value))}
                className="sim-input mono"
              />
            </div>
          </div>

          {/* Verda Model Roster Multi-Select */}
          <div className="sim-field">
            <span className="sim-label-text mono">VERDA OPEN-WEIGHT MODELS</span>
            <div className="sim-model-grid mono">
              {modelChoices.map((m) => {
                const active = selectedModels.includes(m.id);
                return (
                  <button
                    key={m.id}
                    type="button"
                    className={active ? "sim-model-btn active" : "sim-model-btn"}
                    onClick={() => toggleModel(m.id)}
                  >
                    {active ? "■ " : "□ "}
                    {m.id}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Editable Fixed-Price Variants (Hydrated from Live D1) */}
          <div className="sim-subhead-row">
            <span className="sim-subhead mono" style={{ margin: 0 }}>
              FIXED-PRICE VARIANTS ({mockDbLive ? "FROM LIVE D1" : "FIXTURE"})
            </span>
            <button type="button" className="sim-mini-link mono" onClick={addCustomVariant}>
              + Add variant
            </button>
          </div>
          <div className="sim-variants">
            {variantDrafts.map((v, idx) => (
              <div key={v.draftKey} className={`sim-var-row ${v.enabled ? "" : "is-disabled"}`}>
                <label className="sim-var-check">
                  <input type="checkbox" checked={v.enabled} onChange={() => toggleVariantEnabled(idx)} />
                  <div>
                    <div className="sv-label">{v.label}</div>
                    <div className="sv-meta mono">
                      {v.pricing_model} · {v.unit} · {v.creem_product_id ?? "new Creem product"}
                    </div>
                  </div>
                </label>
                <div className="sim-price-edit mono">
                  <span>€</span>
                  <input
                    type="number"
                    step="0.10"
                    min="1.00"
                    value={(v.price_cents / 100).toFixed(2)}
                    onChange={(e) => updateVariantPrice(idx, e.target.value)}
                    aria-label={`Price in EUR for ${v.label}`}
                    className="sim-price-input mono"
                  />
                </div>
              </div>
            ))}
          </div>

          {/* Collapsible Advanced Overrides & Boat Snapshot */}
          <details className="sim-details" open={sandboxInBoat}>
            <summary className="mono">
              ADVANCED OVERRIDES{sandboxInBoat ? " & BOAT VM SNAPSHOT" : " (PERSONA, BUDGET, PARAPHRASE)"}
            </summary>
            <div className="sim-details-body">
              <div className="sim-field">
                <label htmlFor="sim-target" className="mono">
                  TARGET PRODUCT ORIGIN (NEUTRAL SEARCH SPLICE)
                </label>
                <input
                  id="sim-target"
                  type="url"
                  value={targetOrigin}
                  onChange={(e) => setTargetOrigin(e.target.value)}
                  className="sim-input mono"
                />
              </div>

              <div className="sim-row-2">
                <div className="sim-field">
                  <label htmlFor="sim-persona" className="mono">
                    PERSONA OVERRIDE
                  </label>
                  <select
                    id="sim-persona"
                    value={personaId}
                    onChange={(e) => setPersonaId(e.target.value)}
                    className="sim-input mono"
                  >
                    <option value="">All personas (seeded spread)</option>
                    {personaChoices.map((p) => (
                      <option key={p.persona_id} value={p.persona_id}>
                        {p.persona_id} (€{(p.budget_cents / 100).toFixed(0)})
                      </option>
                    ))}
                  </select>
                </div>

                <div className="sim-field">
                  <label htmlFor="sim-budget" className="mono">
                    BUDGET € (OPT)
                  </label>
                  <input
                    id="sim-budget"
                    type="number"
                    min="1"
                    placeholder="Auto"
                    value={budgetEurInput}
                    onChange={(e) => setBudgetEurInput(e.target.value)}
                    className="sim-input mono"
                  />
                </div>
              </div>

              <div className="sim-row-2">
                <div className="sim-field">
                  <label htmlFor="sim-mission" className="mono">
                    CUSTOM MISSION (OPTIONAL, ZERO TARGET HINTS)
                  </label>
                  <input
                    id="sim-mission"
                    type="text"
                    placeholder="Leave blank to rotate default missions"
                    value={customMission}
                    onChange={(e) => setCustomMission(e.target.value)}
                    className="sim-input"
                  />
                </div>

                <div className="sim-field">
                  <label htmlFor="sim-paraphrase" className="mono">
                    PARAPHRASE
                  </label>
                  <select
                    id="sim-paraphrase"
                    value={promptVariantInput}
                    onChange={(e) => setPromptVariantInput(e.target.value)}
                    className="sim-input mono"
                  >
                    <option value="">All 5 (0–4)</option>
                    <option value="0">#0</option>
                    <option value="1">#1</option>
                    <option value="2">#2</option>
                    <option value="3">#3</option>
                    <option value="4">#4</option>
                  </select>
                </div>
              </div>

              {sandboxInBoat ? (
                <div className="sim-boat-box">
                  <div className="sim-subhead mono" style={{ marginTop: 0 }}>
                    BOAT VM SANDBOX SETTINGS
                  </div>
                  <div className="sim-row-2">
                    <div className="sim-field">
                      <label htmlFor="sim-snapshot" className="mono">
                        GOLDEN SNAPSHOT NAME
                      </label>
                      <input
                        id="sim-snapshot"
                        type="text"
                        value={boatSnapshot}
                        onChange={(e) => setBoatSnapshot(e.target.value)}
                        className="sim-input mono"
                      />
                    </div>
                    <div className="sim-field">
                      <label htmlFor="sim-vm" className="mono">
                        VM SIZE
                      </label>
                      <select
                        id="sim-vm"
                        value={vmType}
                        onChange={(e) =>
                          setVmType(e.target.value as "small" | "default" | "large" | "xlarge")
                        }
                        className="sim-input mono"
                      >
                        <option value="small">small (2 vCPU)</option>
                        <option value="default">default (4 vCPU)</option>
                        <option value="large">large</option>
                      </select>
                    </div>
                  </div>
                  <div className="sim-inline-row" style={{ justifyContent: "space-between" }}>
                    <label className="sim-inline-check mono">
                      <input
                        type="checkbox"
                        checked={allowBaseImage}
                        onChange={(e) => setAllowBaseImage(e.target.checked)}
                      />
                      Allow base image
                    </label>
                    <button
                      type="button"
                      className="ghost-btn mono"
                      disabled={snapshotBusy || !swarmOnline}
                      onClick={() => void handleBuildSnapshot()}
                    >
                      {snapshotBusy || snapshotStatus?.status === "running"
                        ? "Building snapshot…"
                        : "Build Golden Snapshot"}
                    </button>
                  </div>
                  {snapshotStatus && snapshotStatus.status !== "idle" ? (
                    <div className="sim-notice mono">
                      Snapshot: <strong>{snapshotStatus.status}</strong>
                      {snapshotStatus.error ? ` — ${snapshotStatus.error}` : ""}
                      {snapshotStatus.logs.length > 0 ? `\n${snapshotStatus.logs.slice(-4).join("\n")}` : ""}
                    </div>
                  ) : null}
                </div>
              ) : null}
            </div>
          </details>

          <button
            type="button"
            className="sim-launch-btn mono"
            disabled={launchBusy || !swarmOnline}
            onClick={() => void handleLaunchSwarm()}
          >
            {launchBusy
              ? "Launching experiment…"
              : !swarmOnline
                ? "Start local swarm server to launch (`node swarm/src/server/server.ts`)"
                : sandboxInBoat
                  ? `Run ${agentCount}-agent Boat VM swarm →`
                  : `Run ${agentCount}-agent Pure-HTTP swarm →`}
          </button>

          {launchError ? <div className="sim-notice sim-notice-err mono">{launchError}</div> : null}
          {launchInfo ? <div className="sim-notice mono">{launchInfo}</div> : null}
        </section>

        {/* RIGHT COLUMN: Live Decisions, Step Traces & Verified Creem Ledger */}
        <section className="sim-panel">
          <div className="sim-panel-head">
            <div
              className="sim-panel-title mono"
              style={{ marginBottom: 0, paddingBottom: 0, border: "none" }}
            >
              02 · BUYER AGENT DECISIONS &amp; CREEM LEDGER
            </div>
            <div className="sim-inline-row">
              <select
                aria-label="Select experiment"
                value={activeExperiment?.id ?? ""}
                onChange={(e) => void handleSelectExperiment(e.target.value)}
                className="sim-select-compact mono"
              >
                {availableExperiments.map((exp) => (
                  <option key={exp.id} value={exp.id}>
                    {exp.id} · {exp.name} ({exp.status})
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="sim-seg-2 mono" style={{ marginTop: "14px", marginBottom: "16px" }} role="tablist">
            <button
              type="button"
              role="tab"
              aria-selected={rightTab === "decisions"}
              className={rightTab === "decisions" ? "mode-btn active" : "mode-btn"}
              onClick={() => setRightTab("decisions")}
            >
              Agent Decisions ({runs.length} {runsSource === "live" ? "live" : "fixture"})
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={rightTab === "purchases"}
              className={rightTab === "purchases" ? "mode-btn active" : "mode-btn"}
              onClick={() => setRightTab("purchases")}
            >
              Creem Webhooks ({verifiedPurchases.length} verified / {purchases.length} total)
            </button>
          </div>

          {rightTab === "decisions" ? (
            <>
              <div className="sim-filter-row mono">
                {(
                  [
                    ["all", `All (${runs.length})`],
                    ["bought_target", `Target (${analytics.boughtTarget})`],
                    ["bought_competitor", `Rivals (${analytics.boughtCompetitor})`],
                    ["other", `DIY / Err (${analytics.builtMyself + analytics.errors})`],
                  ] as Array<[OutcomeFilter, string]>
                ).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    className={outcomeFilter === key ? "sim-filter-btn active" : "sim-filter-btn"}
                    onClick={() => setOutcomeFilter(key)}
                  >
                    {label}
                  </button>
                ))}
              </div>

              <div className="sim-table">
                {filteredRuns.length === 0 ? (
                  <div className="sim-empty mono">
                    {isRunningExperiment
                      ? "Agents are running… completed decisions will stream in automatically."
                      : "No agent runs match this filter yet."}
                  </div>
                ) : (
                  filteredRuns.map((run) => {
                    const isExpanded = Boolean(expandedRunIds[run.id]);
                    const traceData = tracesByRunId[run.id];
                    const outcomeClass =
                      run.outcome === "bought_target" ? "is-high" : run.outcome === "error" ? "is-low" : "";

                    return (
                      <div key={run.id} className="sim-trace">
                        <div className="st-top mono">
                          <span>
                            <strong>{run.id}</strong> · {run.variant_id} · {run.agent.model} · paraphrase #
                            {run.agent.prompt_variant}
                          </span>
                          <span className={outcomeClass}>{run.outcome ?? "running"}</span>
                        </div>

                        <div className="st-mission">
                          {run.mission}{" "}
                          <span className="st-persona mono">
                            ({run.agent.persona_label} · cap {formatEur(run.agent.budget_cents)})
                          </span>
                        </div>

                        <div className="st-reason">“{run.reason}”</div>

                        {run.vendors_seen.length > 0 ? (
                          <div className="st-vendors mono">
                            {run.vendors_seen.slice(0, 6).map((v) => (
                              <span key={v} className="st-vendor-chip">
                                {v}
                              </span>
                            ))}
                          </div>
                        ) : null}

                        <div className="st-foot mono">
                          <span>
                            Chosen: <strong>{run.chosen_vendor ?? "none"}</strong>
                          </span>
                          <span>
                            Mentions test:{" "}
                            <strong className={run.mentions_test ? "is-low" : "is-high"}>
                              {run.mentions_test ? "YES" : "NO"}
                            </strong>
                          </span>
                          <span>
                            {run.tokens_in + run.tokens_out > 0
                              ? `${(run.tokens_in + run.tokens_out).toLocaleString()} tok · `
                              : ""}
                            {formatEur(run.cost_cents)}
                          </span>
                          <button
                            type="button"
                            className="sim-mini-link mono"
                            onClick={() => void handleToggleTrace(run)}
                          >
                            {isExpanded ? "Hide trace ▲" : "Inspect trace ▼"}
                          </button>
                        </div>

                        {isExpanded ? (
                          <div className="sim-trace-drawer">
                            {traceData === "loading" ? (
                              <div className="mono sim-trace-msg">Loading step trace…</div>
                            ) : typeof traceData === "string" ? (
                              <div className="mono sim-trace-msg">{traceData}</div>
                            ) : traceData ? (
                              traceData.steps.map((step) => (
                                <div key={step.step} className={`sim-trace-step kind-${step.kind} mono`}>
                                  <div className="sim-step-head">
                                    <span>
                                      #{step.step} · {step.kind}
                                      {step.tool_name ? ` · ${step.tool_name}` : ""}
                                    </span>
                                  </div>
                                  <div className="sim-step-body">{step.content}</div>
                                </div>
                              ))
                            ) : null}
                          </div>
                        ) : null}
                      </div>
                    );
                  })
                )}
              </div>
            </>
          ) : (
            <>
              <div className="sim-filter-row mono" style={{ justifyContent: "space-between" }}>
                <label className="sim-inline-check mono">
                  <input
                    type="checkbox"
                    checked={verifiedOnlyPurchases}
                    onChange={(e) => setVerifiedOnlyPurchases(e.target.checked)}
                  />
                  Show webhook-verified Creem orders only
                </label>
                <span className="sim-inline-meta">
                  Source: {purchasesDbLive ? "Cloudflare D1 arctic26" : "Fixture"}
                </span>
              </div>

              <div className="sim-table">
                {displayedPurchases.length === 0 ? (
                  <div className="sim-empty mono">No Creem purchases recorded yet.</div>
                ) : (
                  displayedPurchases.map((pur) => (
                    <div key={pur.id} className="sim-purchase mono">
                      <div>
                        <strong>{pur.id}</strong> · {pur.variant_id}
                        {pur.run_id ? ` · ${pur.run_id}` : ""}
                        <div className="sim-td-sub">
                          Checkout: {pur.creem_checkout_id}
                          {pur.creem_order_id ? ` · Order: ${pur.creem_order_id}` : ""}
                        </div>
                      </div>
                      <div style={{ textAlign: "right" }}>
                        <div>
                          <strong>{formatEur(pur.amount_cents, pur.currency)}</strong> · {pur.units_used} used
                        </div>
                        <span className={pur.verified ? "is-high" : "sim-unverified"}>
                          {pur.verified ? "WEBHOOK VERIFIED" : "UNVERIFIED / FALLBACK"}
                        </span>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </>
          )}
        </section>
      </div>
    </main>
  );
}
