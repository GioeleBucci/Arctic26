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

type Route = "map" | "simulation";
type DataMode = "market" | "mock";

function readRoute(): Route {
  return window.location.pathname.startsWith("/simulation") ? "simulation" : "map";
}

const DEFAULT_LIVE_OFFER: OfferPosition = {
  pricePerImg: 0.026, // LumenFrame real var_credits390: 150 images for €3.90
  packImages: 150,
  billingMode: "credits",
};

const DEFAULT_MOCK_OFFER: OfferPosition = {
  pricePerImg: 0.05,
  packImages: 100,
  billingMode: "credits",
};

export function App() {
  const [route, setRoute] = useState<Route>(readRoute);
  const [dataMode, setDataMode] = useState<DataMode>("market");

  // Live market/ snapshot state (starts immediately from local seed, hydrates from Worker)
  const [liveCompetitors, setLiveCompetitors] = useState<CompetitorSpec[]>(DEFAULT_LIVE_COMPETITORS);
  const [liveConnected, setLiveConnected] = useState<boolean>(false);
  const [demoPriceCents, setDemoPriceCents] = useState<number>(450);
  const [triggerBusy, setTriggerBusy] = useState<boolean>(false);

  const [timeOpen, setTimeOpen] = useState<boolean>(false);
  const [day, setDay] = useState<number>(LIVE_TOTAL_DAYS);
  const [playingTime, setPlayingTime] = useState<boolean>(false);

  const [offer, setOffer] = useState<OfferPosition>(DEFAULT_LIVE_OFFER);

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
      setOffer(DEFAULT_LIVE_OFFER);
    } else {
      setDay(TOTAL_DAYS);
      setOffer(DEFAULT_MOCK_OFFER);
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
      // Poll once more after 2.5s to pick up Keenable monitor webhook if it lands live
      window.setTimeout(() => {
        void refreshMarket();
      }, 2500);
    } finally {
      setTriggerBusy(false);
    }
  }

  const clampedDay = Math.min(day, totalDays);
  const stats = useMemo(
    () => computeMarketCut(offer, clampedDay, competitors, scale),
    [offer, clampedDay, competitors, scale],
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
    () => getQuoteForOffer(offer, stats.youPct, topRivalName),
    [offer, stats.youPct, topRivalName],
  );

  function handleSelectBillingMode(mode: PricingModel) {
    const preset = BILLING_MODES.find((b) => b.id === mode);
    setOffer({
      pricePerImg: offer.pricePerImg,
      packImages: preset?.defaultPackImages ?? offer.packImages,
      billingMode: mode,
    });
  }

  function togglePlayTime() {
    if (clampedDay >= totalDays) setDay(0);
    setPlayingTime((p) => !p);
  }

  const dateLabel = formatDateFromStart(startUtc, clampedDay);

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
              /simulation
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

              <div className="cut-block">
                <div className="cut-meta mono">
                  <span>YOUR MARKET CUT</span>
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
                  <span>{offer.packImages} images</span>
                  <span>·</span>
                  <span>{formatOfferHeadline(offer)}</span>
                </div>
              </div>

              <div className="rivals-block">
                <div className="block-label mono">HERD DISTRIBUTION</div>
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
                showHistoryTrails={timeOpen}
                canReset={true}
                onMoveOffer={(pos) =>
                  setOffer({
                    pricePerImg: pos.pricePerImg,
                    packImages: pos.packImages,
                    billingMode: offer.billingMode,
                  })
                }
                onResetAll={() => {
                  setDay(totalDays);
                  setOffer(isMarket ? DEFAULT_LIVE_OFFER : DEFAULT_MOCK_OFFER);
                }}
              />

              {/* Pull-up Arrow Handle anchored at bottom center */}
              <button
                type="button"
                className={`time-pull-tab mono ${timeOpen ? "open" : ""}`}
                onClick={() => {
                  setPlayingTime(false);
                  setTimeOpen((prev) => !prev);
                }}
                aria-expanded={timeOpen}
                aria-label={timeOpen ? "Hide historical timeline" : "Pull up historical timeline"}
              >
                <span className="pull-arrow">{timeOpen ? "▼" : "▲"}</span>
                <span>{timeOpen ? "Hide timeline" : `Timeline · ${dateLabel}`}</span>
              </button>
            </div>

            {/* Slide-up Historical Time Slider Drawer */}
            <div className={`timeline-tray ${timeOpen ? "open" : ""}`}>
              <div className="timeline-dock">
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
          </section>
        </main>
      )}
    </div>
  );
}
