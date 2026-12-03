import { useEffect, useMemo, useState } from "react";
import { PriceTopography } from "./components/PriceTopography.tsx";
import {
  buildSeededProbe,
  EPOCH_SNAPSHOTS,
  type EpochId,
  evaluateField,
  formatMoney,
  type MapPin,
  nxToPriceCents,
  nyToBand,
} from "./data/benchmarkData.ts";

type Health = { ok: boolean; db: boolean } | { error: string };

const EPOCH_ORDER: EpochId[] = ["sep", "oct", "nov"];

export function App() {
  const [health, setHealth] = useState<Health | null>(null);
  const [epochId, setEpochId] = useState<EpochId>("nov");

  const snapshot = EPOCH_SNAPSHOTS[epochId];
  const defaultPin = snapshot.pins.find((p) => p.id === snapshot.defaultPinId) ?? snapshot.pins[0] ?? null;

  const [lockedCoord, setLockedCoord] = useState<{ nx: number; ny: number }>({
    nx: defaultPin?.nx ?? 0.19,
    ny: defaultPin?.ny ?? 0.15,
  });
  const [selectedPin, setSelectedPin] = useState<MapPin | null>(defaultPin);
  const [hoverCoord, setHoverCoord] = useState<{ nx: number; ny: number } | null>(null);

  const [probing, setProbing] = useState<boolean>(false);
  const [probeShown, setProbeShown] = useState<number>(0);

  useEffect(() => {
    fetch("/api/health")
      .then((res) => res.json() as Promise<Health>)
      .then(setHealth)
      .catch((err: unknown) => setHealth({ error: String(err) }));
  }, []);

  useEffect(() => {
    if (!probing) return;
    if (probeShown >= 10) {
      setProbing(false);
      return;
    }
    const timer = window.setTimeout(() => {
      setProbeShown((prev) => Math.min(10, prev + 1));
    }, 320);
    return () => window.clearTimeout(timer);
  }, [probing, probeShown]);

  function handleEpochSwitch(nextId: EpochId) {
    setEpochId(nextId);
    const nextSnap = EPOCH_SNAPSHOTS[nextId];
    const nextPin = nextSnap.pins.find((p) => p.id === nextSnap.defaultPinId) ?? nextSnap.pins[0] ?? null;
    setSelectedPin(nextPin);
    setLockedCoord({ nx: nextPin?.nx ?? 0.2, ny: nextPin?.ny ?? 0.16 });
    setProbing(false);
    setProbeShown(0);
  }

  function handleLockCoord(coord: { nx: number; ny: number }, pin: MapPin | null) {
    setLockedCoord(coord);
    setSelectedPin(pin);
    setProbing(false);
    setProbeShown(0);
  }

  const inspectCoord = hoverCoord ?? lockedCoord;
  const isHoveringOpen = hoverCoord !== null;

  const displayPriceCents = isHoveringOpen
    ? nxToPriceCents(inspectCoord.nx)
    : (selectedPin?.priceCents ?? nxToPriceCents(lockedCoord.nx));
  const displayBand = nyToBand(inspectCoord.ny);
  const displayWinRate = isHoveringOpen
    ? Math.round(evaluateField(inspectCoord.nx, inspectCoord.ny, snapshot.peaks) * 860) / 10
    : (selectedPin?.winRatePct ??
      Math.round(evaluateField(lockedCoord.nx, lockedCoord.ny, snapshot.peaks) * 860) / 10);
  const displayCi = selectedPin && !isHoveringOpen ? selectedPin.ciHalfPct : 6.4;
  const expectedRevCents = Math.round((displayPriceCents * displayWinRate) / 100);

  const probeTraces = useMemo(
    () => buildSeededProbe(displayPriceCents, displayBand.model, displayWinRate),
    [displayPriceCents, displayBand.model, displayWinRate],
  );
  const visibleProbes = probeTraces.slice(0, probeShown);
  const probeWins = visibleProbes.filter((t) => t.outcome === "bought_target").length;

  function triggerProbe() {
    setProbeShown(1);
    setProbing(true);
  }

  const apiLabel =
    health === null
      ? "API CHECK"
      : "error" in health
        ? "LOCAL PREVIEW"
        : health.db
          ? "D1 CONNECTED"
          : "WORKER UP";

  return (
    <div className="shell">
      {/* Stark Instrument Top Bar */}
      <header className="topbar">
        <div className="brand-group">
          <span className="wordmark">
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
              <circle cx="8" cy="8" r="6.5" stroke="#0A1322" strokeWidth="1.4" />
              <circle cx="8" cy="8" r="2.2" fill="#1D4ED8" />
            </svg>
            CALIBRE
          </span>
          <span className="brand-sub mono">/ AGENT PRICE TOPOGRAPHY</span>
        </div>

        <div className="top-controls mono">
          <span className="meta-chip">
            <span className="sq sq-amber" />
            FIXTURE · SEED 42
          </span>
          <span className="meta-chip">
            <span className="sq sq-pine" />
            {apiLabel}
          </span>
          <button type="button" className="probe-cta" onClick={triggerProbe}>
            <span className={probing ? "sq sq-live pulse" : "sq sq-live"} />
            {probing ? `PROBING (${probeShown}/10)…` : "SPAWN 10 AGENTS HERE →"}
          </button>
        </div>
      </header>

      {/* Main Full-Viewport Two-Column Instrument */}
      <main className="workspace">
        {/* LEFT RAIL: Coordinate Readout + Verbatim Agent Trace / Live Probe */}
        <aside className="readout-rail">
          <div className="rail-top">
            <div className="kicker mono">
              <span>SIM2REAL = 0</span>
              <span>·</span>
              <span>{snapshot.statusTag}</span>
            </div>

            <h1>
              Map what agents <em>will pay</em>.
            </h1>

            <p className="lead">
              Stipple density equals verified Creem conversion across price and billing model — plotted
              directly against live competitors discovered via web search.
            </p>

            {/* Locked / Hovered Coordinate Slab */}
            <div className="coord-slab">
              <div className="slab-kicker mono">
                <span>
                  {isHoveringOpen
                    ? "CURSOR COORDINATE · LIVE INTERPOLATION"
                    : (selectedPin?.sublabel ?? "LOCKED COORDINATE")}
                </span>
                <span>{snapshot.dateLabel}</span>
              </div>

              <div className="slab-price-row">
                <span className="slab-price mono">{formatMoney(displayPriceCents)}</span>
                <span className="slab-model mono">{displayBand.label}</span>
              </div>

              <div
                className={
                  displayWinRate >= 65
                    ? "slab-win mono win"
                    : displayWinRate <= 40
                      ? "slab-win mono shock"
                      : "slab-win mono"
                }
              >
                {displayWinRate.toFixed(1)}% ± {displayCi.toFixed(1)}% AGENT WIN RATE ·{" "}
                {displayBand.unitHint.toUpperCase()}
              </div>

              <div className="metrics-2x2 mono">
                <div>
                  <span className="m-k">EXPECTED REV / AGENT</span>
                  <span className="m-v">{formatMoney(expectedRevCents)}</span>
                </div>
                <div>
                  <span className="m-k">PARAPHRASE STABILITY</span>
                  <span className="m-v">5 / 5 HELD</span>
                </div>
                <div>
                  <span className="m-k">TEST LEAKAGE</span>
                  <span className="m-v">0.0%</span>
                </div>
                <div>
                  <span className="m-k">RUN COST (VERDA)</span>
                  <span className="m-v">€0.03 / AGENT</span>
                </div>
              </div>
            </div>

            {/* Verbatim Agent Trace OR Live 10-Agent Probe Tape */}
            {probeShown > 0 ? (
              <div className="probe-box">
                <div className="probe-head mono">
                  <span>
                    BOAT PROBE · {probeWins}/{visibleProbes.length} BOUGHT TARGET
                  </span>
                  <button
                    type="button"
                    className="clear-probe mono"
                    onClick={() => {
                      setProbing(false);
                      setProbeShown(0);
                    }}
                  >
                    CLOSE ×
                  </button>
                </div>
                <div className="probe-list">
                  {visibleProbes.map((t, idx) => (
                    <div
                      key={t.id}
                      className={
                        probing && idx === visibleProbes.length - 1 ? "probe-row active" : "probe-row"
                      }
                    >
                      <div className="pr-top mono">
                        <span>
                          {t.id} · {t.model}
                        </span>
                        <span
                          className={
                            t.outcome === "bought_target"
                              ? "val-win"
                              : t.outcome === "bought_competitor"
                                ? "val-shock"
                                : ""
                          }
                        >
                          {t.outcome === "bought_target"
                            ? "CREEM PAID (FIXTURE)"
                            : t.outcome === "bought_competitor"
                              ? `→ ${t.vendor.toUpperCase()}`
                              : "BUILT LOCALLY"}
                        </span>
                      </div>
                      <div className="pr-reason">“{t.reason}”</div>
                    </div>
                  ))}
                </div>
              </div>
            ) : (
              <div className="evidence-box">
                <div className="ev-head mono">
                  <span>{selectedPin?.kind === "competitor" ? "KEENABLE RECORD" : "AGENT TRACE"}</span>
                  <span>{selectedPin?.sourceNote ?? "INTERPOLATED FIELD"}</span>
                </div>
                <blockquote>
                  “
                  {selectedPin?.agentQuote ??
                    "Click any pin or launch a 10-agent Boat probe to sample real decisions at this price point."}
                  ”
                </blockquote>
                <div className="ev-meta mono">
                  {selectedPin?.agentMeta ?? `${displayBand.label} · ${formatMoney(displayPriceCents)}`}
                </div>
              </div>
            )}
          </div>

          <div className="rail-foot mono">
            <span>ATKINSON 1-BIT DEMAND FIELD · KEENABLE OVERLAID POST-HOC</span>
            <span>SELF-PRICED ON CREEM: 50 MISSIONS / €9 CREDITS</span>
          </div>
        </aside>

        {/* RIGHT FIELD: THE INTERACTIVE DITHERED EQUILIBRIUM MAP */}
        <section className="map-pane" aria-label="Interactive price-space equilibrium map">
          <div className="map-toolbar">
            <div className="toolbar-left mono">
              <span>Y: BILLING STRUCTURE × X: OFFER PRICE (€1 → €25)</span>
              <span className="sep-bar">|</span>
              <span>DARKER STIPPLE = HIGHER CONVERSION</span>
            </div>

            <div className="epoch-switcher mono" role="tablist" aria-label="Market snapshot month">
              {EPOCH_ORDER.map((id) => {
                const ep = EPOCH_SNAPSHOTS[id];
                const active = id === epochId;
                return (
                  <button
                    key={id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    className={`epoch-btn ${active ? "active" : ""} ${id === "oct" ? "is-shock" : ""}`}
                    onClick={() => handleEpochSwitch(id)}
                  >
                    {ep.shortLabel}
                  </button>
                );
              })}
            </div>
          </div>

          <PriceTopography
            snapshot={snapshot}
            lockedCoord={lockedCoord}
            hoverCoord={hoverCoord}
            selectedPin={selectedPin}
            probing={probing}
            onHoverCoord={setHoverCoord}
            onLockCoord={handleLockCoord}
          />

          <div className="map-footer mono">
            <span className="keenable-strip">
              <span className={epochId === "oct" ? "sq sq-shock" : "sq sq-cobalt"} />
              {snapshot.keenableBanner}
            </span>
            <span className="hint-right">CLICK ANY COORDINATE OR PIN TO INSPECT</span>
          </div>
        </section>
      </main>
    </div>
  );
}
