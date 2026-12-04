import type {
  ActiveSitePrice,
  ApplyPriceResponse,
  MarketRecord,
  PricingAgentDecisionResponse,
  PricingModel,
} from "@arctic/contracts";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { CheckoutPipeline } from "./components/CheckoutPipeline.tsx";
import { DitherTransition } from "./components/DitherTransition.tsx";
import { DynamicDitherMap } from "./components/DynamicDitherMap.tsx";
import { HERO_LEAVE_MS, HeroShaderCanvas } from "./components/HeroShaderCanvas.tsx";
import { LoadingPanel, SetupPanel } from "./components/LaunchOverlays.tsx";
import { ReplayChip, type ReplaySpeedMode } from "./components/ReplayControls.tsx";
import { RunCompletePopup } from "./components/RunCompletePopup.tsx";
import { RunOnYourProduct } from "./components/RunOnYourProduct.tsx";
import { RunPicker } from "./components/RunPicker.tsx";
import { Spinner } from "./components/Spinner.tsx";
import { SwarmVisualizations } from "./components/SwarmVisualizations.tsx";
import { aggregateLive, liveStateAsRun, matchCompetitorId, telemetryFromLive } from "./data/liveAggregate.ts";
import {
  buildLiveTelemetry,
  type CheckoutPhase,
  computeNextOptimizationStep,
  type TriedPricePoint,
} from "./data/liveOptimizer.ts";
import { useLiveRoom } from "./data/liveRoom.ts";
import {
  BILLING_MODES,
  type CompetitorSpec,
  clampAboveCostFloor,
  computeMarketCut,
  formatDateFromStart,
  formatOfferHeadline,
  getCompetitorAtDay,
  isDisplayableAgentRun,
  LIVE_SCALE,
  MOCK_COMPETITORS,
  MOCK_SCALE,
  MOCK_START_UTC,
  type OfferPosition,
  TOTAL_DAYS,
} from "./data/marketField.ts";
import {
  buildCompetitorsFromSnapshot,
  enrichMarketFromRuns,
  fetchMarketSnapshot,
  isCuratedCompetitor,
  type KeenableEnrichResponse,
  LIVE_START_UTC,
  LIVE_TOTAL_DAYS,
  triggerControlledPriceCut,
} from "./data/marketSnapshot.ts";
import {
  type BoatRunStatus,
  formatRunElapsed,
  type PersistentRunState,
  setRunHourly,
  usePersistentRun,
} from "./data/persistentRun.ts";
import { fetchActiveSitePrice, requestPricingDecision } from "./data/pricingAgentClient.ts";
import {
  CURRENCY_SYMBOL,
  DEFAULT_UNIT_COST,
  formatPerUnit,
  PRODUCT_NAME,
  PRODUCT_NAME_UPPER,
  START_OFFER,
  UNIT,
} from "./data/product.ts";
import { evaluateReplayAt, fetchReplayById, type RunRecording } from "./data/replayPlayer.ts";
import { buildRivalInsights } from "./data/rivalInsights.ts";
import { buildVariantsForUnitCost } from "./data/runEstimate.ts";
import { DEFAULT_MOCK_TARGET_URL, FALLBACK_VERDA_MODELS } from "./data/swarmClient.ts";
import { useSwarmRunner } from "./data/useSwarmRunner.ts";

type DataMode = "market" | "mock";
/** landing → leaving (hero flies out) → setup (set your cost) → loading (agents deploy) → running */
type Phase = "landing" | "leaving" | "setup" | "loading" | "running";

const LOADING_MS = 2600;

const START_LIVE_OFFER: OfferPosition = START_OFFER;

const START_MOCK_OFFER: OfferPosition = {
  pricePerImg: 0.102,
  packImages: 280,
  billingMode: "credits",
};

const AGENT_COUNTS = [1, 25, 50] as const;
/** Dev tools only exist in `vite dev`; production builds strip them. */
const DEV_TOOLS = import.meta.env.DEV;

const MAX_BOAT_AGENTS = 50;
const RIVAL_ROW_H = 44;
/** The live market DB can list dozens of discovered vendors; the rail shows the leaders. */
const MAX_RIVAL_ROWS = 14;
const DEFAULT_UNIT_COST_EUR = DEFAULT_UNIT_COST;

function formatAgentCount(n: number): string {
  if (n >= 1_000) {
    const k = n / 1_000;
    return Number.isInteger(k) ? `${k}k` : `${k.toFixed(1)}k`;
  }
  return String(n);
}

