import type { PricingModel } from "@arctic/contracts";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { DynamicDitherMap } from "./components/DynamicDitherMap.tsx";
import { HeroShaderCanvas } from "./components/HeroShaderCanvas.tsx";
import {
  buildLiveTelemetry,
  CHECKOUT_PHASES,
  computeNextOptimizationStep,
  type TriedPricePoint,
} from "./data/liveOptimizer.ts";
import {
  BILLING_MODES,
  type CompetitorSpec,
  computeMarketCut,
  formatDateFromStart,
  formatOfferHeadline,
  getCompetitorAtDay,
  getQuoteForOffer,
  LIVE_SCALE,
  MILESTONES,
  MOCK_COMPETITORS,
  MOCK_SCALE,
  MOCK_START_UTC,
  type OfferPosition,
  TOTAL_DAYS,
} from "./data/marketField.ts";
import {
  buildCompetitorsFromSnapshot,
  DEFAULT_LIVE_COMPETITORS,
  fetchMarketSnapshot,
  LIVE_MILESTONES,
  LIVE_START_UTC,
  LIVE_TOTAL_DAYS,
  triggerControlledPriceCut,
} from "./data/marketSnapshot.ts";
import { DEFAULT_MOCK_TARGET_URL, FALLBACK_VERDA_MODELS } from "./data/swarmClient.ts";
import { useSwarmRunner } from "./data/useSwarmRunner.ts";

type DataMode = "market" | "mock";

const START_LIVE_OFFER: OfferPosition = {
  pricePerImg: 0.068,
  packImages: 260,
  billingMode: "credits",
};

const START_MOCK_OFFER: OfferPosition = {
  pricePerImg: 0.102,
  packImages: 280,
  billingMode: "credits",
};

const BASE_AGENT_COUNTS = [50, 100, 300] as const;
const AGENT_SCALES = [1, 10, 100] as const;
const MAX_BOAT_AGENTS = 50;

function formatAgentCount(n: number): string {
  if (n >= 1_000) {
    const k = n / 1_000;
    return Number.isInteger(k) ? `${k}k` : `${k.toFixed(1)}k`;
  }
  return String(n);
}

