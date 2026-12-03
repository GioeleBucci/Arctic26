import type { PricingModel } from "@arctic/contracts";
import { useEffect, useMemo, useState } from "react";
import { DynamicDitherMap } from "./components/DynamicDitherMap.tsx";
import { InsightsDrawer } from "./components/InsightsDrawer.tsx";
import {
  BILLING_MODES,
  COMPETITORS,
  competitorPresence,
  computeMarketCut,
  formatDayDate,
  formatOfferHeadline,
  getDefaultOfferForDay,
  getQuoteForOffer,
  MILESTONES,
  type OfferPosition,
  TOTAL_DAYS,
} from "./data/marketField.ts";

type Health = { ok: boolean; db: boolean } | { error: string };

export function App() {
  const [health, setHealth] = useState<Health | null>(null);

  const [simActive, setSimActive] = useState<boolean>(false);
  const [timeMode, setTimeMode] = useState<boolean>(false);
  const [day, setDay] = useState<number>(TOTAL_DAYS);
  const [playingTime, setPlayingTime] = useState<boolean>(false);

  const [manualOffer, setManualOffer] = useState<OfferPosition | null>({
    pricePerImg: 0.05,
    packImages: 100,
    billingMode: "credits",
  });
  const [insightsOpen, setInsightsOpen] = useState<boolean>(false);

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

  const offer = manualOffer ?? getDefaultOfferForDay(day);
  const stats = useMemo(() => computeMarketCut(offer, day), [offer, day]);
  const excerpt = useMemo(() => getQuoteForOffer(offer, stats.youPct), [offer, stats.youPct]);

  const activeCompetitors = useMemo(() => COMPETITORS.filter((c) => competitorPresence(c, day) > 0.1), [day]);

  function handleToggleSim() {
    setSimActive((prev) => !prev);
  }

  function handleSelectBillingMode(mode: PricingModel) {
    const preset = BILLING_MODES.find((b) => b.id === mode);
    setManualOffer({
      pricePerImg: offer.pricePerImg,
      packImages: preset?.defaultPackImages ?? offer.packImages,
      billingMode: mode,
    });
  }

  function handleToggleTimeMode() {
    const next = !timeMode;
    setTimeMode(next);
    setPlayingTime(false);
    if (next) {
      setSimActive(true);
      setManualOffer(null);
      setDay(43);
    } else {
      setDay(TOTAL_DAYS);
    }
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
        <div className="brand">
          <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
            <circle cx="8" cy="8" r="6.5" stroke="#0A1322" strokeWidth="1.4" />
            <circle cx="8" cy="8" r="2.2" fill="#1D4ED8" />
          </svg>
          <span className="wordmark">CALIBRE</span>
        </div>

        <div className="top-actions mono">
          <span className="fixture-dot">
            <span className="dot-amber" />
            Fixture
          </span>
          <button
            type="button"
            className={`ghost-btn ${timeMode ? "is-active" : ""} ${simActive && !timeMode ? "is-ready" : ""}`}
            onClick={handleToggleTimeMode}
          >
            {timeMode ? "Exit time mode" : "Time mode"}
          </button>
          <button type="button" className="ghost-btn" onClick={() => setInsightsOpen(true)}>
            Insights
          </button>
          <button
            type="button"
            className={`primary-btn ${simActive ? "is-live" : ""}`}
            onClick={handleToggleSim}
          >
            {simActive ? "● Live swarm (pause)" : "Run simulation"}
          </button>
        </div>
      </header>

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
                <span>{timeMode ? formatDayDate(day) : "IMAGE GENERATION"}</span>
              </div>

              <div className="cut-row">
                {!simActive ? (
                  <span className="cut-idle mono">—</span>
                ) : (
                  <>
                    <span
                      className={`cut-num mono ${stats.youPct >= 58 ? "is-high" : stats.youPct <= 35 ? "is-low" : ""}`}
                    >
                      {stats.youPct}%
                    </span>
                    <span className="cut-ci mono">± 5.8%</span>
                  </>
                )}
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
              <div className="block-label mono">
                {!simActive ? "COMPETITORS ON MAP" : "HERD DISTRIBUTION"}
              </div>
              <div className="rival-list">
                {activeCompetitors.map((comp) => {
                  const share = stats.rivalCounts[comp.id] ?? 0;
                  return (
                    <div key={comp.id} className="rival-row">
                      <div>
                        <div className="r-name">{comp.name}</div>
                        <div className="r-meta mono">{comp.tag}</div>
                      </div>
                      <span className="r-val mono">
                        {!simActive ? `${comp.packImages} img` : `${share}%`}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>

          {!simActive ? (
            <div className="launch-box">
              <button type="button" className="launch-btn mono" onClick={() => setSimActive(true)}>
                Run live swarm simulation →
              </button>
            </div>
          ) : (
            <div className="quote-block">
              <blockquote>“{excerpt.quote}”</blockquote>
              <div className="quote-by mono">{excerpt.byline}</div>
            </div>
          )}
        </aside>

        <section className="map-column" aria-label="Live monochrome herding price map">
          <DynamicDitherMap
            day={day}
            offer={offer}
            simActive={simActive}
            canReset={manualOffer !== null && timeMode}
            onMoveOffer={(pos) =>
              setManualOffer({
                pricePerImg: pos.pricePerImg,
                packImages: pos.packImages,
                billingMode: offer.billingMode,
              })
            }
            onResetAll={() => {
              if (timeMode) setManualOffer(null);
              else setManualOffer({ pricePerImg: 0.05, packImages: 100, billingMode: "credits" });
            }}
          />

          {timeMode ? (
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
                  aria-label="Move through time"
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
          ) : simActive ? (
            <div className="after-dock mono">
              <span>
                LIVE HERD: <strong>{stats.youPct}% YOU</strong> · {100 - stats.youPct - stats.exitCount}%
                COMPETITORS · {stats.exitCount}% EXIT
              </span>
              <button type="button" className="time-enter-btn mono" onClick={handleToggleTimeMode}>
                Time mode (Sep → Nov) →
              </button>
            </div>
          ) : null}
        </section>
      </main>

      <InsightsDrawer open={insightsOpen} apiLabel={apiLabel} onClose={() => setInsightsOpen(false)} />
    </div>
  );
}
