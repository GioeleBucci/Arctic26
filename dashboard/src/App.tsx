import type { PricingModel } from "@arctic/contracts";
import { useCallback, useEffect, useMemo, useState } from "react";
import { DynamicDitherMap } from "./components/DynamicDitherMap.tsx";
import { SimulationView } from "./components/SimulationView.tsx";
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
import {
  buildCreemPriceCurve,
  buildSmoothBezierPath,
  type CreemCurvePoint,
  DEFAULT_CREEM_CURVE_POINTS,
  fetchLiveMockExperiments,
  sampleSmoothBezier,
} from "./data/swarmClient.ts";

type Route = "map" | "simulation";
type DataMode = "market" | "mock";
type DockMode = "price" | "history";

function readRoute(): Route {
  return window.location.pathname.startsWith("/simulation") ? "simulation" : "map";
}

const FALLBACK_CURVE_POINT: CreemCurvePoint = {
  id: "var_credits390",
  shortLabel: "€0.026 · Credits",
  label: "Credit Pack · €3.90 (150 img)",
  pricingModel: "credits",
  priceCents: 390,
  currency: "EUR",
  pricePerImg: 0.026,
  packImages: 235,
  creemProductId: "prod_1yvWOoXyZHTyzsAomTuRoj",
};

function defaultCurveIndex(points: CreemCurvePoint[]): number {
  const winningIdx = points.findIndex((p) => p.id === "var_credits390");
  if (winningIdx >= 0) return winningIdx;
  return Math.min(1, Math.max(0, points.length - 1));
}

