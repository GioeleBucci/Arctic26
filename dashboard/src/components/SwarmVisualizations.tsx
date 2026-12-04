import { currencySymbol } from "@arctic/contracts";
import type { LiveTelemetry } from "../data/liveOptimizer.ts";
import { CURRENCY, UNIT } from "../data/product.ts";
import type { RunEstimate } from "../data/runEstimate.ts";

interface SwarmVisualizationsProps {
  telemetry: LiveTelemetry;
  agentTarget: number;
  verifiedOrdersCount: number;
  isConverged: boolean;
  /** The backend's estimate for a live run. Null in simulated runs. */
  estimate?: RunEstimate | null;
  /** Shown only when the swarm could not launch. */
  errorNote?: string | null;
}

function fmtCompact(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}k`;
  return String(n);
}

function formatCentsPrice(cents: number, currency: string): string {
  return `${currencySymbol(currency)}${(cents / 100).toFixed(2)}`;
}

export function SwarmVisualizations({
  telemetry,
  agentTarget,
  verifiedOrdersCount,
  isConverged,
  estimate = null,
  errorNote = null,
}: SwarmVisualizationsProps) {
  const accent = isConverged ? "#0B6E5B" : "#1D4ED8";

  const finished = estimate ? estimate.finished_runs : telemetry.settledAgents;
  const planned = estimate ? estimate.planned_runs : Math.max(agentTarget, 1);
  const progressPct = estimate
    ? estimate.progress_pct
    : Math.min(100, Math.round((finished / planned) * 100));
  const creditsBought = estimate ? estimate.credits_bought : telemetry.totalCreditsBought;
  const tokensProcessed = estimate ? estimate.tokens_processed : telemetry.totalTokensUsed;
  const verifiedOrders = estimate ? estimate.verified_orders : verifiedOrdersCount;

  return (
    <section id="telemetry" className="telemetry-section" aria-label="Live swarm breakdown">
      <div className="telemetry-container">
        <div className="sec-head">
          <div>
            <div className="sec-kicker mono">{isConverged ? "● EQUILIBRIUM CONFIRMED" : "● LIVE SWARM"}</div>
            <h2>Inside the swarm.</h2>
          </div>
        </div>

        {errorNote ? <div className="boat-note mono">{errorNote}</div> : null}

        {/* 01 · SIMPLE 4-COLUMN LIVE LEDGER */}
        <div className="kpi-ledger mono">
          <div className="kl-cell">
            <span className="kl-k">PROGRESS</span>
            <strong className="kl-v" style={{ color: accent }}>
              {fmtCompact(finished)}
              <span className="kl-dim"> / {fmtCompact(planned)}</span>
            </strong>
            <div className="kl-bar">
              <div className="kl-bar-fill" style={{ width: `${progressPct}%`, background: accent }} />
            </div>
            <span className="kl-sub">
              {isConverged
                ? "Run complete"
                : estimate
                  ? `${estimate.active_runs} ${estimate.active_runs === 1 ? "agent" : "agents"} working`
                  : `${telemetry.decisionRatePerMin} decisions / min`}
            </span>
          </div>

          <div className="kl-cell">
            <span className="kl-k">CREEM ORDERS</span>
            <strong className="kl-v">{fmtCompact(verifiedOrders)}</strong>
            <span className="kl-sub">
              {estimate
                ? `${formatCentsPrice(estimate.verified_revenue_cents, CURRENCY)} · webhook verified`
                : "webhook verified"}
            </span>
          </div>

          <div className="kl-cell">
            <span className="kl-k">CREDITS BOUGHT</span>
            <strong className="kl-v">{fmtCompact(creditsBought)}</strong>
            <span className="kl-sub">
              {estimate
                ? `${UNIT.plural} · ${fmtCompact(estimate.images_generated)} generated`
                : `${UNIT.plural} · ${telemetry.rebuyCount} re-buys`}
            </span>
          </div>

          <div className="kl-cell">
            <span className="kl-k">TOKENS PROCESSED</span>
            <strong className="kl-v">{fmtCompact(tokensProcessed)}</strong>
            <span className="kl-sub">buyer agent LLM tokens</span>
          </div>
        </div>
      </div>
    </section>
  );
}
