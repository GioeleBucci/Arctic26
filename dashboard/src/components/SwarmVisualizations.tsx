import type { LiveTelemetry, TriedPricePoint } from "../data/liveOptimizer.ts";

interface SwarmVisualizationsProps {
  telemetry: LiveTelemetry;
  triedHistory: TriedPricePoint[];
  agentTarget: number;
  youPct: number;
  verifiedOrdersCount: number;
  isRunning: boolean;
  isConverged: boolean;
  swarmOnline: boolean;
  realOnly?: boolean;
  boatNote: string | null;
  onLaunchBoatBatch: () => void;
}

function fmtCompact(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}k`;
  return String(n);
}

export function SwarmVisualizations({
  telemetry,
  triedHistory,
  agentTarget,
  youPct,
  verifiedOrdersCount,
  isRunning,
  isConverged,
  swarmOnline,
  realOnly = false,
  boatNote,
  onLaunchBoatBatch,
}: SwarmVisualizationsProps) {
  const accent = isConverged ? "#0B6E5B" : "#1D4ED8";

  const walkSteps = [...triedHistory].reverse().slice(-8);
  const maxCutInWalk = Math.max(25, ...walkSteps.map((s) => s.youPct));

  return (
    <section id="telemetry" className="telemetry-section" aria-label="Live swarm breakdown">
      <div className="telemetry-container">
        <div className="sec-head">
          <div>
            <div className="sec-kicker mono">{isConverged ? "● EQUILIBRIUM CONFIRMED" : "● LIVE SWARM"}</div>
            <h2>Inside the swarm.</h2>
          </div>
          <div className="sec-head-right mono">
            <button type="button" className="ghost-btn" onClick={onLaunchBoatBatch}>
              {swarmOnline ? "Run real Boat/HTTP batch →" : "Connect Boat engine"}
            </button>
          </div>
        </div>

        {boatNote ? <div className="boat-note mono">{boatNote}</div> : null}

        {/* 01 · SIMPLE 4-COLUMN LIVE LEDGER */}
        <div className="kpi-ledger mono">
          <div className="kl-cell">
            <span className="kl-k">MARKET CUT</span>
            <strong className="kl-v" style={{ color: accent }}>
              {youPct}%
            </strong>
            <div className="kl-bar">
              <div className="kl-bar-fill" style={{ width: `${youPct}%`, background: accent }} />
            </div>
          </div>

          <div className="kl-cell">
            <span className="kl-k">AGENTS SETTLED</span>
            <strong className="kl-v">
              {fmtCompact(telemetry.settledAgents)}
              <span className="kl-dim">
                {" "}
                / {fmtCompact(realOnly ? Math.max(telemetry.activeAgents, agentTarget) : agentTarget)}
              </span>
            </strong>
            <span className="kl-sub">
              {realOnly
                ? `${telemetry.activeAgents} real runs recorded`
                : isRunning
                  ? `${telemetry.decisionRatePerMin} decisions / min`
                  : "Run complete"}
            </span>
          </div>

          <div className="kl-cell">
            <span className="kl-k">CREDITS BOUGHT</span>
            <strong className="kl-v">{fmtCompact(telemetry.totalCreditsBought)}</strong>
            <span className="kl-sub">images · {telemetry.rebuyCount} re-buys</span>
          </div>

          <div className="kl-cell">
            <span className="kl-k">TOKENS PROCESSED</span>
            <strong className="kl-v">{fmtCompact(telemetry.totalTokensUsed)}</strong>
            <span className="kl-sub">{verifiedOrdersCount} Creem webhooks verified</span>
          </div>
        </div>

        {/* 02 & 03 · SIMPLE PRICE WALK + CALM FROZEN-ON-COMPLETE BUYER FEED */}
        <div className="viz-2col">
          <div className="viz-card">
            <div className="viz-head mono">
              <strong>PRICE WALK</strong>
              <span>EACH STEP TRIED · BAR HEIGHT = MARKET CUT</span>
            </div>

            <div className="walk-body">
              <div className="walk-bars">
                {walkSteps.map((step, i) => {
                  const isLatest = i === walkSteps.length - 1;
                  const hPct = Math.max(8, Math.round((step.youPct / maxCutInWalk) * 100));
                  return (
                    <div key={step.step} className="walk-col mono">
                      <span className="walk-cut" style={isLatest ? { color: accent } : undefined}>
                        {step.youPct}%
                      </span>
                      <div className="walk-track">
                        <div
                          className={`walk-bar ${isLatest ? "is-latest" : ""}`}
                          style={{
                            height: `${hPct}%`,
                            background: isLatest ? accent : undefined,
                          }}
                        />
                      </div>
                      <strong className="walk-price">€{step.pricePerImg.toFixed(3)}</strong>
                      <span className="walk-step">#{step.step}</span>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>

          <div className="viz-card">
            <div className="viz-head mono">
              <strong>BUYER FEED</strong>
              <span>
                {realOnly
                  ? "REAL BOAT / VERDA RUNS ONLY"
                  : isRunning
                    ? "UPDATING PER STEP"
                    : "FINAL SETTLED SAMPLE"}
              </span>
            </div>

            <div className="feed-list">
              {telemetry.recentTickets.length === 0 ? (
                <div className="feed-empty mono">
                  No real buyer agent runs completed yet — launch a Boat batch or wait for active VMs to
                  report back.
                </div>
              ) : (
                telemetry.recentTickets.slice(0, realOnly ? 8 : 5).map((t) => (
                  <div key={`${t.id}_${t.phase}`} className={`feed-row phase-rule-${t.phase}`}>
                    <div className="feed-top mono">
                      <span className="feed-phase">{t.phase.toUpperCase()}</span>
                      <span className="feed-id">
                        {t.isRealRun ? <span className="feed-live">BOAT</span> : null}
                        {t.id} · {t.model}
                      </span>
                      <span className="feed-unit">
                        {t.creditsBought > 0 ? `+${t.creditsBought} img` : `${fmtCompact(t.tokensUsed)} tok`}
                      </span>
                    </div>
                    <div className="feed-quote">“{t.reason}”</div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