export function App() {
  const [route, setRoute] = useState<Route>(readRoute);
  const [dataMode, setDataMode] = useState<DataMode>("market");
  const [dockMode, setDockMode] = useState<DockMode>("price");

  // Live market/ snapshot state (starts immediately from local seed, hydrates from Worker)
  const [liveCompetitors, setLiveCompetitors] = useState<CompetitorSpec[]>(DEFAULT_LIVE_COMPETITORS);
  const [liveConnected, setLiveConnected] = useState<boolean>(false);
  const [demoPriceCents, setDemoPriceCents] = useState<number>(450);
  const [triggerBusy, setTriggerBusy] = useState<boolean>(false);

  // Live Creem test-price curve (starts from real LumenFrame test prices, hydrates from D1)
  const [curvePoints, setCurvePoints] = useState<CreemCurvePoint[]>(DEFAULT_CREEM_CURVE_POINTS);
  const [creemDbLive, setCreemDbLive] = useState<boolean>(false);
  const [curvePos, setCurvePos] = useState<number>(() => defaultCurveIndex(DEFAULT_CREEM_CURVE_POINTS));
  const [billingMode, setBillingMode] = useState<PricingModel>("credits");

  const [day, setDay] = useState<number>(LIVE_TOTAL_DAYS);
  const [playingTime, setPlayingTime] = useState<boolean>(false);

  useEffect(() => {
    const onPop = () => setRoute(readRoute());
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  const refreshMarket = useCallback(async () => {
    try {
      const snap = await fetchMarketSnapshot();
      const built = buildCompetitorsFromSnapshot(snap);
      if (built.length > 0) {
        setLiveCompetitors(built);
      }
      if (snap.demo_competitor) {
        setDemoPriceCents(snap.demo_competitor.price_cents);
      }
      setLiveConnected(true);
    } catch {
      setLiveConnected(false);
    }
  }, []);

  useEffect(() => {
    void refreshMarket();
  }, [refreshMarket]);

  useEffect(() => {
    let active = true;
    void fetchLiveMockExperiments()
      .then((res) => {
        if (!active) return;
        const built = buildCreemPriceCurve(res.experiments);
        setCurvePoints(built);
        setCreemDbLive(res.db_live);
        setCurvePos(defaultCurveIndex(built));
      })
      .catch(() => {
        // Keep zero-lag Creem test seed
      });
    return () => {
      active = false;
    };
  }, []);

  const isMarket = dataMode === "market";
  const totalDays = isMarket ? LIVE_TOTAL_DAYS : TOTAL_DAYS;
  const startUtc = isMarket ? LIVE_START_UTC : MOCK_START_UTC;
  const milestones = isMarket ? LIVE_MILESTONES : MILESTONES;
  const scale = isMarket ? LIVE_SCALE : MOCK_SCALE;
  const competitors = isMarket ? liveCompetitors : MOCK_COMPETITORS;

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

  function navigate(next: Route) {
    const path = next === "simulation" ? "/simulation" : "/";
    if (window.location.pathname !== path) {
      window.history.pushState({}, "", path);
    }
    setRoute(next);
  }

  function switchDataMode(next: DataMode) {
    if (next === dataMode) return;
    setDataMode(next);
    setPlayingTime(false);
    if (next === "market") {
      setDay(LIVE_TOTAL_DAYS);
      setCurvePos(defaultCurveIndex(curvePoints));
    } else {
      setDay(TOTAL_DAYS);
      setCurvePos(Math.min(curvePoints.length - 1, Math.max(0, curvePoints.length - 2)));
    }
  }

  function switchDockMode(next: DockMode) {
    setDockMode(next);
    if (next !== "history") {
      setPlayingTime(false);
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
      window.setTimeout(() => {
        void refreshMarket();
      }, 2500);
    } finally {
      setTriggerBusy(false);
    }
  }

  const maxCurveIdx = Math.max(1, curvePoints.length - 1);
  const clampedCurvePos = Math.max(0, Math.min(maxCurveIdx, curvePos));
  const nearestIdx = Math.round(clampedCurvePos);
  const nearestPoint = curvePoints[nearestIdx] ?? FALLBACK_CURVE_POINT;

  const offer: OfferPosition = useMemo(() => {
    const splinePts = curvePoints.map((pt) => ({ x: pt.pricePerImg, y: pt.packImages }));
    const sampled = sampleSmoothBezier(splinePts, clampedCurvePos);
    return {
      pricePerImg: Math.round(sampled.x * 1000) / 1000,
      packImages: Math.round(sampled.y / 5) * 5,
      billingMode,
    };
  }, [clampedCurvePos, curvePoints, billingMode]);

  const clampedDay = Math.min(day, totalDays);
  const stats = useMemo(
    () => computeMarketCut(offer, clampedDay, competitors, scale),
    [offer, clampedDay, competitors, scale],
  );

  // Demand curve (% of agents buying LumenFrame) across every Creem test point in the active billing mode
  const curveCuts = useMemo(
    () =>
      curvePoints.map((pt) => {
        const res = computeMarketCut(
          {
            pricePerImg: pt.pricePerImg,
            packImages: pt.packImages,
            billingMode,
          },
          clampedDay,
          competitors,
          scale,
        );
        return res.youPct;
      }),
    [curvePoints, billingMode, clampedDay, competitors, scale],
  );

  const activeCompetitors = useMemo(
    () =>
      competitors.map((c) => getCompetitorAtDay(c, clampedDay, billingMode)).filter((c) => c.presence > 0.1),
    [competitors, clampedDay, billingMode],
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
    () => getQuoteForOffer(offer, stats.youPct, topRivalName),
    [offer, stats.youPct, topRivalName],
  );

  const activeBillingSpec = useMemo(
    () => BILLING_MODES.find((m) => m.id === billingMode) ?? BILLING_MODES[0],
    [billingMode],
  );

  function handleSelectCurveIndex(idx: number) {
    setCurvePos(idx);
  }

  function togglePlayTime() {
    if (clampedDay >= totalDays) setDay(0);
    setPlayingTime((p) => !p);
  }

  const dateLabel = formatDateFromStart(startUtc, clampedDay);

  // Smooth cubic Bezier SVG path for the inline Creem Conversion Curve sparkline
  const sparkCoords = curvePoints.map((pt, idx) => {
    const x = 16 + (idx / maxCurveIdx) * 968;
    const pct = curveCuts[idx] ?? 0;
    const y = 44 - (pct / 100) * 36;
    return { pt, idx, x, y, pct };
  });
  const sparkPathD = buildSmoothBezierPath(sparkCoords.map((p) => ({ x: p.x, y: p.y })));
  const sparkAreaD = sparkPathD ? `${sparkPathD} L 984 48 L 16 48 Z` : "";
  const activeSparkPt = sampleSmoothBezier(
    sparkCoords.map((p) => ({ x: p.x, y: p.y })),
    clampedCurvePos,
  );
  const isSnapped = Math.abs(clampedCurvePos - nearestIdx) < 0.08;

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="brand-left">
          <button type="button" className="brand" onClick={() => navigate("map")}>
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
              <circle cx="8" cy="8" r="6.5" stroke="#0A1322" strokeWidth="1.4" />
              <circle cx="8" cy="8" r="2.2" fill="#1D4ED8" />
            </svg>
            <span className="wordmark">CALIBRE</span>
          </button>

          <nav className="route-nav mono" aria-label="Workspace views">
            <button
              type="button"
              className={route === "map" ? "nav-tab active" : "nav-tab"}
              onClick={() => navigate("map")}
            >
              Price Map
            </button>
            <button
              type="button"
              className={route === "simulation" ? "nav-tab active" : "nav-tab"}
              onClick={() => navigate("simulation")}
            >
              Swarm Runner
            </button>
          </nav>
        </div>

        <div className="top-actions mono">
          {route === "map" ? (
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
          ) : (
            <button type="button" className="ghost-btn" onClick={() => navigate("map")}>
              ← Price Map
            </button>
          )}
        </div>
      </header>

      {route === "simulation" ? (
        <SimulationView onBackToMap={() => navigate("map")} />
      ) : (
        <main className="main-split">
          <aside className="left-rail">
            <div className="rail-top">
              <h1>
                Price for <em>autonomous</em> buyers.
              </h1>
              <p className="rail-guide">
                Pick a billing model below, then slide your Creem test price on the right to see where buyer
                agents move.
              </p>

              <div className="mode-block">
                <div className="block-label mono">1 · PICK BILLING MODEL</div>
                <div className="mode-grid mono" role="tablist" aria-label="Billing mode">
                  {BILLING_MODES.map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      role="tab"
                      aria-selected={billingMode === m.id}
                      className={billingMode === m.id ? "mode-btn active" : "mode-btn"}
                      onClick={() => setBillingMode(m.id)}
                    >
                      {m.label}
                    </button>
                  ))}
                </div>
                {activeBillingSpec ? <div className="mode-hint">{activeBillingSpec.hint}</div> : null}
              </div>

              <div className="cut-block">
                <div className="cut-meta mono">
                  <span>2 · AGENTS BUYING YOU</span>
                  <span>{dateLabel}</span>
                </div>

                <div className="cut-row">
                  <span
                    className={`cut-num mono ${stats.youPct >= 52 ? "is-high" : stats.youPct <= 30 ? "is-low" : ""}`}
                  >
                    {stats.youPct}%
                  </span>
                  <span className="cut-ci mono">± 5.8%</span>
                </div>

                <div className="offer-line mono">
                  <strong>€{offer.pricePerImg.toFixed(3)}/img</strong>
                  <span>·</span>
                  <span>{offer.packImages} img</span>
                  <span>·</span>
                  <span>{formatOfferHeadline(offer)}</span>
                </div>
              </div>

              <div className="rivals-block">
                <div className="block-label mono">COMPETITORS ({activeBillingSpec?.label.toUpperCase()})</div>
                <div className="rival-list">
                  {activeCompetitors.map((comp) => {
                    const share = stats.rivalCounts[comp.id] ?? 0;
                    return (
                      <div key={comp.id} className="rival-row">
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

          <section className="map-column" aria-label="Live monochrome herding price map">
            <div className="map-stage-wrap">
              <DynamicDitherMap
                day={clampedDay}
                offer={offer}
                competitors={competitors}
                scale={scale}
                showHistoryTrails={dockMode === "history"}
                curvePoints={curvePoints}
                activePointId={isSnapped ? nearestPoint.id : null}
                onSelectCurveIndex={handleSelectCurveIndex}
                canReset={true}
                onResetAll={() => {
                  setDay(totalDays);
                  setBillingMode("credits");
                  setDockMode("price");
                  setCurvePos(defaultCurveIndex(curvePoints));
                }}
              />
            </div>

            {/* Single Unified Bottom Control Dock (Price Slider OR Market History) */}
            <div className="curve-dock">
              <div className="curve-dock-head">
                <div className="dock-mode-tabs mono" role="tablist" aria-label="Control mode">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={dockMode === "price"}
                    className={dockMode === "price" ? "dock-tab active" : "dock-tab"}
                    onClick={() => switchDockMode("price")}
                  >
                    <span className={creemDbLive ? "dot-live" : "dot-amber"} />
                    Creem Price Test
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={dockMode === "history"}
                    className={dockMode === "history" ? "dock-tab active" : "dock-tab"}
                    onClick={() => switchDockMode("history")}
                  >
                    Market History · {dateLabel}
                  </button>
                </div>

                {dockMode === "price" ? (
                  <div className="curve-dock-actions mono">
                    <span className="curve-active-label">
                      {isSnapped
                        ? nearestPoint.label
                        : `€${offer.pricePerImg.toFixed(3)}/img · ${offer.packImages} img`}
                    </span>
                    {isSnapped && nearestPoint.creemProductId ? (
                      <span className="curve-creem-tag">Creem linked</span>
                    ) : null}
                    <span className="curve-cut-pill">{stats.youPct}% buy</span>
                  </div>
                ) : isMarket ? (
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

              {dockMode === "price" ? (
                <div className="curve-spark-wrap">
                  <svg
                    className="curve-spark-svg"
                    viewBox="0 0 1000 50"
                    preserveAspectRatio="none"
                    aria-hidden="true"
                  >
                    <line
                      x1="16"
                      y1="26"
                      x2="984"
                      y2="26"
                      stroke="#0A1322"
                      strokeOpacity="0.09"
                      strokeDasharray="3 4"
                    />
                    {sparkAreaD ? <path d={sparkAreaD} fill="#1D4ED8" fillOpacity="0.08" /> : null}
                    {sparkPathD ? (
                      <path
                        d={sparkPathD}
                        fill="none"
                        stroke="#1D4ED8"
                        strokeWidth="2.2"
                        strokeLinecap="round"
                      />
                    ) : null}
                    <line
                      x1={activeSparkPt.x}
                      y1="4"
                      x2={activeSparkPt.x}
                      y2="46"
                      stroke="#1D4ED8"
                      strokeOpacity="0.4"
                      strokeWidth="1.1"
                      strokeDasharray="3 3"
                    />
                    {sparkCoords.map((pt) => (
                      <circle
                        key={pt.pt.id}
                        cx={pt.x}
                        cy={pt.y}
                        r="3.2"
                        fill={pt.pt.creemProductId ? "#1D4ED8" : "#FFFFFF"}
                        stroke="#1D4ED8"
                        strokeWidth="1.5"
                      />
                    ))}
                    <circle
                      cx={activeSparkPt.x}
                      cy={activeSparkPt.y}
                      r="5"
                      fill="#1D4ED8"
                      stroke="#FFFFFF"
                      strokeWidth="2"
                    />
                  </svg>

                  <input
                    type="range"
                    min={0}
                    max={maxCurveIdx}
                    step={0.02}
                    value={clampedCurvePos}
                    onChange={(e) => setCurvePos(Number(e.target.value))}
                    className="curve-range"
                    aria-label="Slide across Creem test prices to see how buyer agents move"
                  />

                  <div className="curve-ticks mono">
                    {curvePoints.map((pt, idx) => {
                      const isActive = isSnapped && idx === nearestIdx;
                      const cutPct = curveCuts[idx] ?? 0;
                      return (
                        <button
                          key={pt.id}
                          type="button"
                          className={`curve-tick ${isActive ? "active" : ""}`}
                          onClick={() => handleSelectCurveIndex(idx)}
                          title={pt.label}
                        >
                          <span className="curve-tick-price">€{pt.pricePerImg.toFixed(3)}</span>
                          <span className="curve-tick-meta">{cutPct}% buy</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              ) : (
                <div className="dock-history-body">
                  <button
                    type="button"
                    className="play-btn mono"
                    onClick={togglePlayTime}
                    aria-label={playingTime ? "Pause timeline" : "Play timeline"}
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
                      aria-label="Scrub historical competitor prices"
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
                </div>
              )}
            </div>
          </section>
        </main>
      )}
    </div>
  );
}
