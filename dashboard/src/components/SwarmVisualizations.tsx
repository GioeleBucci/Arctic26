import type { LiveTelemetry, TriedPricePoint } from "../data/liveOptimizer.ts";
import type { KeenableEnrichResponse } from "../data/marketSnapshot.ts";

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
  keenableEnrich?: KeenableEnrichResponse | null;
  keenableEnrichLoading?: boolean;
  keenableEnrichError?: string | null;
  completedRunsCount?: number;
  onRefreshKeenableEnrich?: () => void;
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
  keenableEnrich = null,
  keenableEnrichLoading = false,
  keenableEnrichError = null,
  completedRunsCount = 0,
  onRefreshKeenableEnrich,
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

        {/* 04 · POST-SIMULATION KEENABLE MARKET JUSTIFICATION */}
        <div className="viz-card keenable-justify-card">
          <div className="viz-head mono">
            <strong>KEENABLE MARKET JUSTIFICATION</strong>
            <div className="kj-head-actions">
              <span>
                {keenableEnrichLoading
                  ? "ANALYZING AGENT RUNS WITH KEENABLE…"
                  : keenableEnrich
                    ? `${keenableEnrich.summary.unique_competitors_seen} RIVALS PROFILED · +${keenableEnrich.summary.new_competitors_discovered} NEWLY DISCOVERED`
                    : "POST-RUN CAUSAL ATTRIBUTION"}
              </span>
              {onRefreshKeenableEnrich && completedRunsCount > 0 ? (
                <button
                  type="button"
                  className="kj-refresh-btn mono"
                  disabled={keenableEnrichLoading}
                  onClick={onRefreshKeenableEnrich}
                >
                  {keenableEnrichLoading ? "Syncing…" : "Re-justify →"}
                </button>
              ) : null}
            </div>
          </div>

          {keenableEnrichError ? (
            <div className="kj-empty mono">Keenable enrichment unavailable: {keenableEnrichError}</div>
          ) : !keenableEnrich || keenableEnrich.insights.length === 0 ? (
            <div className="kj-empty mono">
              {keenableEnrichLoading
                ? "Profiling rivals discovered by buyer agents via Keenable Search, Fetch & Time Machine…"
                : "Awaiting completed Boat/Verda AgentRun[] results — once agents settle, Keenable profiles every rival they chose and justifies why market share moved."}
            </div>
          ) : (
            <div className="kj-body">
              <div className="kj-summary mono">
                <span>
                  TARGET SHARE: <strong>{keenableEnrich.summary.target_share_pct}%</strong> (
                  {keenableEnrich.summary.bought_target}/{keenableEnrich.summary.total_runs})
                </span>
                <span>
                  BOUGHT RIVAL: <strong>{keenableEnrich.summary.bought_competitor}</strong>
                </span>
                <span>
                  NEW RIVALS INDEXED: <strong>{keenableEnrich.summary.new_competitors_discovered}</strong>
                </span>
              </div>

              <div className="kj-grid">
                {keenableEnrich.insights.map((ins) => (
                  <div key={ins.vendor_name} className="kj-item">
                    <div className="kj-item-top mono">
                      <div className="kj-vendor">
                        <strong>{ins.vendor_name}</strong>
                        {ins.discovered_now ? <span className="kj-badge-new">NEW VIA SWARM</span> : null}
                      </div>
                      <span className="kj-share">
                        {ins.chosen_count > 0
                          ? `${ins.chosen_count} bought (${ins.share_of_runs_pct}%)`
                          : `${ins.seen_count} compared`}
                      </span>
                    </div>

                    <p className="kj-explain">{ins.explanation}</p>

                    {ins.latest_pricing ? (
                      <div className="kj-price mono">
                        <span>
                          {ins.latest_pricing.plan_name}: {(ins.latest_pricing.price_cents / 100).toFixed(2)}{" "}
                          {ins.latest_pricing.currency}/{ins.latest_pricing.unit}
                        </span>
                        <span className="kj-src">{ins.latest_pricing.source}</span>
                      </div>
                    ) : null}

                    {ins.agent_reasons.length > 0 ? (
                      <div className="kj-quote">“{ins.agent_reasons[0]}”</div>
                    ) : null}
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
