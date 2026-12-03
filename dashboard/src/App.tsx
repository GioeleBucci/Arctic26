import type { PricingModel } from "@arctic/contracts";
import { useEffect, useMemo, useState } from "react";
import { DynamicDitherMap } from "./components/DynamicDitherMap.tsx";
import { InsightsDrawer } from "./components/InsightsDrawer.tsx";
import { SimulationView } from "./components/SimulationView.tsx";
import {
  BILLING_MODES,
  COMPETITORS,
  computeMarketCut,
  formatDayDate,
  formatOfferHeadline,
  getCompetitorAtDay,
  getDefaultOfferForDay,
  getQuoteForOffer,
  MILESTONES,
  type OfferPosition,
  TOTAL_DAYS,
} from "./data/marketField.ts";

type Health = { ok: boolean; db: boolean } | { error: string };
type Route = "map" | "simulation";

function readRoute(): Route {
  return window.location.pathname.startsWith("/simulation") ? "simulation" : "map";
}

export function App() {
  const [route, setRoute] = useState<Route>(readRoute);
  const [health, setHealth] = useState<Health | null>(null);

  // Live herding animation is active immediately on load
  const [simActive, setSimActive] = useState<boolean>(true);
  // Time slider pulls up from the bottom arrow tab
  const [timeOpen, setTimeOpen] = useState<boolean>(false);
  const [day, setDay] = useState<number>(TOTAL_DAYS);
  const [playingTime, setPlayingTime] = useState<boolean>(false);

  const [manualOffer, setManualOffer] = useState<OfferPosition | null>({
    pricePerImg: 0.05,
    packImages: 100,
    billingMode: "credits",
  });
  const [insightsOpen, setInsightsOpen] = useState<boolean>(false);

  useEffect(() => {
    const onPop = () => setRoute(readRoute());
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  useEffect(() => {
    fetch("/api/health")
      .then((res) => res.json() as Promise<Health>)
      .then(setHealth)
      .catch((err: unknown) => setHealth({ error: String(err) }));
  }, []);

  useEffect(() => {
    if (!playingTime) return;
    const timer = window.setInterval(() => {
      setDay((prev) => {
        if (prev >= TOTAL_DAYS) {
          setPlayingTime(false);
          return TOTAL_DAYS;
        }
        return prev + 1;
      });
    }, 105);
    return () => window.clearInterval(timer);
  }, [playingTime]);

  function navigate(next: Route) {
    const path = next === "simulation" ? "/simulation" : "/";
    if (window.location.pathname !== path) {
      window.history.pushState({}, "", path);
    }
    setRoute(next);
  }

  const offer = manualOffer ?? getDefaultOfferForDay(day);
  const stats = useMemo(() => computeMarketCut(offer, day), [offer, day]);
  const excerpt = useMemo(() => getQuoteForOffer(offer, stats.youPct), [offer, stats.youPct]);

  const activeCompetitors = useMemo(
    () => COMPETITORS.map((c) => getCompetitorAtDay(c, day)).filter((c) => c.presence > 0.1),
    [day],
  );

  function handleSelectBillingMode(mode: PricingModel) {
    const preset = BILLING_MODES.find((b) => b.id === mode);
    setManualOffer({
      pricePerImg: offer.pricePerImg,
      packImages: preset?.defaultPackImages ?? offer.packImages,
      billingMode: mode,
    });
  }

  function toggleTimeDrawer() {
    setPlayingTime(false);
    setTimeOpen((prev) => !prev);
  }

  function togglePlayTime() {
    if (day >= TOTAL_DAYS) setDay(0);
    setPlayingTime((p) => !p);
  }

  const apiLabel =
    health === null
      ? "checking"
      : "error" in health
        ? "local preview"
        : health.db
          ? "D1 connected"
          : "worker up";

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
          <span className="fixture-dot">
            <span className="dot-amber" />
            Fixture
          </span>
          <button type="button" className="ghost-btn" onClick={() => setInsightsOpen(true)}>
            Insights
          </button>
          {route === "map" ? (
            <button
              type="button"
              className={`primary-btn ${simActive ? "is-live" : ""}`}
              onClick={() => setSimActive((s) => !s)}
            >
              {simActive ? "● Live herd (pause)" : "Resume herd"}
            </button>
          ) : (
            <button type="button" className="primary-btn" onClick={() => navigate("map")}>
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
                  <span>{formatDayDate(day)}</span>
                </div>

                <div className="cut-row">
                  <span
                    className={`cut-num mono ${stats.youPct >= 58 ? "is-high" : stats.youPct <= 35 ? "is-low" : ""}`}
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
                        <div>
                          <div className="r-name">{comp.name}</div>
                          <div className="r-meta mono">{comp.liveTag}</div>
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
                day={day}
                offer={offer}
                simActive={simActive}
                showHistoryTrails={timeOpen}
                canReset={manualOffer !== null && timeOpen}
                onMoveOffer={(pos) =>
                  setManualOffer({
                    pricePerImg: pos.pricePerImg,
                    packImages: pos.packImages,
                    billingMode: offer.billingMode,
                  })
                }
                onResetAll={() => {
                  setDay(TOTAL_DAYS);
                  setManualOffer({ pricePerImg: 0.05, packImages: 100, billingMode: "credits" });
                }}
              />

              {/* Pull-up Arrow Handle anchored at bottom center of the map */}
              <button
                type="button"
                className={`time-pull-tab mono ${timeOpen ? "open" : ""}`}
                onClick={toggleTimeDrawer}
                aria-expanded={timeOpen}
                aria-label={timeOpen ? "Hide historical timeline" : "Pull up historical timeline"}
              >
                <span className="pull-arrow">{timeOpen ? "▼" : "▲"}</span>
                <span>{timeOpen ? "Hide timeline" : `Timeline · ${formatDayDate(day)}`}</span>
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
                    max={TOTAL_DAYS}
                    step={1}
                    value={day}
                    onChange={(e) => {
                      setPlayingTime(false);
                      setDay(Number(e.target.value));
                    }}
                    className="time-range"
                    aria-label="Scrub historical competitor prices"
                  />
                  <div className="milestones mono">
                    {MILESTONES.map((m) => (
                      <button
                        key={m.day}
                        type="button"
                        className={`ms-btn ${Math.abs(day - m.day) <= 3 ? "active" : ""}`}
                        style={{ left: `${(m.day / TOTAL_DAYS) * 100}%` }}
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
            </div>
          </section>
        </main>
      )}

      <InsightsDrawer open={insightsOpen} apiLabel={apiLabel} onClose={() => setInsightsOpen(false)} />
    </div>
  );
}