function nowClock(): string {
  return new Date().toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

function formatBoatBadge(status: BoatRunStatus, experimentId: string | null): string {
  if (status === "launching") return "Launching Boat VMs…";
  if (status === "running") return experimentId ? `Boat VMs live · ${experimentId}` : "Boat VMs live";
  if (status === "done") return experimentId ? `Boat complete · ${experimentId}` : "Boat complete";
  if (status === "offline") return "Boat engine offline · map only";
  if (status === "error") return "Boat error · map only";
  return "Map optimizer";
}

export function App() {
  const persistent = usePersistentRun();
  const [started, setStarted] = useState<boolean>(false);
  const [phase, setPhase] = useState<Phase>("landing");
  const phaseTimerRef = useRef<number>(0);
  const [dataMode, setDataMode] = useState<DataMode>("market");
  const [agentTarget, setAgentTarget] = useState<number>(25);

  const swarm = useSwarmRunner({
    active: persistent.run.active,
    swarmExperimentId: persistent.run.swarmExperimentId,
  });
  const liveRoom = useLiveRoom(
    persistent.run.active && persistent.run.dataMode === "market" ? persistent.run.swarmExperimentId : null,
  );

  const [liveCompetitors, setLiveCompetitors] = useState<CompetitorSpec[]>([]);
  /** Keenable market history, for the "why rivals win" view in the calibration popup. */
  const [marketRecords, setMarketRecords] = useState<MarketRecord[]>([]);
  const [demoPriceCents, setDemoPriceCents] = useState<number>(450);
  const [triggerBusy, setTriggerBusy] = useState<boolean>(false);

  const [day, setDay] = useState<number>(LIVE_TOTAL_DAYS);

  const [offer, setOffer] = useState<OfferPosition>(START_LIVE_OFFER);
  /** Your cost to generate one image, in €. Set with the break-even handle before the run starts. */
  const [unitCostEur, setUnitCostEur] = useState<number>(DEFAULT_UNIT_COST_EUR);
  const [isOptimizing, setIsOptimizing] = useState<boolean>(false);
  const [isConfirmed, setIsConfirmed] = useState<boolean>(false);
  const [popupDismissed, setPopupDismissed] = useState<boolean>(false);
  const [iteration, setIteration] = useState<number>(0);
  const [tick, setTick] = useState<number>(0);
  const [runEpoch, setRunEpoch] = useState<number>(0);
  const [stepVector, setStepVector] = useState<{ from: OfferPosition; to: OfferPosition } | null>(null);
  const [triedHistory, setTriedHistory] = useState<TriedPricePoint[]>([]);
  const [hoveredCompetitorId, setHoveredCompetitorId] = useState<string | null>(null);
  /** Only the tab that started a simulated run drives it; every other tab follows the stored run. */
  const [ownsRun, setOwnsRun] = useState<boolean>(false);
  /** Insight mode: the rail slides away, the map can be explored, and agents can be opened. */
  const [insight, setInsight] = useState<boolean>(false);
  const [phaseFilter, setPhaseFilter] = useState<CheckoutPhase | null>(null);
  const [selectedAgentId, setSelectedAgentId] = useState<string | null>(null);
  const [boatLaunchNote, setBoatLaunchNote] = useState<string | null>(null);
  const [launchError, setLaunchError] = useState<string | null>(null);
  const [keenableEnrich, setKeenableEnrich] = useState<KeenableEnrichResponse | null>(null);
  const keenableEnrichRef = useRef<KeenableEnrichResponse | null>(null);
  keenableEnrichRef.current = keenableEnrich;
  const [, setKeenableEnrichLoading] = useState<boolean>(false);
  const lastPostRunSigRef = useRef<string>("");
  const postRunInFlightRef = useRef<boolean>(false);
  const wasRunFinishedRef = useRef<boolean>(false);
  const [activeSitePrice, setActiveSitePrice] = useState<ActiveSitePrice | null>(null);
  const [, setActiveSitePriceError] = useState<string | null>(null);
  const [pricingDecision, setPricingDecision] = useState<PricingAgentDecisionResponse | null>(null);
  const [, setPricingDecisionLoading] = useState<boolean>(false);
  const [, setPricingDecisionError] = useState<string | null>(null);
  const [pricingApplyResult, setPricingApplyResult] = useState<ApplyPriceResponse | null>(null);

  // Run history & temporal replay state
  const [replayRecording, setReplayRecording] = useState<RunRecording | null>(null);
  const [replayPlayheadMs, setReplayPlayheadMs] = useState<number>(0);
  const [replayPlaying, setReplayPlaying] = useState<boolean>(false);
  const [replaySpeed, setReplaySpeed] = useState<ReplaySpeedMode>("fit25");
  const [replayError, setReplayError] = useState<string | null>(null);
  /** A running dither curtain between the live view and a replay, with what to do once covered. */
  const [curtain, setCurtain] = useState<{ id: number; swap: () => void } | null>(null);

  const glideRafRef = useRef<number>(0);
  const kickoffTimeoutRef = useRef<number>(0);
  const motionGenRef = useRef<number>(0);
  const iterationRef = useRef<number>(0);
  const offerRef = useRef<OfferPosition>(offer);
  offerRef.current = offer;
  const pointerGoalRef = useRef<OfferPosition>(offer);
  const tickRef = useRef<number>(0);
  const triedHistoryRef = useRef<TriedPricePoint[]>(triedHistory);
  triedHistoryRef.current = triedHistory;
  const initialSyncedRef = useRef<boolean>(false);
  const wasActiveRef = useRef<boolean>(false);

  const isMarket = dataMode === "market";
  const totalDays = isMarket ? LIVE_TOTAL_DAYS : TOTAL_DAYS;
  const startUtc = isMarket ? LIVE_START_UTC : MOCK_START_UTC;
  const scale = isMarket ? LIVE_SCALE : MOCK_SCALE;
  const competitors = isMarket ? liveCompetitors : MOCK_COMPETITORS;
  const clampedDay = Math.min(day, totalDays);
  const isReplay = replayRecording !== null;
  const replayFrame = useMemo(
    () => (replayRecording ? evaluateReplayAt(replayRecording, replayPlayheadMs) : null),
    [replayRecording, replayPlayheadMs],
  );
  const activeAgents = isReplay ? (replayFrame?.agents ?? []) : liveRoom.agents;
  const activeInit = isReplay ? (replayFrame?.init ?? null) : liveRoom.init;

  /**
   * Market DB runs follow the live swarm. The backend owns the price and progress (persistent.estimate);
   * the live room drives the herd, pipeline and particles. In replay mode, the saved recording drives both.
   */
  const liveMode =
    isReplay ||
    (isMarket &&
      phase === "running" &&
      persistent.run.boatStatus !== "offline" &&
      persistent.run.boatStatus !== "error");
  const estimate = isReplay ? (replayFrame?.estimate ?? null) : liveMode ? persistent.estimate : null;
  const liveModeRef = useRef<boolean>(liveMode);
  liveModeRef.current = liveMode;
  const liveAgg = useMemo(
    () => aggregateLive(activeAgents, activeInit, competitors),
    [activeAgents, activeInit, competitors],
  );
  const liveWaiting = liveMode && !liveAgg.hasSignal;

  const empiricalBias = useMemo(() => {
    if (swarm.analytics.validRuns < 3) return 0;
    const delta = (swarm.analytics.overallConversionPct - 50) / 100;
    return Math.max(-0.22, Math.min(0.22, delta * 0.4));
  }, [swarm.analytics.validRuns, swarm.analytics.overallConversionPct]);

  const refreshMarket = useCallback(async () => {
    try {
      const snap = await fetchMarketSnapshot();
      const built = buildCompetitorsFromSnapshot(snap, { realOnly: true });
      setLiveCompetitors(built);
      setMarketRecords(snap.records);
      if (snap.demo_competitor) setDemoPriceCents(snap.demo_competitor.price_cents);
    } catch {}
  }, []);

  useEffect(() => {
    void refreshMarket();
  }, [refreshMarket]);

  const cancelActiveMotion = useCallback(() => {
    motionGenRef.current += 1;
    if (glideRafRef.current) {
      window.cancelAnimationFrame(glideRafRef.current);
      glideRafRef.current = 0;
    }
    if (kickoffTimeoutRef.current) {
      window.clearTimeout(kickoffTimeoutRef.current);
      kickoffTimeoutRef.current = 0;
    }
  }, []);

  useEffect(() => () => cancelActiveMotion(), [cancelActiveMotion]);

  /** Smoothly animates LumenFrame along its current optimization vector arrow. */
  const glideToOffer = useCallback((from: OfferPosition, to: OfferPosition, expectedGen?: number) => {
    if (glideRafRef.current) {
      window.cancelAnimationFrame(glideRafRef.current);
      glideRafRef.current = 0;
    }
    const gen = expectedGen ?? ++motionGenRef.current;
    // Must finish before the next optimizer step (2300ms) so each arrow starts where the last one ended.
    const duration = 1500;
    const t0 = performance.now();

    const frame = (now: number) => {
      if (motionGenRef.current !== gen) {
        glideRafRef.current = 0;
        return;
      }
      const raw = Math.min(1, (now - t0) / duration);
      const ease = raw < 0.5 ? 4 * raw ** 3 : 1 - (-2 * raw + 2) ** 3 / 2;
      const nextFrame: OfferPosition =
        raw >= 1
          ? { ...to }
          : {
              pricePerImg: from.pricePerImg + (to.pricePerImg - from.pricePerImg) * ease,
              packImages: Math.round(from.packImages + (to.packImages - from.packImages) * ease),
              billingMode: to.billingMode,
            };
      offerRef.current = nextFrame;
      setOffer(nextFrame);
      if (raw < 1) {
        glideRafRef.current = window.requestAnimationFrame(frame);
      } else {
        glideRafRef.current = 0;
      }
    };
    glideRafRef.current = window.requestAnimationFrame(frame);
  }, []);

  const hydrateActiveRun = useCallback(
    (runState: PersistentRunState) => {
      cancelActiveMotion();
      setOwnsRun(false);
      setUnitCostEur(runState.unitCostEur);
      setDataMode(runState.dataMode);
      setAgentTarget(runState.agentTarget);
      setDay(runState.day);
      setHoveredCompetitorId(null);
      offerRef.current = runState.offer;
      pointerGoalRef.current = runState.offer;
      setOffer(runState.offer);
      setTriedHistory(runState.triedHistory);
      triedHistoryRef.current = runState.triedHistory;
      setStepVector(null);
      iterationRef.current = Math.max(1, runState.iteration);
      setIteration(Math.max(1, runState.iteration));
      setBoatLaunchNote(runState.boatNote);
      setPopupDismissed(runState.phase === "confirmed");
      setStarted(true);
      window.clearTimeout(phaseTimerRef.current);
      phaseTimerRef.current = 0;
      setPhase("running");

      if (runState.phase === "confirmed") {
        tickRef.current = 18;
        setTick(18);
        setIsOptimizing(false);
        setIsConfirmed(true);
      } else {
        tickRef.current = Math.max(1, runState.iteration * 2);
        setTick(tickRef.current);
        setIsConfirmed(false);
        setIsOptimizing(true);
        setRunEpoch((prev) => prev + 1);
      }
    },
    [cancelActiveMotion],
  );

  // Every page load starts on the hero. From there you open the active run, watch it, or start a new one.
  useEffect(() => {
    if (persistent.loading || initialSyncedRef.current) return;
    initialSyncedRef.current = true;
    wasActiveRef.current = persistent.run.active;
  }, [persistent.loading, persistent.run.active]);

  // If the persistent run is stopped externally (e.g. another tab), cleanly return to idle Hero.
  useEffect(() => {
    if (!initialSyncedRef.current) return;
    if (wasActiveRef.current && !persistent.run.active) {
      cancelActiveMotion();
      setStarted(false);
      setPhase("landing");
      setIsOptimizing(false);
      setIsConfirmed(false);
      setStepVector(null);
      setBoatLaunchNote(null);
      lastPostRunSigRef.current = "";
      postRunInFlightRef.current = false;
      wasRunFinishedRef.current = false;
    }
    wasActiveRef.current = persistent.run.active;
  }, [persistent.run.active, cancelActiveMotion]);

  // Keep persisted Boat status synced when the linked Boat experiment finishes.
  useEffect(() => {
    const runState = persistent.run;
    const exp = swarm.activeExperiment;
    if (!runState.active || !exp || runState.swarmExperimentId !== exp.id) return;
    if (exp.status === "done" && runState.boatStatus !== "done") {
      const expectedRuns = estimate?.planned_runs || runState.agentTarget;
      const doneNote = `Boat batch complete (${swarm.selectedRuns.length}/${expectedRuns} agents settled · ${swarm.verifiedOrders.length} Creem webhooks verified · ${exp.id}).`;
      setBoatLaunchNote(doneNote);
      void persistent.patchRun({ boatStatus: "done", boatNote: doneNote });
    }
  }, [
    persistent,
    estimate?.planned_runs,
    swarm.activeExperiment,
    swarm.selectedRuns.length,
    swarm.verifiedOrders.length,
  ]);

  // 1s live heartbeat — STOPS cleanly once optimization finishes!
  useEffect(() => {
    if (!started || !isOptimizing) return;
    const id = window.setInterval(() => {
      const nextTick = tickRef.current + 1;
      tickRef.current = nextTick;
      setTick(nextTick);
    }, 1000);
    return () => window.clearInterval(id);
  }, [started, isOptimizing]);

  // Every ~2.3s, LumenFrame steps along a noisy optimization vector until confirmed green.
  // Mock mode (and Market DB without a reachable swarm) only; live runs step from agent states below.
  // biome-ignore lint/correctness/useExhaustiveDependencies: runEpoch intentionally resets the interval phase
  useEffect(() => {
    if (!started || !isOptimizing || liveMode || !ownsRun) return;

    const timer = window.setInterval(() => {
      const cur = offerRef.current;
      const nextIter = iterationRef.current + 1;
      iterationRef.current = nextIter;
      setIteration(nextIter);

      const { nextOffer, noiseDelta, converged } = computeNextOptimizationStep(
        cur,
        nextIter,
        clampedDay,
        competitors,
        scale,
        empiricalBias,
        unitCostEur,
      );

      setStepVector({ from: cur, to: nextOffer });
      const result = computeMarketCut(nextOffer, clampedDay, competitors, scale, empiricalBias, unitCostEur);
      const nextHistory: TriedPricePoint[] = [
        {
          step: nextIter,
          pricePerImg: nextOffer.pricePerImg,
          packImages: nextOffer.packImages,
          youPct: result.youPct,
          profitPerAgentEur: result.expectedProfitPerAgentEur,
          noiseDelta,
          timestamp: nowClock(),
        },
        ...triedHistoryRef.current.filter((h) => h.step !== nextIter),
      ].slice(0, 12);
      triedHistoryRef.current = nextHistory;
      setTriedHistory(nextHistory);

      void persistent.patchRun({
        phase: "optimizing",
        dataMode,
        day: clampedDay,
        offer: nextOffer,
        youPct: result.youPct,
        marginPct: result.marginPct,
        profitPerAgentEur: result.expectedProfitPerAgentEur,
        iteration: nextIter,
        triedHistory: nextHistory,
      });

      glideToOffer(cur, nextOffer);

      if (converged) {
        const gen = motionGenRef.current;
        window.clearTimeout(kickoffTimeoutRef.current);
        kickoffTimeoutRef.current = window.setTimeout(() => {
          kickoffTimeoutRef.current = 0;
          if (motionGenRef.current !== gen) return;
          setIsOptimizing(false);
          setIsConfirmed(true);
          setPopupDismissed(false);
          setStepVector(null);
          void persistent.patchRun({
            phase: "confirmed",
            dataMode,
            day: clampedDay,
            offer: nextOffer,
            youPct: result.youPct,
            marginPct: result.marginPct,
            profitPerAgentEur: result.expectedProfitPerAgentEur,
            iteration: nextIter,
            triedHistory: nextHistory,
          });
        }, 950);
      }
    }, 2300);

    return () => window.clearInterval(timer);
  }, [
    started,
    isOptimizing,
    liveMode,
    ownsRun,
    runEpoch,
    dataMode,
    clampedDay,
    competitors,
    scale,
    empiricalBias,
    unitCostEur,
    glideToOffer,
    persistent.patchRun,
  ]);

  // Joined simulated runs follow the stored run verbatim; live Market DB runs and replays glide
  // smoothly along live agent demand and lock onto the backend's winning variant on confirmation.
  const followBackend = !isReplay && started && persistent.run.active && (liveMode || !ownsRun);
  const serverOffer = persistent.run.offer;
  const serverOfferKey = `${serverOffer.pricePerImg}:${serverOffer.packImages}:${serverOffer.billingMode}`;
  // biome-ignore lint/correctness/useExhaustiveDependencies: keyed on the stored offer so equal offers do not re-glide
  useEffect(() => {
    if (!followBackend) return;
    iterationRef.current = Math.max(1, persistent.run.iteration);
    setIteration(iterationRef.current);
    if (liveMode) return;
    triedHistoryRef.current = persistent.run.triedHistory;
    setTriedHistory(persistent.run.triedHistory);
    const cur = offerRef.current;
    if (
      cur.pricePerImg === serverOffer.pricePerImg &&
      cur.packImages === serverOffer.packImages &&
      cur.billingMode === serverOffer.billingMode
    ) {
      return;
    }
    pointerGoalRef.current = serverOffer;
    setStepVector({ from: cur, to: serverOffer });
    glideToOffer(cur, serverOffer);
  }, [followBackend, liveMode, serverOfferKey, persistent.run.iteration]);

  useEffect(() => {
    if (!followBackend || !isOptimizing || persistent.run.phase !== "confirmed") return;
    setIsOptimizing(false);
    setIsConfirmed(true);
    setPopupDismissed(false);
    setStepVector(null);
  }, [followBackend, isOptimizing, persistent.run.phase]);

  // Replay mode playback loop: advances playheadMs smoothly according to selected speed.
  useEffect(() => {
    if (!replayRecording || !replayPlaying) return;
    const totalMs = Math.max(1, replayRecording.duration_ms);
    const multiplier = replaySpeed === "fit25" ? Math.max(1, totalMs / 25_000) : replaySpeed;
    let rafId = 0;
    let lastTs = performance.now();

    const step = (now: number) => {
      const dt = Math.min(120, Math.max(0, now - lastTs));
      lastTs = now;
      setReplayPlayheadMs((prev) => {
        const next = prev + dt * multiplier;
        if (next >= totalMs) {
          setReplayPlaying(false);
          return totalMs;
        }
        return next;
      });
      rafId = window.requestAnimationFrame(step);
    };

    rafId = window.requestAnimationFrame(step);
    return () => window.cancelAnimationFrame(rafId);
  }, [replayRecording, replayPlaying, replaySpeed]);

  // Unified live + replay pointer target: follows conviction-weighted agent demand while agents are
  // exploring, smoothly converging onto the backend's winning variant and locking on confirmation.
  const livePointerConfirmed = isReplay
    ? Boolean(replayFrame?.estimate?.confirmed) ||
      (replayFrame ? replayFrame.playheadMs >= replayFrame.durationMs : false)
    : isConfirmed || Boolean(estimate?.confirmed);
  const livePointerTarget = useMemo<OfferPosition | null>(() => {
    if (!liveMode || phase !== "running") return null;
    const estOffer = estimate?.offer ?? null;
    const centroid = liveAgg.markerTarget;
    if (livePointerConfirmed) {
      if (estOffer) return estOffer;
      if (centroid) {
        return clampAboveCostFloor(
          {
            pricePerImg: Math.round(centroid.pricePerImg * 1000) / 1000,
            packImages: Math.round(centroid.packImages),
            billingMode: offerRef.current.billingMode,
          },
          unitCostEur,
        );
      }
      return null;
    }
    if (centroid && estOffer) {
      const progress = Math.max(0, Math.min(1, (estimate?.progress_pct ?? 0) / 100));
      const blend = progress * 0.85;
      return clampAboveCostFloor(
        {
          pricePerImg:
            Math.round((centroid.pricePerImg * (1 - blend) + estOffer.pricePerImg * blend) * 1000) / 1000,
          packImages: Math.round(centroid.packImages * (1 - blend) + estOffer.packImages * blend),
          billingMode: estOffer.billingMode,
        },
        unitCostEur,
      );
    }
    if (estOffer) return estOffer;
    if (centroid) {
      return clampAboveCostFloor(
        {
          pricePerImg: Math.round(centroid.pricePerImg * 1000) / 1000,
          packImages: Math.round(centroid.packImages),
          billingMode: offerRef.current.billingMode,
        },
        unitCostEur,
      );
    }
    return null;
  }, [
    liveMode,
    phase,
    livePointerConfirmed,
    estimate?.offer,
    estimate?.progress_pct,
    liveAgg.markerTarget,
    unitCostEur,
  ]);
  const livePointerKey = livePointerTarget
    ? `${livePointerConfirmed ? "1" : "0"}:${livePointerTarget.pricePerImg}:${livePointerTarget.packImages}:${livePointerTarget.billingMode}`
    : "";
  // biome-ignore lint/correctness/useExhaustiveDependencies: keyed on quantized target so micro-jitter does not restart glides
  useEffect(() => {
    if (!liveMode || phase !== "running" || !livePointerTarget) return;
    const goal = pointerGoalRef.current;
    const dPrice = Math.abs(livePointerTarget.pricePerImg - goal.pricePerImg);
    const dPack = Math.abs(livePointerTarget.packImages - goal.packImages);
    const modeChanged = livePointerTarget.billingMode !== goal.billingMode;
    const shouldMove = livePointerConfirmed
      ? dPrice > 0.0001 || dPack > 0 || modeChanged
      : dPrice >= 0.001 || dPack >= 8 || modeChanged;
    if (!shouldMove) return;

    const cur = offerRef.current;
    pointerGoalRef.current = livePointerTarget;
    const nextHistory: TriedPricePoint[] = [
      {
        step: triedHistoryRef.current.length + 1,
        pricePerImg: livePointerTarget.pricePerImg,
        packImages: livePointerTarget.packImages,
        youPct: estimate?.market_cut_pct ?? liveAgg.targetPct,
        profitPerAgentEur: estimate ? estimate.expected_profit_per_agent_cents / 100 : 0,
        noiseDelta: 0,
        timestamp: nowClock(),
      },
      ...triedHistoryRef.current,
    ].slice(0, 12);
    triedHistoryRef.current = nextHistory;
    setTriedHistory(nextHistory);
    setStepVector({ from: cur, to: livePointerTarget });
    glideToOffer(cur, livePointerTarget);
  }, [liveMode, phase, livePointerKey]);

  useEffect(() => {
    if (!isReplay || !replayFrame) return;
    const done = Boolean(replayFrame.estimate?.confirmed) || replayFrame.playheadMs >= replayFrame.durationMs;
    setIsConfirmed(done);
    setIsOptimizing(!done);
  }, [isReplay, replayFrame]);

  const startReplayRecording = useCallback(
    (recording: RunRecording) => {
      cancelActiveMotion();
      setReplayError(null);
      setDataMode("market");
      setAgentTarget(recording.agent_target);
      setUnitCostEur(recording.unit_cost_eur);
      const firstOffer = clampAboveCostFloor(START_LIVE_OFFER, recording.unit_cost_eur);
      offerRef.current = firstOffer;
      pointerGoalRef.current = firstOffer;
      setOffer(firstOffer);
      const initialHistory: TriedPricePoint[] = [
        {
          step: 1,
          pricePerImg: firstOffer.pricePerImg,
          packImages: firstOffer.packImages,
          youPct: 0,
          profitPerAgentEur: 0,
          noiseDelta: 0,
          timestamp: nowClock(),
        },
      ];
      triedHistoryRef.current = initialHistory;
      setTriedHistory(initialHistory);
      setStepVector(null);
      setPopupDismissed(true);
      setIsConfirmed(false);
      setIsOptimizing(true);
      setStarted(true);
      setPhase("running");
      setReplayRecording(recording);
      setReplayPlayheadMs(0);
      setReplayPlaying(true);
    },
    [cancelActiveMotion],
  );

  /** Runs a view change behind the dither curtain on the map page, or behind the hero's crawl-out. */
  const changeView = useCallback(
    (swap: () => void) => {
      if (phase === "landing") {
        setPhase("leaving");
        window.clearTimeout(phaseTimerRef.current);
        phaseTimerRef.current = window.setTimeout(() => {
          phaseTimerRef.current = 0;
          swap();
        }, HERO_LEAVE_MS);
        return;
      }
      setCurtain({ id: Date.now(), swap });
    },
    [phase],
  );

  // Replays play in this tab only: they never write to the live run, Creem or the swarm.
  const handlePlaySavedReplay = useCallback(
    async (id: string) => {
      setReplayError(null);
      try {
        const rec = await fetchReplayById(id);
        changeView(() => startReplayRecording(rec));
      } catch (err) {
        setReplayError(err instanceof Error ? err.message : "Failed to load replay");
      }
    },
    [startReplayRecording, changeView],
  );

  const exitReplay = useCallback(() => {
    cancelActiveMotion();
    setReplayPlaying(false);
    setReplayRecording(null);
    setReplayPlayheadMs(0);
    setStepVector(null);
    if (persistent.run.active) {
      hydrateActiveRun(persistent.run);
    } else {
      setStarted(false);
      setPhase("landing");
      setIsOptimizing(false);
      setIsConfirmed(false);
    }
  }, [cancelActiveMotion, persistent.run, hydrateActiveRun]);

  const closeInsight = useCallback(() => {
    setInsight(false);
    setPhaseFilter(null);
    setSelectedAgentId(null);
  }, []);

  useEffect(() => {
    if (!insight) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") closeInsight();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [insight, closeInsight]);

  useEffect(() => {
    if (phase !== "running") closeInsight();
  }, [phase, closeInsight]);

  function beginOptimization(
    requestedStart: OfferPosition,
    overrides?: {
      dayOverride?: number;
      competitorsOverride?: CompetitorSpec[];
      scaleOverride?: typeof scale;
      /** False when the backend drives the price (live runs). */
      simulate?: boolean;
    },
  ): { firstEval: ReturnType<typeof computeMarketCut>; initialHistory: TriedPricePoint[] } {
    cancelActiveMotion();
    const gen = motionGenRef.current;
    const evalDay = overrides?.dayOverride ?? clampedDay;
    const evalComps = overrides?.competitorsOverride ?? competitors;
    const evalScale = overrides?.scaleOverride ?? scale;
    const startPt = clampAboveCostFloor(requestedStart, unitCostEur);

    offerRef.current = startPt;
    pointerGoalRef.current = startPt;
    setOffer(startPt);
    setStarted(true);
    setIsConfirmed(false);
    setPopupDismissed(false);
    setIsOptimizing(true);
    iterationRef.current = 1;
    tickRef.current = 1;
    setIteration(1);
    setTick(1);
    setRunEpoch((prev) => prev + 1);

    const firstEval = computeMarketCut(startPt, evalDay, evalComps, evalScale, empiricalBias, unitCostEur);
    const liveDriven = overrides?.simulate === undefined ? liveModeRef.current : !overrides.simulate;
    const firstNext = liveDriven
      ? null
      : computeNextOptimizationStep(startPt, 1, evalDay, evalComps, evalScale, empiricalBias, unitCostEur);
    setStepVector(firstNext ? { from: startPt, to: firstNext.nextOffer } : null);
    const initialHistory: TriedPricePoint[] = [
      {
        step: 1,
        pricePerImg: startPt.pricePerImg,
        packImages: startPt.packImages,
        youPct: firstEval.youPct,
        profitPerAgentEur: firstEval.expectedProfitPerAgentEur,
        noiseDelta: 0,
        timestamp: nowClock(),
      },
    ];
    triedHistoryRef.current = initialHistory;
    setTriedHistory(initialHistory);

    if (firstNext) {
      kickoffTimeoutRef.current = window.setTimeout(() => {
        kickoffTimeoutRef.current = 0;
        if (motionGenRef.current !== gen) return;
        glideToOffer(startPt, firstNext.nextOffer, gen);
      }, 520);
    }

    return { firstEval, initialHistory };
  }

  function computeBoatBatchSize(): number {
    return Math.min(MAX_BOAT_AGENTS, Math.max(1, agentTarget));
  }

  async function handleLaunchRealBoatBatch(boatCountOverride?: number, force = false) {
    if (
      !force &&
      persistent.run.active &&
      (persistent.run.boatStatus === "launching" || persistent.run.boatStatus === "running")
    ) {
      setBoatLaunchNote(
        `Boat batch is already active for this run${persistent.run.swarmExperimentId ? ` (${persistent.run.swarmExperimentId})` : ""}. Stop the run first to start a new one.`,
      );
      return;
    }
    if (!swarm.swarmOnline) {
      const note = `Swarm engine is offline at ${swarm.swarmBase}. Map optimization is running on Market DB; retry once SWARM_SERVICE is connected.`;
      setBoatLaunchNote(note);
      void persistent.patchRun({ boatStatus: "offline", boatNote: note });
      return;
    }

    const boatCount = Math.min(MAX_BOAT_AGENTS, Math.max(1, boatCountOverride ?? computeBoatBatchSize()));
    const modelsToUse =
      swarm.availableModels.length > 0 ? swarm.availableModels : FALLBACK_VERDA_MODELS.map((m) => m.id);
    const freshSeed = Math.floor(Date.now() % 1_000_000);
    try {
      const launchingNote = `Launching ${boatCount} real Boat VM buyer ${boatCount === 1 ? "agent" : "agents"} across ${modelsToUse.length} Verda models against ${PRODUCT_NAME} Creem checkout…`;
      setBoatLaunchNote(launchingNote);
      void persistent.patchRun({ boatStatus: "launching", boatNote: launchingNote });
      const exp = await swarm.launchRun({
        name: `Calibre Boat Live (${boatCount} VMs)`,
        sandbox_in_boat: true,
        boat_snapshot: swarm.boatSnapshotDefault || "shadow-market-buyer-v1",
        vm_type: "small",
        agent_count: boatCount,
        // Run one buyer per Boat VM so selecting X agents launches exactly X runs.
        runs_per_vm: 1,
        max_concurrency: Math.min(10, boatCount),
        seed: freshSeed,
        max_steps: 30,
        models: modelsToUse,
        target_origin: swarm.targetOriginDefault || DEFAULT_MOCK_TARGET_URL,
        variants: buildVariantsForUnitCost(unitCostEur),
      });
      const liveNote = `${boatCount} Boat ${boatCount === 1 ? "sandbox" : "sandboxes"} live (${exp.id}) — agents browse in Chromium and pay via Creem test checkout.`;
      setBoatLaunchNote(liveNote);
      void persistent.patchRun({
        swarmExperimentId: exp.id,
        boatStatus: "running",
        boatNote: liveNote,
      });
    } catch (err) {
      const errNote = err instanceof Error ? err.message : "Failed to start real Boat swarm batch.";
      setBoatLaunchNote(errNote);
      void persistent.patchRun({ boatStatus: "error", boatNote: errNote });
    }
  }

  /** Resolves ok once a run is active in this tab, either newly started or joined. */
  async function startSwarmRun(
    customStart?: OfferPosition,
    launchBoat = true,
  ): Promise<{ ok: true } | { ok: false; error: string }> {
    if (persistent.busy) return { ok: false, error: "The run service is busy. Try again in a moment." };
    const startPt = clampAboveCostFloor(
      customStart ?? (isMarket ? START_LIVE_OFFER : START_MOCK_OFFER),
      unitCostEur,
    );
    const firstEval = computeMarketCut(startPt, clampedDay, competitors, scale, empiricalBias, unitCostEur);
    const initialHistory: TriedPricePoint[] = [
      {
        step: 1,
        pricePerImg: startPt.pricePerImg,
        packImages: startPt.packImages,
        youPct: firstEval.youPct,
        profitPerAgentEur: firstEval.expectedProfitPerAgentEur,
        noiseDelta: 0,
        timestamp: nowClock(),
      },
    ];
    const initialBoatStatus: BoatRunStatus = launchBoat
      ? swarm.swarmOnline
        ? "launching"
        : "offline"
      : "idle";
    const initialBoatNote = launchBoat
      ? swarm.swarmOnline
        ? `Starting run & queuing ${computeBoatBatchSize()} Boat VMs…`
        : "Swarm engine offline — running price map optimizer only."
      : null;

    try {
      const res = await persistent.startRun({
        dataMode,
        agentTarget,
        day: clampedDay,
        offer: startPt,
        youPct: firstEval.youPct,
        marginPct: firstEval.marginPct,
        profitPerAgentEur: firstEval.expectedProfitPerAgentEur,
        boatStatus: initialBoatStatus,
        boatNote: initialBoatNote,
        triedHistory: initialHistory,
        unitCostEur,
      });

      if (res.status === "already_active") {
        // Another visitor/tab already activated the persistent run — join it cleanly without launching a duplicate.
        hydrateActiveRun(res.run);
        return { ok: true };
      }

      wasActiveRef.current = true;
      setOwnsRun(true);
      setBoatLaunchNote(initialBoatNote);
      beginOptimization(startPt, { simulate: !(isMarket && launchBoat && swarm.swarmOnline) });
      if (launchBoat) {
        void handleLaunchRealBoatBatch(computeBoatBatchSize(), true);
      }
      return { ok: true };
    } catch (err) {
      const message = err instanceof Error ? err.message : "Failed to activate run.";
      setBoatLaunchNote(message);
      return { ok: false, error: message };
    }
  }

  /**
   * "Stop run" while the swarm is still running: end it like a natural finish, so the calibration
   * popup shows the results so far (and the price is calibrated), instead of leaving the run.
   */
  async function handleFinishRun() {
    if (persistent.busy) return;
    if (!liveMode || isReplay) {
      setIsOptimizing(false);
      setIsConfirmed(true);
      setPopupDismissed(false);
      setStepVector(null);
      void persistent.patchRun({ phase: "confirmed" });
      return;
    }
    try {
      await persistent.finishRun();
      setPopupDismissed(false);
    } catch (err) {
      setBoatLaunchNote(err instanceof Error ? err.message : "Could not stop the run.");
    }
  }

  async function handleStopRun() {
    if (persistent.busy) return;
    clearPhaseTimer();
    cancelActiveMotion();
    wasActiveRef.current = false;
    setOwnsRun(false);
    setStarted(false);
    setPhase("landing");
    setIsOptimizing(false);
    setIsConfirmed(false);
    setStepVector(null);
    setTriedHistory([]);
    triedHistoryRef.current = [];
    setBoatLaunchNote(null);
    lastPostRunSigRef.current = "";
    postRunInFlightRef.current = false;
    wasRunFinishedRef.current = false;
    setKeenableEnrich(null);
    setPricingDecision(null);
    setPricingDecisionError(null);
    setPricingApplyResult(null);
    try {
      await persistent.stopRun();
    } catch {
      // ignore
    }
  }

  function clearPhaseTimer() {
    window.clearTimeout(phaseTimerRef.current);
    phaseTimerRef.current = 0;
  }

  useEffect(() => () => window.clearTimeout(phaseTimerRef.current), []);

  function enterSetup() {
    if (phase !== "landing") return;
    setLaunchError(null);
    setPhase("leaving");
    clearPhaseTimer();
    phaseTimerRef.current = window.setTimeout(() => setPhase("setup"), HERO_LEAVE_MS);
  }

  function releaseSwarm() {
    if (phase !== "setup" || persistent.busy) return;
    setLaunchError(null);
    setPhase("loading");
    clearPhaseTimer();
    phaseTimerRef.current = window.setTimeout(() => {
      phaseTimerRef.current = 0;
      void startSwarmRun(undefined, true).then((result) => {
        if (result.ok) {
          setPhase("running");
        } else {
          setLaunchError(result.error);
          setPhase("setup");
        }
      });
    }, LOADING_MS);
  }

  function returnToLanding() {
    clearPhaseTimer();
    cancelActiveMotion();
    setStarted(false);
    setPhase("landing");
    if (!persistent.run.active) {
      setIsOptimizing(false);
      setIsConfirmed(false);
      setStepVector(null);
      setTriedHistory([]);
      triedHistoryRef.current = [];
    }
  }

  function handleSetUnitCost(next: number) {
    if (phase === "setup") setUnitCostEur(next);
  }

  function handleSelectBillingMode(mode: PricingModel) {
    // In a live run the pricing model comes from the best tested variant.
    if (liveMode) return;
    const cur = offerRef.current;
    if (cur.billingMode === mode && isOptimizing) return;
    const preset = BILLING_MODES.find((b) => b.id === mode);
    const nextPt: OfferPosition = {
      pricePerImg: cur.pricePerImg,
      packImages: cur.billingMode === mode ? cur.packImages : (preset?.defaultPackImages ?? cur.packImages),
      billingMode: mode,
    };
    const { firstEval, initialHistory } = beginOptimization(nextPt);
    if (persistent.run.active) {
      void persistent.patchRun({
        phase: "optimizing",
        offer: nextPt,
        youPct: firstEval.youPct,
        marginPct: firstEval.marginPct,
        profitPerAgentEur: firstEval.expectedProfitPerAgentEur,
        iteration: 1,
        triedHistory: initialHistory,
      });
    }
  }

  async function handleTriggerRivalChange() {
    if (triggerBusy) return;
    setTriggerBusy(true);
    try {
      const shouldReset = demoPriceCents < 300;
      await triggerControlledPriceCut(shouldReset);
      setDay(LIVE_TOTAL_DAYS);
      await refreshMarket();
      beginOptimization(offerRef.current, { dayOverride: LIVE_TOTAL_DAYS });
      window.setTimeout(() => {
        void refreshMarket();
      }, 2500);
    } finally {
      setTriggerBusy(false);
    }
  }

  const simStats = useMemo(
    () => computeMarketCut(offer, clampedDay, competitors, scale, empiricalBias, unitCostEur),
    [offer, clampedDay, competitors, scale, empiricalBias, unitCostEur],
  );
  const stats = useMemo(() => {
    if (!liveMode) return simStats;
    return {
      ...simStats,
      youPct: estimate?.market_cut_pct ?? liveAgg.targetPct,
      marginPct: estimate?.margin_pct ?? simStats.marginPct,
      rivalCounts: liveAgg.rivalPct,
      expectedProfitPerAgentEur: estimate ? estimate.expected_profit_per_agent_cents / 100 : 0,
    };
  }, [liveMode, simStats, estimate, liveAgg.targetPct, liveAgg.rivalPct]);

  const activeCompetitors = useMemo(
    () => competitors.map((c) => getCompetitorAtDay(c, clampedDay)).filter((c) => c.presence > 0.1),
    [competitors, clampedDay],
  );

  // Vendors agents have met in this run: considered, leaned toward or chosen.
  const discoveredIds = useMemo(() => {
    const ids = new Set<string>();
    for (const a of activeAgents) {
      for (const vendor of [a.inclination.vendor, a.chosen_vendor, ...a.considering]) {
        const id = vendor ? matchCompetitorId(vendor, competitors) : null;
        if (id) ids.add(id);
      }
    }
    return ids;
  }, [activeAgents, competitors]);

  // The live market DB can hold dozens of discovered vendors. The map shows the curated rivals,
  // then adds each vendor as agents meet it during the run, so markers do not pile up.
  const mapCompetitors = useMemo(
    () =>
      isMarket && competitors.length > 8
        ? competitors.filter(
            (c) => isCuratedCompetitor(c.id) || discoveredIds.has(c.id) || (stats.rivalCounts[c.id] ?? 0) > 0,
          )
        : competitors,
    [isMarket, competitors, discoveredIds, stats.rivalCounts],
  );

  // Live runs list only the rivals agents actually lean toward; the simulator lists every rival.
  const herdRivals = useMemo(
    () =>
      liveMode ? activeCompetitors.filter((c) => (stats.rivalCounts[c.id] ?? 0) > 0) : activeCompetitors,
    [liveMode, activeCompetitors, stats.rivalCounts],
  );

  const rivalRanks = useMemo(() => {
    const ordered = [...herdRivals].sort(
      (a, b) =>
        (stats.rivalCounts[b.id] ?? 0) - (stats.rivalCounts[a.id] ?? 0) || a.name.localeCompare(b.name),
    );
    return new Map(ordered.map((c, i) => [c.id, i]));
  }, [herdRivals, stats.rivalCounts]);

  const displayableRuns = useMemo(
    () => (isMarket ? swarm.realRuns : swarm.selectedRuns).filter(isDisplayableAgentRun),
    [isMarket, swarm.realRuns, swarm.selectedRuns],
  );

  const liveRunsForMap = useMemo(() => activeAgents.map(liveStateAsRun), [activeAgents]);

  // Every tested price and the stored offer stay on the grid, even a 600-image subscription.
  const storedOffer = isReplay ? (estimate?.offer ?? offer) : persistent.run.offer;
  const focusPoints = useMemo(
    () =>
      liveMode
        ? [
            ...(estimate?.variants ?? []).map((v) => ({
              pricePerImg: v.price_per_img,
              packImages: v.units_included,
            })),
            { pricePerImg: storedOffer.pricePerImg, packImages: storedOffer.packImages },
          ]
        : [],
    [liveMode, estimate?.variants, storedOffer.pricePerImg, storedOffer.packImages],
  );

  const simTelemetry = useMemo(
    () =>
      buildLiveTelemetry(
        tick,
        iteration,
        agentTarget,
        offer,
        clampedDay,
        competitors,
        scale,
        empiricalBias,
        displayableRuns,
        isConfirmed,
        isMarket,
        swarm.verifiedOrders.length,
      ),
    [
      tick,
      iteration,
      agentTarget,
      offer,
      clampedDay,
      competitors,
      scale,
      empiricalBias,
      displayableRuns,
      isConfirmed,
      isMarket,
      swarm.verifiedOrders.length,
    ],
  );
  const telemetry = useMemo(
    () =>
      liveMode
        ? telemetryFromLive(liveAgg, activeAgents, offer.pricePerImg, iteration, estimate)
        : simTelemetry,
    [liveMode, estimate, liveAgg, activeAgents, offer.pricePerImg, iteration, simTelemetry],
  );

  const dateLabel = formatDateFromStart(startUtc, clampedDay);
  const completedRuns = useMemo(() => displayableRuns.filter((r) => r.outcome !== null), [displayableRuns]);
  const liveBoatCompleted = swarm.selectedRuns.filter((r) => r.outcome !== null).length;
  const plannedSwarmRuns = estimate?.planned_runs ?? Math.max(agentTarget, 1);
  const swarmFinished =
    completedRuns.length > 0 &&
    (swarm.activeExperiment?.status === "done" ||
      persistent.run.boatStatus === "done" ||
      Boolean(estimate?.confirmed) ||
      completedRuns.length >= plannedSwarmRuns);
  const runFinished = isReplay ? isConfirmed : isMarket ? isConfirmed || swarmFinished : isConfirmed;

  // Automatically open the completion popup on the price map whenever a swarm run transitions to finished.
  useEffect(() => {
    if (phase !== "running") {
      wasRunFinishedRef.current = false;
      return;
    }
    if (runFinished && !wasRunFinishedRef.current) {
      setPopupDismissed(false);
    }
    wasRunFinishedRef.current = runFinished;
  }, [phase, runFinished]);

  useEffect(() => {
    if (!runFinished || popupDismissed) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setPopupDismissed(true);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [runFinished, popupDismissed]);

  // DEV ONLY: open the completion popup on demand (button bottom left, or ?popup in the URL).
  const [devPopupOpen, setDevPopupOpen] = useState<boolean>(
    () => DEV_TOOLS && new URLSearchParams(window.location.search).has("popup"),
  );
  const [hourlyOverride, setHourlyOverride] = useState<boolean | null>(null);
  const runHourly = hourlyOverride ?? persistent.run.runHourly;

  useEffect(() => {
    if (hourlyOverride !== null && persistent.run.runHourly === hourlyOverride) setHourlyOverride(null);
  }, [hourlyOverride, persistent.run.runHourly]);

  const popupFinalOffer = estimate?.offer ?? offer;
  const oldestStep = triedHistory[triedHistory.length - 1];
  const popupStartOffer: OfferPosition = oldestStep
    ? {
        pricePerImg: oldestStep.pricePerImg,
        packImages: oldestStep.packImages,
        billingMode: START_LIVE_OFFER.billingMode,
      }
    : START_LIVE_OFFER;

  function handleToggleHourly(on: boolean) {
    setHourlyOverride(on);
    void setRunHourly(on);
  }

  /** Closes this run and opens the cost step for the next one, behind the dither curtain. */
  function handleNewRunFromPopup() {
    setCurtain({
      id: Date.now(),
      swap: () => {
        void handleStopRun();
        setPhase("setup");
      },
    });
  }

  const popupRivals = useMemo(
    () =>
      buildRivalInsights({
        competitors: activeCompetitors,
        shares: stats.rivalCounts,
        records: marketRecords,
        agents: activeAgents,
      }),
    [activeCompetitors, stats.rivalCounts, marketRecords, activeAgents],
  );

  /** `previewFinal` stands in for the optimized offer in the dev preview when no run has finished. */
  const renderCompletePopup = (onDismiss: () => void, previewFinal?: OfferPosition) => (
    <RunCompletePopup
      startPricePerImg={popupStartOffer.pricePerImg}
      finalOffer={previewFinal ?? popupFinalOffer}
      marketCutPct={stats.youPct}
      rivals={popupRivals}
      siteUrl={activeSitePrice?.site_url ?? DEFAULT_MOCK_TARGET_URL}
      isReplay={isReplay}
      runHourly={runHourly}
      onToggleHourly={handleToggleHourly}
      onNewRun={handleNewRunFromPopup}
      onDismiss={onDismiss}
    />
  );

  const refreshActiveSitePrice = useCallback(async () => {
    setActiveSitePriceError(null);
    try {
      const livePrice = await fetchActiveSitePrice();
      setActiveSitePrice(livePrice);
    } catch (err) {
      setActiveSitePriceError(err instanceof Error ? err.message : "Failed to read active Creem price");
    }
  }, []);

  useEffect(() => {
    if (phase !== "running") return;
    void refreshActiveSitePrice();
  }, [phase, refreshActiveSitePrice]);

  /**
   * Autonomous post-run loop:
   * 1. Silently enriches competitor pricing via Keenable as context for the pricing agent (not shown as a separate card).
   * 2. Runs DeepSeek on Verda to recommend a price. Nothing goes live until someone presses "Set price".
   */
  const runAutonomousPostSwarmUpdate = useCallback(
    async (runsToProcess: typeof completedRuns, force = false) => {
      if (postRunInFlightRef.current) return;
      const expKey = swarm.activeExperiment?.id ?? persistent.run.swarmExperimentId ?? "exp";
      const sig = `${expKey}:${runsToProcess.length}`;
      if (!force && sig === lastPostRunSigRef.current) return;
      lastPostRunSigRef.current = sig;
      postRunInFlightRef.current = true;

      try {
        let enrichContext: KeenableEnrichResponse | null = keenableEnrichRef.current;
        if (runsToProcess.length > 0) {
          setKeenableEnrichLoading(true);
          try {
            const enriched = await enrichMarketFromRuns(runsToProcess, {
              maxNewVendors: 4,
              includeTimeMachine: true,
            });
            enrichContext = enriched;
            setKeenableEnrich(enriched);
            if (enriched.summary.new_competitors_discovered > 0 || enriched.summary.new_records_written > 0) {
              void refreshMarket();
            }
          } catch {
            // Proceed with pricing decision even if Keenable enrichment is temporarily unreachable.
          } finally {
            setKeenableEnrichLoading(false);
          }
        }

        setPricingDecisionLoading(true);
        setPricingDecisionError(null);
        setPricingApplyResult(null);
        try {
          const res = await requestPricingDecision({
            experiment: swarm.activeExperiment,
            runs: runsToProcess,
            keenable_enrich: enrichContext,
            unit_cost_eur: unitCostEur,
            auto_apply: false,
            creem_strategy: "auto",
          });
          setPricingDecision(res);
          setActiveSitePrice(res.active_price_before);
          if (res.applied) {
            setPricingApplyResult(res.applied);
            void refreshActiveSitePrice();
          }
        } catch (err) {
          setPricingDecisionError(err instanceof Error ? err.message : "DeepSeek pricing agent failed");
        } finally {
          setPricingDecisionLoading(false);
        }
      } finally {
        postRunInFlightRef.current = false;
      }
    },
    [
      swarm.activeExperiment,
      persistent.run.swarmExperimentId,
      unitCostEur,
      refreshMarket,
      refreshActiveSitePrice,
    ],
  );

  useEffect(() => {
    if (isReplay || phase !== "running" || !isMarket || !swarmFinished) return;
    void runAutonomousPostSwarmUpdate(completedRuns, false);
  }, [isReplay, phase, isMarket, swarmFinished, completedRuns, runAutonomousPostSwarmUpdate]);

  const boatStatusSummary = useMemo(() => {
    const runState = persistent.run;
    if (!runState.active) return swarm.swarmOnline ? "Boat engine ready" : "Boat engine offline";
    if (runState.boatStatus === "launching") {
      return `Launching ${runState.agentTarget} Boat VMs…`;
    }
    if (runState.boatStatus === "running") {
      return `Boat VMs live · ${liveBoatCompleted}/${plannedSwarmRuns} agents · ${swarm.verifiedOrders.length} Creem webhooks${runState.swarmExperimentId ? ` · ${runState.swarmExperimentId}` : ""}`;
    }
    if (runState.boatStatus === "done") {
      return `Boat complete · ${swarm.selectedRuns.length || plannedSwarmRuns} agents · ${swarm.verifiedOrders.length} Creem webhooks${runState.swarmExperimentId ? ` · ${runState.swarmExperimentId}` : ""}`;
    }
    return formatBoatBadge(runState.boatStatus, runState.swarmExperimentId);
  }, [
    persistent.run,
    swarm.swarmOnline,
    liveBoatCompleted,
    plannedSwarmRuns,
    swarm.verifiedOrders.length,
    swarm.selectedRuns.length,
  ]);

  const liveLabel = persistent.run.active
    ? persistent.run.phase === "confirmed"
      ? `Run complete · ${formatPerUnit(persistent.run.offer.pricePerImg)}`
      : `Run active · started ${formatRunElapsed(persistent.run.startedAt)}`
    : "No run right now";

  /** Back to the real run: leaves a replay, or opens the active run from the hero. */
  function selectLive() {
    if (isReplay) {
      changeView(exitReplay);
      return;
    }
    if (phase === "landing" && persistent.run.active) changeView(() => hydrateActiveRun(persistent.run));
  }

  const devTools = DEV_TOOLS ? (
    <>
      <button type="button" className="dev-popup-btn mono" onClick={() => setDevPopupOpen((v) => !v)}>
        DEV · {devPopupOpen ? "Close final popup" : "Final popup"}
      </button>
      {devPopupOpen ? (
        <div className="dev-popup-stage">
          {renderCompletePopup(
            () => setDevPopupOpen(false),
            estimate?.offer ? undefined : { pricePerImg: 0.026, packImages: 150, billingMode: "credits" },
          )}
        </div>
      ) : null}
    </>
  ) : null;

  if (phase === "landing" || phase === "leaving") {
    const runActive = persistent.run.active;

    return (
      <div className={`hero-landing ${phase === "leaving" ? "is-leaving" : ""}`}>
        <HeroShaderCanvas leaving={phase === "leaving"} />
        {devTools}

        <header className="hero-topbar">
          <div className="brand hero-brand">
            <img
              src="/calibre-icon.gif"
              alt=""
              className="brand-icon"
              width={24}
              height={24}
              aria-hidden="true"
            />
            <span className="wordmark">CALIBRE</span>
          </div>

          <div className="hero-topbar-right">
            <span className={`hero-run-status mono ${runActive ? "is-active" : "is-idle"}`}>
              <span className={runActive ? "dot-live pulse-dot" : "dot-amber"} />
              {persistent.loading ? "Checking run…" : runActive ? "Run active" : "No active run"}
            </span>

            <RunPicker
              activeReplay={
                replayRecording ? { id: replayRecording.id, created_at: replayRecording.created_at } : null
              }
              liveActive={persistent.run.active}
              liveLabel={liveLabel}
              onSelectLive={selectLive}
              onSelectReplay={(id) => void handlePlaySavedReplay(id)}
              error={replayError}
            />
          </div>
        </header>

        <main className="hero-center">
          <div className="hero-kicker mono">{PRODUCT_NAME_UPPER} · CREEM TEST CHECKOUT · LIVE SWARM</div>
          <h1 className="hero-title">
            Find your <em>clearing price</em>.
          </h1>
          <p className="hero-sub">
            Release a blind swarm of autonomous buyer agents against live competitors and watch your price
            find equilibrium in real time.
          </p>

          {runActive ? (
            <div className="hero-active-card">
              <div className="hac-top mono">
                <span className={`hac-badge ${persistent.run.phase === "confirmed" ? "is-confirmed" : ""}`}>
                  ● RUN ACTIVE ·{" "}
                  {persistent.run.phase === "confirmed" ? "CONFIRMED" : `STEP ${persistent.run.iteration}/8`}
                </span>
                <span>started {formatRunElapsed(persistent.run.startedAt)}</span>
              </div>
              <div className="hac-metrics mono">
                <strong>{formatPerUnit(persistent.run.offer.pricePerImg)}</strong>
                <span>·</span>
                <span>{persistent.run.youPct}% cut</span>
                <span>·</span>
                <span>
                  {persistent.run.agentTarget} {persistent.run.agentTarget === 1 ? "agent" : "agents"}
                </span>
              </div>
              <div className="hac-boat mono">{boatStatusSummary}</div>
              <div className="hac-actions mono">
                <button
                  type="button"
                  className="hero-start-btn"
                  onClick={() => changeView(() => hydrateActiveRun(persistent.run))}
                >
                  Open active run →
                </button>
                <button
                  type="button"
                  className="stop-run-btn"
                  disabled={persistent.busy}
                  onClick={() => void handleStopRun()}
                >
                  {persistent.busy
                    ? "Stopping…"
                    : persistent.run.phase === "confirmed"
                      ? "New run"
                      : "Stop run"}
                </button>
              </div>
            </div>
          ) : (
            <div className="hero-controls">
              <fieldset className="hero-agent-pick mono" aria-label="Swarm size">
                {AGENT_COUNTS.map((n) => (
                  <button
                    key={n}
                    type="button"
                    className={agentTarget === n ? "hero-chip active" : "hero-chip"}
                    onClick={() => setAgentTarget(n)}
                  >
                    {n} {n === 1 ? "agent" : "agents"}
                  </button>
                ))}
              </fieldset>

              <button
                type="button"
                className="hero-start-btn mono"
                disabled={persistent.loading || persistent.busy}
                onClick={enterSetup}
              >
                {persistent.busy ? "Starting…" : "Start swarm →"}
              </button>
            </div>
          )}

          <RunOnYourProduct />
        </main>
      </div>
    );
  }

  return (
    <div className={`unified-page phase-${phase}`}>
      {devTools}
      <header className="topbar">
        <div className="brand-left">
          <button type="button" className="brand" onClick={isReplay ? exitReplay : returnToLanding}>
            <img
              src="/calibre-icon.gif"
              alt=""
              className="brand-icon"
              width={22}
              height={22}
              aria-hidden="true"
            />
            <span className="wordmark">CALIBRE</span>
          </button>

          {phase === "running" ? (
            <div className="run-meter mono" role="status" aria-label="Run progress">
              <div className="meter-segs" aria-hidden="true">
                {[1, 2, 3, 4, 5, 6, 7, 8].map((stepNum) => {
                  const filled = liveMode
                    ? Math.floor(((estimate?.progress_pct ?? 0) / 100) * 8)
                    : iteration - 1;
                  const done = isConfirmed || stepNum <= filled;
                  const current = !isConfirmed && isOptimizing && stepNum === filled + 1;
                  return (
                    <span
                      key={stepNum}
                      className={`m-seg ${done ? (isConfirmed ? "confirmed" : "done") : ""} ${current ? "active" : ""}`}
                    />
                  );
                })}
              </div>
              <span className={`meter-label ${isConfirmed ? "is-high" : ""}`}>
                {isConfirmed
                  ? `Confirmed · ${formatPerUnit(offer.pricePerImg)}`
                  : liveMode
                    ? estimate
                      ? `${estimate.finished_runs}/${estimate.planned_runs} runs · ${formatPerUnit(offer.pricePerImg)}`
                      : "Starting agents…"
                    : `Searching · ${formatPerUnit(offer.pricePerImg)}`}
              </span>
            </div>
          ) : null}
        </div>

        {phase !== "running" ? (
          <div className="phase-tag mono">
            {phase === "setup" ? "STEP 1 · SET YOUR COST" : "STEP 2 · DEPLOYING THE SWARM"}
          </div>
        ) : null}

        <div className={`top-actions mono ${phase === "running" ? "" : "is-hidden"}`}>
          {!isReplay && isMarket && competitors.some((c) => c.id === "cmp_novapulse") ? (
            <button
              type="button"
              className="trigger-btn mono"
              disabled={triggerBusy}
              onClick={() => void handleTriggerRivalChange()}
            >
              {triggerBusy
                ? "Updating…"
                : demoPriceCents < 300
                  ? "Reset NovaPulse (€0.045)"
                  : "Cut NovaPulse → €0.022"}
            </button>
          ) : null}
          {!isReplay ? (
            <button
              type="button"
              className="stop-run-btn compact"
              disabled={persistent.busy}
              onClick={() => (isConfirmed ? void handleNewRunFromPopup() : void handleFinishRun())}
            >
              {persistent.busy ? "Stopping…" : isConfirmed ? "New run" : "Stop run"}
            </button>
          ) : null}
          <RunPicker
            activeReplay={
              replayRecording ? { id: replayRecording.id, created_at: replayRecording.created_at } : null
            }
            liveActive={persistent.run.active}
            liveLabel={liveLabel}
            onSelectLive={selectLive}
            onSelectReplay={(id) => void handlePlaySavedReplay(id)}
            error={replayError}
          />
        </div>

        {/* Hairline Top-Bar Progress Track */}
        <div className="topbar-progress" aria-hidden="true">
          <div
            className={`topbar-progress-fill ${isConfirmed ? "confirmed" : ""}`}
            style={{
              width: `${isConfirmed ? 100 : liveMode ? (estimate?.progress_pct ?? 0) : Math.min(95, (iteration / 8) * 100)}%`,
            }}
          />
        </div>
      </header>

      {/* RESTORED CLEAN LEFT RAIL + FULL-HEIGHT MAP */}
      <section
        className={`map-viewport ${phase === "setup" ? "is-collapsed" : ""} ${insight ? "is-insight" : ""} ${phase === "running" && runFinished ? "is-rail-hidden" : ""}`}
        aria-label="Live price optimization map"
      >
        <aside className="left-rail">
          <div className="rail-top">
            <div className="cut-block cut-block-top">
              <div className="cut-meta mono">
                <span>YOUR MARKET CUT</span>
                <span>{dateLabel}</span>
              </div>

              <div className="cut-row">
                <span
                  className={`cut-num mono ${isConfirmed || stats.youPct >= 50 ? "is-high" : stats.youPct <= 25 ? "is-low" : ""}`}
                >
                  {liveWaiting ? (
                    <Spinner size="lg" label="Waiting for the first agent" />
                  ) : (
                    `${stats.youPct}%`
                  )}
                </span>
                <span className="cut-ci mono">
                  {CURRENCY_SYMBOL}
                  {stats.expectedProfitPerAgentEur.toFixed(2)}/agent · {stats.marginPct}% margin
                </span>
              </div>

              <div className="offer-line mono">
                <strong>{formatPerUnit(offer.pricePerImg)}</strong>
                <span>·</span>
                <span>
                  {offer.packImages} {UNIT.plural}
                </span>
                <span>·</span>
                <span>{formatOfferHeadline(offer)}</span>
              </div>

              <div className="cost-line mono">
                <span className="cost-swatch" aria-hidden="true" />
                <span>
                  Cost <strong>{formatPerUnit(unitCostEur)}</strong> + Creem 3.9% + 40¢
                </span>
              </div>
            </div>

            <div className="mode-block">
              <div className="block-label mono">BILLING MODE</div>
              <div className="mode-grid mono" role="tablist" aria-label="Billing mode">
                {BILLING_MODES.map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    role="tab"
                    aria-selected={offer.billingMode === m.id}
                    className={offer.billingMode === m.id ? "mode-btn active" : "mode-btn"}
                    onClick={() => handleSelectBillingMode(m.id)}
                  >
                    {m.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="rivals-block">
              <div className="block-label mono">
                HERD DISTRIBUTION ({formatAgentCount(telemetry.activeAgents)} AGENTS)
              </div>
              {herdRivals.length === 0 && (liveWaiting || activeCompetitors.length === 0) ? (
                <div className="rival-skeleton" aria-hidden="true">
                  {[0, 1, 2, 3].map((i) => (
                    <span key={i} className="skeleton-row" />
                  ))}
                </div>
              ) : null}
              <div
                className="rival-list"
                style={{ height: Math.min(rivalRanks.size, MAX_RIVAL_ROWS) * RIVAL_ROW_H }}
              >
                {herdRivals.map((comp) => {
                  const share = stats.rivalCounts[comp.id] ?? 0;
                  const isHovered = hoveredCompetitorId === comp.id;
                  const rank = rivalRanks.get(comp.id) ?? 0;
                  if (rank >= MAX_RIVAL_ROWS) return null;
                  const isLeader = rank === 0 && share > 0;
                  const isLast = rank === Math.min(rivalRanks.size, MAX_RIVAL_ROWS) - 1;
                  return (
                    <div
                      key={comp.id}
                      className={`rival-row ${isHovered ? "is-hovered" : ""} ${isLast ? "is-last" : ""}`}
                      style={{
                        transform: `translateY(${rank * RIVAL_ROW_H}px)`,
                        zIndex: MAX_RIVAL_ROWS - rank,
                      }}
                      onPointerEnter={() => setHoveredCompetitorId(comp.id)}
                      onPointerLeave={() =>
                        setHoveredCompetitorId((prev) => (prev === comp.id ? null : prev))
                      }
                    >
                      <div className="r-left">
                        {comp.logoSrc ? <img src={comp.logoSrc} alt="" className="r-mini-logo" /> : null}
                        <div>
                          <div className="r-name">{comp.name}</div>
                          <div className="r-meta mono">{comp.liveTag}</div>
                        </div>
                      </div>
                      <span className={`r-val mono ${isLeader && !liveWaiting ? "is-lead" : ""}`}>
                        {liveWaiting ? <Spinner size="sm" /> : `${share}%`}
                      </span>
                    </div>
                  );
                })}
              </div>
              {liveMode && liveAgg.otherPct > 0 ? (
                <div className="herd-other mono">Other vendors · {liveAgg.otherPct}%</div>
              ) : null}
              {liveMode && liveAgg.targetBuyers > 0 ? (
                <div className="insight-line mono">
                  <span className="insight-k">AGENT-READY CHECKOUT</span>
                  <span>
                    {liveAgg.agentApiBuyers}/{liveAgg.targetBuyers} {PRODUCT_NAME} buyers paid through it ·{" "}
                    {liveAgg.agentReadyCites} cite it
                  </span>
                </div>
              ) : null}
            </div>
          </div>
        </aside>

        <div className="map-column">
          <div className="map-stage-wrap">
            {isReplay && replayFrame ? (
              <ReplayChip
                frame={replayFrame}
                playing={replayPlaying}
                speed={replaySpeed}
                onTogglePlay={() => {
                  if (replayFrame.playheadMs >= replayFrame.durationMs) {
                    if (replayRecording) startReplayRecording(replayRecording);
                  } else {
                    setReplayPlaying((p) => !p);
                  }
                }}
                onRestart={() => {
                  if (replayRecording) startReplayRecording(replayRecording);
                }}
                onSeek={(ms) => {
                  setReplayPlaying(false);
                  setReplayPlayheadMs(ms);
                }}
                onSpeedChange={setReplaySpeed}
              />
            ) : null}
            <DynamicDitherMap
              day={clampedDay}
              offer={offer}
              competitors={mapCompetitors}
              scale={scale}
              showHistoryTrails={false}
              triedHistory={triedHistory}
              stepVector={stepVector}
              isOptimizing={isOptimizing}
              isConfirmed={isConfirmed}
              realOnly={isMarket}
              liveRuns={liveMode ? liveRunsForMap : displayableRuns}
              empiricalBias={empiricalBias}
              hoveredCompetitorId={hoveredCompetitorId}
              onHoverCompetitor={setHoveredCompetitorId}
              unitCostEur={unitCostEur}
              onSetUnitCost={handleSetUnitCost}
              revealed={phase === "running"}
              costEditable={phase === "setup"}
              insight={insight}
              onToggleInsight={
                phase === "running"
                  ? () => {
                      if (insight) {
                        closeInsight();
                      } else {
                        setPopupDismissed(true);
                        setInsight(true);
                      }
                    }
                  : undefined
              }
              liveAgents={liveMode ? activeAgents : []}
              variants={activeInit?.variants ?? []}
              phaseFilter={insight ? phaseFilter : null}
              selectedAgentId={insight ? selectedAgentId : null}
              onSelectAgent={setSelectedAgentId}
              focusPoints={focusPoints}
            />

            {liveMode && activeAgents.length === 0 ? (
              <div className="live-wait">
                <Spinner size="lg" label="Waiting for the first agent" />
              </div>
            ) : null}
            {phase === "setup" ? (
              <SetupPanel
                unitCostEur={unitCostEur}
                agentTarget={agentTarget}
                disabled={persistent.loading || persistent.busy}
                error={launchError}
                onRelease={releaseSwarm}
              />
            ) : null}
            {phase === "loading" ? <LoadingPanel agentTarget={agentTarget} durationMs={LOADING_MS} /> : null}

            {phase === "running" && runFinished && popupDismissed ? (
              <button
                type="button"
                className="scp-reopen-pill mono"
                onClick={() => {
                  closeInsight();
                  setPopupDismissed(false);
                }}
              >
                <span className="dot-confirmed" aria-hidden="true" />
                {(pricingApplyResult ?? pricingDecision?.applied)
                  ? "Creem updated live · Open summary ↗"
                  : "Optimization complete · Open summary ↗"}
              </button>
            ) : null}
          </div>
        </div>

        <CheckoutPipeline
          telemetry={telemetry}
          isRunning={isOptimizing}
          isConverged={isConfirmed}
          loading={liveMode && activeAgents.length === 0}
          compact={insight}
          selectedPhase={insight ? phaseFilter : null}
          onSelectPhase={insight ? (p) => setPhaseFilter((prev) => (prev === p ? null : p)) : undefined}
        />
      </section>

      {/* COHESIVE, SIMPLIFIED NORDIC DITHERED BREAKDOWN BELOW */}
      {phase === "running" ? (
        <SwarmVisualizations
          telemetry={telemetry}
          agentTarget={agentTarget}
          verifiedOrdersCount={
            isReplay ? (replayFrame?.estimate?.verified_orders ?? 0) : swarm.verifiedOrders.length
          }
          isConverged={isConfirmed}
          estimate={estimate}
          errorNote={
            !isReplay && (persistent.run.boatStatus === "error" || persistent.run.boatStatus === "offline")
              ? boatLaunchNote
              : null
          }
        />
      ) : null}

      {phase === "running" && runFinished && !popupDismissed
        ? renderCompletePopup(() => setPopupDismissed(true))
        : null}

      {curtain ? (
        <DitherTransition
          runId={curtain.id}
          onCovered={curtain.swap}
          onDone={() => setCurtain((c) => (c?.id === curtain.id ? null : c))}
        />
      ) : null}
    </div>
  );
}