function formatCompact(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}k`;
  return String(n);
}

function nowClock(): string {
  return new Date().toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

export function App() {
  // Stage 1 (hero shader) -> Stage 2 (full live map + below-the-fold swarm monitor)
  const [started, setStarted] = useState<boolean>(false);
  const [dataMode, setDataMode] = useState<DataMode>("market");
  const [baseAgentCount, setBaseAgentCount] = useState<number>(100);
  const [agentScale, setAgentScale] = useState<(typeof AGENT_SCALES)[number]>(10);
  const agentTarget = baseAgentCount * agentScale;

  // Connected real Boat/HTTP swarm + D1 Creem bridge
  const swarm = useSwarmRunner();

  // Live market DB state
  const [liveCompetitors, setLiveCompetitors] = useState<CompetitorSpec[]>(DEFAULT_LIVE_COMPETITORS);
  const [liveConnected, setLiveConnected] = useState<boolean>(false);
  const [demoPriceCents, setDemoPriceCents] = useState<number>(450);
  const [triggerBusy, setTriggerBusy] = useState<boolean>(false);

  // Pull-up History timeline state
  const [timeOpen, setTimeOpen] = useState<boolean>(false);
  const [day, setDay] = useState<number>(LIVE_TOTAL_DAYS);
  const [playingTime, setPlayingTime] = useState<boolean>(false);

  // Autonomous optimization character state
  const [offer, setOffer] = useState<OfferPosition>(START_LIVE_OFFER);
  const [isOptimizing, setIsOptimizing] = useState<boolean>(false);
  const [iteration, setIteration] = useState<number>(0);
  const [tick, setTick] = useState<number>(0);
  const [runEpoch, setRunEpoch] = useState<number>(0);
  const [stepVector, setStepVector] = useState<{ from: OfferPosition; to: OfferPosition } | null>(null);
  const [triedHistory, setTriedHistory] = useState<TriedPricePoint[]>([]);
  const [hoveredCompetitorId, setHoveredCompetitorId] = useState<string | null>(null);
  const [boatLaunchNote, setBoatLaunchNote] = useState<string | null>(null);

  const glideRafRef = useRef<number>(0);
  const kickoffTimeoutRef = useRef<number>(0);
  const motionGenRef = useRef<number>(0);
  const iterationRef = useRef<number>(0);
  const offerRef = useRef<OfferPosition>(offer);
  offerRef.current = offer;

  const isMarket = dataMode === "market";
  const totalDays = isMarket ? LIVE_TOTAL_DAYS : TOTAL_DAYS;
  const startUtc = isMarket ? LIVE_START_UTC : MOCK_START_UTC;
  const milestones = isMarket ? LIVE_MILESTONES : MILESTONES;
  const scale = isMarket ? LIVE_SCALE : MOCK_SCALE;
  const competitors = isMarket ? liveCompetitors : MOCK_COMPETITORS;
  const clampedDay = Math.min(day, totalDays);

  const empiricalBias = useMemo(() => {
    if (swarm.analytics.validRuns < 3) return 0;
    const delta = (swarm.analytics.overallConversionPct - 50) / 100;
    return Math.max(-0.22, Math.min(0.22, delta * 0.4));
  }, [swarm.analytics.validRuns, swarm.analytics.overallConversionPct]);

  const refreshMarket = useCallback(async () => {
    try {
      const snap = await fetchMarketSnapshot();
      const built = buildCompetitorsFromSnapshot(snap);
      if (built.length > 0) setLiveCompetitors(built);
      if (snap.demo_competitor) setDemoPriceCents(snap.demo_competitor.price_cents);
      setLiveConnected(true);
    } catch {
      setLiveConnected(false);
    }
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
    const duration = 920;
    const t0 = performance.now();

    const frame = (now: number) => {
      if (motionGenRef.current !== gen) {
        glideRafRef.current = 0;
        return;
      }
      const raw = Math.min(1, (now - t0) / duration);
      const ease = 1 - (1 - raw) ** 3;
      const p = from.pricePerImg + (to.pricePerImg - from.pricePerImg) * ease;
      const v = from.packImages + (to.packImages - from.packImages) * ease;
      const nextFrame: OfferPosition = {
        pricePerImg: Math.round(p * 500) / 500,
        packImages: Math.round(v / 5) * 5,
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

  // Real-time 1s telemetry heartbeat while active
  useEffect(() => {
    if (!started || !isOptimizing) return;
    const id = window.setInterval(() => {
      setTick((prev) => prev + 1);
    }, 1000);
    return () => window.clearInterval(id);
  }, [started, isOptimizing]);

  // Every ~2.4s, LumenFrame computes a noisy optimization vector and moves along it!
  // Includes runEpoch so restarting/switching billing mode resets the 2.4s cadence cleanly.
  // biome-ignore lint/correctness/useExhaustiveDependencies: runEpoch intentionally resets the interval phase
  useEffect(() => {
    if (!started || !isOptimizing) return;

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
      );

      const result = computeMarketCut(nextOffer, clampedDay, competitors, scale, empiricalBias);
      setTriedHistory((hist) =>
        [
          {
            step: nextIter,
            pricePerImg: nextOffer.pricePerImg,
            packImages: nextOffer.packImages,
            youPct: result.youPct,
            profitPerAgentEur: result.expectedProfitPerAgentEur,
            noiseDelta,
            timestamp: nowClock(),
          },
          ...hist,
        ].slice(0, 14),
      );

      if (converged && nextIter >= 12) {
        setStepVector(null);
        glideToOffer(cur, nextOffer);
        setIsOptimizing(false);
        return;
      }

      setStepVector({ from: cur, to: nextOffer });
      glideToOffer(cur, nextOffer);
    }, 2400);

    return () => window.clearInterval(timer);
  }, [started, isOptimizing, runEpoch, clampedDay, competitors, scale, empiricalBias, glideToOffer]);

  // History timeline playback
  useEffect(() => {
    if (!playingTime) return;
    const timer = window.setInterval(() => {
      setDay((prev) => {
        if (prev >= totalDays) {
          setPlayingTime(false);
          return totalDays;
        }
        return prev + 1;
      });
    }, 105);
    return () => window.clearInterval(timer);
  }, [playingTime, totalDays]);

  function beginOptimization(
    startPt: OfferPosition,
    overrides?: {
      dayOverride?: number;
      competitorsOverride?: CompetitorSpec[];
      scaleOverride?: typeof scale;
    },
  ) {
    cancelActiveMotion();
    const gen = motionGenRef.current;
    const evalDay = overrides?.dayOverride ?? clampedDay;
    const evalComps = overrides?.competitorsOverride ?? competitors;
    const evalScale = overrides?.scaleOverride ?? scale;

    offerRef.current = startPt;
    setOffer(startPt);
    setStarted(true);
    setIsOptimizing(true);
    iterationRef.current = 1;
    setIteration(1);
    setTick(1);
    setRunEpoch((prev) => prev + 1);

    const firstEval = computeMarketCut(startPt, evalDay, evalComps, evalScale, empiricalBias);
    const firstNext = computeNextOptimizationStep(startPt, 1, evalDay, evalComps, evalScale, empiricalBias);
    setStepVector({ from: startPt, to: firstNext.nextOffer });
    setTriedHistory([
      {
        step: 1,
        pricePerImg: startPt.pricePerImg,
        packImages: startPt.packImages,
        youPct: firstEval.youPct,
        profitPerAgentEur: firstEval.expectedProfitPerAgentEur,
        noiseDelta: 0,
        timestamp: nowClock(),
      },
    ]);

    kickoffTimeoutRef.current = window.setTimeout(() => {
      kickoffTimeoutRef.current = 0;
      if (motionGenRef.current !== gen) return;
      glideToOffer(startPt, firstNext.nextOffer, gen);
    }, 520);
  }

  function pauseOptimization() {
    cancelActiveMotion();
    setStepVector(null);
    setIsOptimizing(false);
  }

  function computeBoatBatchSize(): number {
    return Math.min(MAX_BOAT_AGENTS, Math.max(10, Math.round(agentTarget / 20)));
  }

  function startSwarmRun(customStart?: OfferPosition, launchBoat = false) {
    const startPt = customStart ?? (isMarket ? START_LIVE_OFFER : START_MOCK_OFFER);
    beginOptimization(startPt);
    if (launchBoat && swarm.swarmOnline && !swarm.isRunning) {
      void handleLaunchRealBoatBatch(computeBoatBatchSize());
    }
  }

  function switchDataMode(next: DataMode) {
    if (next === dataMode) return;
    cancelActiveMotion();
    setDataMode(next);
    setPlayingTime(false);
    setHoveredCompetitorId(null);
    const nextDay = next === "market" ? LIVE_TOTAL_DAYS : TOTAL_DAYS;
    const nextStart = next === "market" ? START_LIVE_OFFER : START_MOCK_OFFER;
    const nextComps = next === "market" ? liveCompetitors : MOCK_COMPETITORS;
    const nextScale = next === "market" ? LIVE_SCALE : MOCK_SCALE;
    setDay(nextDay);
    if (started) {
      beginOptimization(nextStart, {
        dayOverride: nextDay,
        competitorsOverride: nextComps,
        scaleOverride: nextScale,
      });
    } else {
      offerRef.current = nextStart;
      setOffer(nextStart);
      setTriedHistory([]);
      setStepVector(null);
    }
  }

  function handleSelectBillingMode(mode: PricingModel) {
    const cur = offerRef.current;
    if (cur.billingMode === mode && isOptimizing) return;
    const preset = BILLING_MODES.find((b) => b.id === mode);
    const nextPt: OfferPosition = {
      pricePerImg: cur.pricePerImg,
      packImages: cur.billingMode === mode ? cur.packImages : (preset?.defaultPackImages ?? cur.packImages),
      billingMode: mode,
    };
    beginOptimization(nextPt);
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

  async function handleLaunchRealBoatBatch(boatCountOverride?: number) {
    if (!swarm.swarmOnline) {
      setBoatLaunchNote(
        `Swarm engine is offline at ${swarm.swarmBase}. Wait for connection or check the SWARM_SERVICE Worker binding.`,
      );
      return;
    }
    const boatCount = Math.min(MAX_BOAT_AGENTS, Math.max(1, boatCountOverride ?? computeBoatBatchSize()));
    const modelId = swarm.availableModels[0] ?? FALLBACK_VERDA_MODELS[0]?.id ?? "deepseek-4-1-flash-1017";
    const freshSeed = Math.floor(Date.now() % 1_000_000);
    try {
      setBoatLaunchNote(
        `Launching ${boatCount} real Boat VM buyer agents against LumenFrame Creem checkout…`,
      );
      await swarm.launchRun({
        name: `Calibre Boat Live (${boatCount} VMs)`,
        sandbox_in_boat: true,
        boat_snapshot: swarm.boatSnapshotDefault || "shadow-market-buyer-v1",
        vm_type: "small",
        agent_count: boatCount,
        max_concurrency: Math.min(25, boatCount),
        seed: freshSeed,
        max_steps: 24,
        models: [modelId],
        target_origin: swarm.targetOriginDefault || DEFAULT_MOCK_TARGET_URL,
      });
      setBoatLaunchNote(
        `${boatCount} Boat sandboxes launched — agents browse in Chromium and pay via Creem test checkout.`,
      );
    } catch (err) {
      setBoatLaunchNote(err instanceof Error ? err.message : "Failed to start real Boat swarm batch.");
    }
  }

  function togglePlayTime() {
    if (clampedDay >= totalDays) setDay(0);
    setPlayingTime((p) => !p);
  }

  const stats = useMemo(
    () => computeMarketCut(offer, clampedDay, competitors, scale, empiricalBias),
    [offer, clampedDay, competitors, scale, empiricalBias],
  );

  const activeCompetitors = useMemo(
    () => competitors.map((c) => getCompetitorAtDay(c, clampedDay)).filter((c) => c.presence > 0.1),
    [competitors, clampedDay],
  );

  const topRivalName = useMemo(() => {
    let topName = activeCompetitors[0]?.name ?? "competitors";
    let topVal = -1;
    for (const c of activeCompetitors) {
      const share = stats.rivalCounts[c.id] ?? 0;
      if (share > topVal) {
        topVal = share;
        topName = c.name;
      }
    }
    return topName;
  }, [activeCompetitors, stats.rivalCounts]);

  const excerpt = useMemo(
    () => getQuoteForOffer(offer, stats.youPct, topRivalName, swarm.selectedRuns),
    [offer, stats.youPct, topRivalName, swarm.selectedRuns],
  );

  const telemetry = useMemo(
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
        swarm.selectedRuns,
      ),
    [tick, iteration, agentTarget, offer, clampedDay, competitors, scale, empiricalBias, swarm.selectedRuns],
  );

  const dateLabel = formatDateFromStart(startUtc, clampedDay);

  // ═══════════════════════════════════════════════════════════════════════════
  // STAGE 1: CENTERED NORDIC DITHERED SHADER HERO ("START SWARM")
  // ═══════════════════════════════════════════════════════════════════════════
  if (!started) {
    return (
      <div className="hero-landing">
        <HeroShaderCanvas />

        <header className="hero-topbar">
          <div className="brand hero-brand">
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
              <circle cx="8" cy="8" r="6.5" stroke="#0A1322" strokeWidth="1.4" />
              <circle cx="8" cy="8" r="2.2" fill="#1D4ED8" />
            </svg>
            <span className="wordmark">CALIBRE</span>
          </div>

          <div className="source-toggle mono" role="tablist" aria-label="Market data source">
            <button
              type="button"
              role="tab"
              aria-selected={isMarket}
              className={isMarket ? "src-btn active" : "src-btn"}
              onClick={() => switchDataMode("market")}
            >
              <span className={liveConnected ? "dot-live" : "dot-amber"} />
              Market DB
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={!isMarket}
              className={!isMarket ? "src-btn active" : "src-btn"}
              onClick={() => switchDataMode("mock")}
            >
              Mock
            </button>
          </div>
        </header>

        <main className="hero-center">
          <div className="hero-kicker mono">LUMENFRAME · CREEM TEST CHECKOUT · LIVE SWARM</div>
          <h1 className="hero-title">
            Find your <em>clearing price</em>.
          </h1>
          <p className="hero-sub">
            Release a blind swarm of autonomous buyer agents against live competitors and watch your price
            find equilibrium in real time.
          </p>

          <div className="hero-controls">
            <fieldset className="hero-agent-pick mono" aria-label="Swarm size">
              {BASE_AGENT_COUNTS.map((n) => {
                const scaled = n * agentScale;
                return (
                  <button
                    key={n}
                    type="button"
                    className={baseAgentCount === n ? "hero-chip active" : "hero-chip"}
                    onClick={() => setBaseAgentCount(n)}
                  >
                    {formatAgentCount(scaled)} agents
                  </button>
                );
              })}
            </fieldset>

            <fieldset className="hero-agent-pick mono" aria-label="Swarm scale multiplier">
              {AGENT_SCALES.map((s) => (
                <button
                  key={s}
                  type="button"
                  className={agentScale === s ? "hero-chip active" : "hero-chip"}
                  onClick={() => setAgentScale(s)}
                >
                  ×{s}
                </button>
              ))}
            </fieldset>

            <button
              type="button"
              className="hero-start-btn mono"
              onClick={() => startSwarmRun(undefined, true)}
            >
              Start swarm →
            </button>
          </div>
        </main>
      </div>
    );
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // STAGE 2 + 3: FULL-SIZE CONSISTENT LIVE MAP + SCROLLABLE SWARM TELEMETRY
  // ═══════════════════════════════════════════════════════════════════════════
  const maxPhaseCount = Math.max(1, ...Object.values(telemetry.phaseCounts));

  return (
    <div className="unified-page">
      {/* Sticky Minimal Instrument Top Bar */}
      <header className="topbar">
        <div className="brand-left">
          <button type="button" className="brand" onClick={() => setStarted(false)}>
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
              <circle cx="8" cy="8" r="6.5" stroke="#0A1322" strokeWidth="1.4" />
              <circle cx="8" cy="8" r="2.2" fill="#1D4ED8" />
            </svg>
            <span className="wordmark">CALIBRE</span>
          </button>

          <div className={`run-status-pill mono ${isOptimizing ? "is-running" : "is-settled"}`}>
            <span className={isOptimizing ? "dot-live pulse-dot" : "dot-settled"} />
            {isOptimizing
              ? `OPTIMIZING · STEP ${iteration} · TRYING €${offer.pricePerImg.toFixed(3)}/IMG`
              : `SETTLED · €${offer.pricePerImg.toFixed(3)}/IMG (${stats.youPct}% CUT)`}
          </div>
        </div>

        <div className="top-actions mono">
          <button
            type="button"
            className="ghost-btn"
            onClick={() => (isOptimizing ? pauseOptimization() : startSwarmRun(offerRef.current))}
          >
            {isOptimizing ? "Pause search" : "Re-optimize"}
          </button>

          <a href="#telemetry" className="ghost-btn">
            ↓ Swarm data
          </a>

          <div className="source-toggle" role="tablist" aria-label="Market data source">
            <button
              type="button"
              role="tab"
              aria-selected={isMarket}
              className={isMarket ? "src-btn active" : "src-btn"}
              onClick={() => switchDataMode("market")}
            >
              <span className={liveConnected ? "dot-live" : "dot-amber"} />
              Market DB
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={!isMarket}
              className={!isMarket ? "src-btn active" : "src-btn"}
              onClick={() => switchDataMode("mock")}
            >
              Mock
            </button>
          </div>
        </div>
      </header>

      {/* FULL-HEIGHT CONSISTENT LIVE MAP VIEWPORT */}
      <section className="map-viewport" aria-label="Live price optimization map">
        <aside className="left-rail">
          <div className="rail-top">
            <div className="cut-block cut-block-top">
              <div className="cut-meta mono">
                <span>YOUR MARKET CUT</span>
                <span>{dateLabel}</span>
              </div>

              <div className="cut-row">
                <span
                  className={`cut-num mono ${stats.youPct >= 50 ? "is-high" : stats.youPct <= 25 ? "is-low" : ""}`}
                >
                  {stats.youPct}%
                </span>
                <span className="cut-ci mono">
                  €{stats.expectedProfitPerAgentEur.toFixed(2)}/agent · {stats.marginPct}% margin
                </span>
              </div>

              <div className="offer-line mono">
                <strong>€{offer.pricePerImg.toFixed(3)}/img</strong>
                <span>·</span>
                <span>{offer.packImages} images</span>
                <span>·</span>
                <span>{formatOfferHeadline(offer)}</span>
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
              <div className="rival-list">
                {activeCompetitors.map((comp) => {
                  const share = stats.rivalCounts[comp.id] ?? 0;
                  const isHovered = hoveredCompetitorId === comp.id;
                  return (
                    <div
                      key={comp.id}
                      className={`rival-row ${isHovered ? "is-hovered" : ""}`}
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
                      <span className="r-val mono">{share}%</span>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>

          <div className="quote-block">
            <blockquote>“{excerpt.quote}”</blockquote>
            <div className="quote-by mono">{excerpt.byline}</div>
          </div>
        </aside>

        <div className="map-column">
          <div className="map-stage-wrap">
            <DynamicDitherMap
              day={clampedDay}
              offer={offer}
              competitors={competitors}
              scale={scale}
              showHistoryTrails={timeOpen}
              triedHistory={triedHistory}
              stepVector={stepVector}
              isOptimizing={isOptimizing}
              liveRuns={swarm.selectedRuns}
              empiricalBias={empiricalBias}
              hoveredCompetitorId={hoveredCompetitorId}
              onHoverCompetitor={setHoveredCompetitorId}
              canReset={true}
              onMoveOffer={(pos) => {
                cancelActiveMotion();
                const nextPt: OfferPosition = {
                  pricePerImg: pos.pricePerImg,
                  packImages: pos.packImages,
                  billingMode: offerRef.current.billingMode,
                };
                offerRef.current = nextPt;
                setOffer(nextPt);
                setStepVector(null);
                iterationRef.current = 1;
                setIteration(1);
                setIsOptimizing(true);
                setRunEpoch((prev) => prev + 1);
              }}
              onResetAll={() => {
                setDay(totalDays);
                beginOptimization(isMarket ? START_LIVE_OFFER : START_MOCK_OFFER, {
                  dayOverride: totalDays,
                });
              }}
            />

            {/* Pull-Up History Handle at Bottom Center */}
            <button
              type="button"
              className={`time-pull-tab mono ${timeOpen ? "open" : ""}`}
              onClick={() => {
                setPlayingTime(false);
                setTimeOpen((prev) => !prev);
              }}
              aria-expanded={timeOpen}
            >
              <span className="pull-arrow">{timeOpen ? "▼" : "▲"}</span>
              <span>{timeOpen ? "Hide history" : `History · ${dateLabel}`}</span>
            </button>
          </div>

          {/* Slide-Up Historical Timeline Drawer */}
          <div className={`timeline-tray ${timeOpen ? "open" : ""}`}>
            <div className="timeline-dock">
              <button
                type="button"
                className="play-btn mono"
                onClick={togglePlayTime}
                aria-label={playingTime ? "Pause history" : "Play history"}
              >
                {playingTime ? "❚❚" : "▶"}
              </button>

              <div className="slider-wrap">
                <input
                  type="range"
                  min={0}
                  max={totalDays}
                  step={1}
                  value={clampedDay}
                  onChange={(e) => {
                    setPlayingTime(false);
                    setDay(Number(e.target.value));
                  }}
                  className="time-range"
                  aria-label="Move through market history"
                />
                <div className="milestones mono">
                  {milestones.map((m) => (
                    <button
                      key={m.day}
                      type="button"
                      className={`ms-btn ${Math.abs(clampedDay - m.day) <= 3 ? "active" : ""}`}
                      style={{ left: `${(m.day / totalDays) * 100}%` }}
                      onClick={() => {
                        setPlayingTime(false);
                        setDay(m.day);
                      }}
                    >
                      <span className="ms-date">{m.shortDate}</span>
                      <span className="ms-lbl">{m.label}</span>
                    </button>
                  ))}
                </div>
              </div>

              {isMarket ? (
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
            </div>
          </div>
        </div>
      </section>

      {/* ═════════════════════════════════════════════════════════════════════ */}
      {/* BELOW THE FOLD: LIVE SWARM TELEMETRY, CHECKOUT PHASES & TRIED PRICES */}
      {/* ═════════════════════════════════════════════════════════════════════ */}
      <section id="telemetry" className="telemetry-section" aria-label="Live swarm telemetry">
        <div className="telemetry-container">
          <div className="sec-head">
            <div>
              <div className="sec-kicker mono">LIVE SWARM TELEMETRY · REAL-TIME CHECKOUT MONITOR</div>
              <h2>How the swarm is deciding right now.</h2>
            </div>
            <div className="sec-head-right mono">
              <span>
                {isOptimizing ? "● Streaming live" : "● Run settled"} · Step #{iteration}
              </span>
              <button type="button" className="ghost-btn" onClick={() => void handleLaunchRealBoatBatch()}>
                {swarm.swarmOnline ? "Launch real Boat/HTTP batch →" : "Connect Boat engine"}
              </button>
            </div>
          </div>

          {boatLaunchNote ? <div className="boat-note mono">{boatLaunchNote}</div> : null}

          {/* 1. Real-Time Metric Strip */}
          <div className="metric-strip mono">
            <article className="m-cell">
              <span className="m-lbl">MARKET CUT</span>
              <strong className={`m-val ${stats.youPct >= 50 ? "is-high" : ""}`}>{stats.youPct}%</strong>
              <span className="m-sub">of buyer swarm chooses you</span>
            </article>
            <article className="m-cell">
              <span className="m-lbl">ACTIVE AGENTS</span>
              <strong className="m-val">
                {formatAgentCount(telemetry.activeAgents)} / {formatAgentCount(agentTarget)}
              </strong>
              <span className="m-sub">{formatAgentCount(telemetry.settledAgents)} settled decisions</span>
            </article>
            <article className="m-cell">
              <span className="m-lbl">DECISION RATE</span>
              <strong className="m-val">{telemetry.decisionRatePerMin}/m</strong>
              <span className="m-sub">live throughput</span>
            </article>
            <article className="m-cell">
              <span className="m-lbl">CREDITS BOUGHT</span>
              <strong className="m-val">{formatCompact(telemetry.totalCreditsBought)}</strong>
              <span className="m-sub">images via Creem · {telemetry.rebuyCount} re-buys</span>
            </article>
            <article className="m-cell">
              <span className="m-lbl">TOKENS PROCESSED</span>
              <strong className="m-val">{formatCompact(telemetry.totalTokensUsed)}</strong>
              <span className="m-sub">{swarm.verifiedOrders.length} D1 Creem verified orders</span>
            </article>
          </div>

          {/* 2. Real-Time Checkout Phase Funnel */}
          <div className="funnel-panel">
            <div className="panel-bar mono">
              <strong>AGENT CHECKOUT PHASES</strong>
              <span>
                {telemetry.creemCheckouts} agents in / past Creem checkout · {telemetry.rebuyCount} re-buying
              </span>
            </div>

            <div className="phase-grid">
              {CHECKOUT_PHASES.map((ph, idx) => {
                const count = telemetry.phaseCounts[ph.id];
                const barPct = Math.round((count / maxPhaseCount) * 100);
                const isCheckout = ph.id === "buying" || ph.id === "confirmed" || ph.id === "rebuying";
                return (
                  <div key={ph.id} className={`phase-cell ${isCheckout ? "is-checkout" : ""}`}>
                    <div className="phase-top mono">
                      <span>0{idx + 1}</span>
                      <strong>{count}</strong>
                    </div>
                    <div className="phase-name">{ph.label}</div>
                    <div className="phase-sub">{ph.sub}</div>
                    <div className="phase-bar-bg">
                      <div
                        className={`phase-bar-fill ${isCheckout ? "is-blue" : ""}`}
                        style={{ width: `${barPct}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* 3. Two-Column Live Ledger: Tried Prices (with noise) + Live Checkout Activity */}
          <div className="ledger-grid">
            {/* Tried Prices with Exploration Noise */}
            <div className="ledger-panel">
              <div className="panel-bar mono">
                <strong>PRICES TRIED (WITH EXPLORATION NOISE)</strong>
                <span>Updates every ~2.4s</span>
              </div>
              <div className="tried-table-wrap">
                <table className="tried-table mono">
                  <thead>
                    <tr>
                      <th>Step</th>
                      <th>Price / img</th>
                      <th>Noise</th>
                      <th>Pack</th>
                      <th>Cut</th>
                      <th>Profit/ag</th>
                    </tr>
                  </thead>
                  <tbody>
                    {triedHistory.map((row, idx) => (
                      <tr key={row.step} className={idx === 0 ? "is-latest" : ""}>
                        <td>#{row.step}</td>
                        <td>
                          <strong>€{row.pricePerImg.toFixed(3)}</strong>
                        </td>
                        <td className="muted-cell">
                          {row.noiseDelta === 0
                            ? "—"
                            : `${row.noiseDelta > 0 ? "+" : ""}€${row.noiseDelta.toFixed(3)}`}
                        </td>
                        <td>{row.packImages}</td>
                        <td className={row.youPct >= 50 ? "is-high" : ""}>
                          <strong>{row.youPct}%</strong>
                        </td>
                        <td>€{row.profitPerAgentEur.toFixed(2)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Live Agent Checkout Feed */}
            <div className="ledger-panel">
              <div className="panel-bar mono">
                <strong>LIVE AGENT ACTIVITY</strong>
                <span>
                  {swarm.selectedRuns.length > 0
                    ? `${swarm.selectedRuns.length} real Boat/HTTP runs + live stream`
                    : "Real-time checkout phases"}
                </span>
              </div>
              <div className="ticket-list">
                {telemetry.recentTickets.map((t) => (
                  <div key={`${t.id}_${t.phase}`} className="ticket-row">
                    <div className="ticket-top mono">
                      <span className={`phase-pill phase-${t.phase}`}>{t.phase.toUpperCase()}</span>
                      <span>
                        {t.id} · {t.model}
                      </span>
                      <span className="muted-cell">
                        {t.creditsBought > 0
                          ? `+${t.creditsBought} img`
                          : `${formatCompact(t.tokensUsed)} tok`}
                      </span>
                    </div>
                    <div className="ticket-reason">“{t.reason}”</div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
