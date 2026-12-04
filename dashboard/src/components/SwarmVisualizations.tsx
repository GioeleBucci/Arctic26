import type { ActiveSitePrice, ApplyPriceResponse, PricingAgentDecisionResponse } from "@arctic/contracts";
import type { LiveTelemetry, TriedPricePoint } from "../data/liveOptimizer.ts";
import type { RunEstimate } from "../data/runEstimate.ts";
import { Spinner } from "./Spinner.tsx";

interface SwarmVisualizationsProps {
  telemetry: LiveTelemetry;
  triedHistory: TriedPricePoint[];
  agentTarget: number;
  verifiedOrdersCount: number;
  isRunning: boolean;
  isConverged: boolean;
  realOnly?: boolean;
  /** True while a live run has no agent state yet. */
  loading?: boolean;
  /** The backend's estimate for a live run. Null in simulated runs. */
  estimate?: RunEstimate | null;
  /** Shown only when the swarm could not launch. */
  errorNote?: string | null;
  keenableContextLoading?: boolean;
  keenableContextRivalsCount?: number;
  activeSitePrice?: ActiveSitePrice | null;
  activeSitePriceLoading?: boolean;
  activeSitePriceError?: string | null;
  pricingDecision?: PricingAgentDecisionResponse | null;
  pricingDecisionLoading?: boolean;
  pricingDecisionError?: string | null;
  pricingApplyResult?: ApplyPriceResponse | null;
  onRefreshActiveSitePrice?: () => void;
  onTriggerAutoPricing?: () => void;
}

function fmtCompact(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}k`;
  return String(n);
}

function formatCentsPrice(cents: number, currency: string): string {
  const symbol = currency === "EUR" ? "€" : currency === "USD" ? "$" : `${currency} `;
  return `${symbol}${(cents / 100).toFixed(2)}`;
}

export function SwarmVisualizations({
  telemetry,
  triedHistory,
  agentTarget,
  verifiedOrdersCount,
  isRunning,
  isConverged,
  realOnly = false,
  loading = false,
  estimate = null,
  errorNote = null,
  keenableContextLoading = false,
  keenableContextRivalsCount = 0,
  activeSitePrice = null,
  activeSitePriceLoading = false,
  activeSitePriceError = null,
  pricingDecision = null,
  pricingDecisionLoading = false,
  pricingDecisionError = null,
  pricingApplyResult = null,
  onRefreshActiveSitePrice,
  onTriggerAutoPricing,
}: SwarmVisualizationsProps) {
  const accent = isConverged ? "#0B6E5B" : "#1D4ED8";

  const walkSteps = [...triedHistory].reverse().slice(-8);
  const maxCutInWalk = Math.max(25, ...walkSteps.map((s) => s.youPct));
  const variants = estimate?.variants ?? [];
  const maxBuyPct = Math.max(25, ...variants.map((v) => v.buy_pct));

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
                ? `${formatCentsPrice(estimate.verified_revenue_cents, "EUR")} · webhook verified`
                : "webhook verified"}
            </span>
          </div>

          <div className="kl-cell">
            <span className="kl-k">CREDITS BOUGHT</span>
            <strong className="kl-v">{fmtCompact(creditsBought)}</strong>
            <span className="kl-sub">
              {estimate
                ? `images · ${fmtCompact(estimate.images_generated)} generated`
                : `images · ${telemetry.rebuyCount} re-buys`}
            </span>
          </div>

          <div className="kl-cell">
            <span className="kl-k">TOKENS PROCESSED</span>
            <strong className="kl-v">{fmtCompact(tokensProcessed)}</strong>
            <span className="kl-sub">buyer agent LLM tokens</span>
          </div>
        </div>

        {/* 02 & 03 · SIMPLE PRICE WALK + CALM FROZEN-ON-COMPLETE BUYER FEED */}
        <div className="viz-2col">
          <div className="viz-card">
            <div className="viz-head mono">
              <strong>PRICE WALK</strong>
              <span>
                {variants.length > 0
                  ? "EACH PRICE TESTED · BAR = CHANCE AN AGENT BUYS"
                  : "EACH STEP TRIED · BAR HEIGHT = MARKET CUT"}
              </span>
            </div>

            <div className="walk-body">
              {variants.length > 0 ? (
                <div className="walk-bars">
                  {variants.map((v) => {
                    const hPct = Math.max(8, Math.round((v.buy_pct / maxBuyPct) * 100));
                    return (
                      <div key={v.variant_id} className={`walk-col mono ${v.is_best ? "is-best" : ""}`}>
                        <span className="walk-cut" style={v.is_best ? { color: accent } : undefined}>
                          {v.agents > 0 ? `${v.buy_pct}%` : "–"}
                        </span>
                        <div className="walk-track">
                          <div
                            className={`walk-bar ${v.is_best ? "is-latest" : ""}`}
                            style={{
                              height: `${v.agents > 0 ? hPct : 0}%`,
                              background: v.is_best ? accent : undefined,
                            }}
                          />
                        </div>
                        <strong className="walk-price">€{v.price_per_img.toFixed(3)}</strong>
                        <span className="walk-step">
                          {v.units_included} img · {v.agents} {v.agents === 1 ? "agent" : "agents"}
                        </span>
                        <span className="walk-tag">{v.is_best ? "BEST" : `${v.verified_buys} paid`}</span>
                      </div>
                    );
                  })}
                </div>
              ) : (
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
              )}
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
                  {loading ? <Spinner label="Waiting for the first agent" /> : "No agent runs yet."}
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

        {/* 04 · AUTONOMOUS DEEPSEEK PRICING AGENT & CREEM HOOK */}
        {(() => {
          const applied = pricingApplyResult ?? pricingDecision?.applied ?? null;
          return (
            <div className="viz-card pricing-agent-card">
              <div className="viz-head mono">
                <strong>AUTONOMOUS PRICING AGENT · CREEM HOOK</strong>
                <div className="kj-head-actions">
                  <span>
                    {keenableContextLoading
                      ? "GATHERING KEENABLE CONTEXT FOR AGENT…"
                      : pricingDecisionLoading
                        ? "DEEPSEEK DECIDING & UPDATING CREEM LIVE…"
                        : applied
                          ? `AUTO-APPLIED LIVE: ${formatCentsPrice(applied.active_variant.price_cents, applied.active_variant.currency)}`
                          : activeSitePrice
                            ? `LIVE: ${formatCentsPrice(activeSitePrice.active_variant.price_cents, activeSitePrice.active_variant.currency)} ${activeSitePrice.active_variant.pricing_model.toUpperCase()}`
                            : activeSitePriceLoading
                              ? "READING CREEM ACTIVE PRICE…"
                              : "AUTO-RUNS AFTER SWARM COMPLETION"}
                  </span>
                  {onRefreshActiveSitePrice ? (
                    <button
                      type="button"
                      className="kj-refresh-btn mono"
                      disabled={activeSitePriceLoading}
                      onClick={onRefreshActiveSitePrice}
                    >
                      {activeSitePriceLoading ? "Reading…" : "Sync Creem"}
                    </button>
                  ) : null}
                  {onTriggerAutoPricing ? (
                    <button
                      type="button"
                      className="pa-primary-btn mono"
                      disabled={keenableContextLoading || pricingDecisionLoading}
                      onClick={onTriggerAutoPricing}
                    >
                      {keenableContextLoading || pricingDecisionLoading
                        ? "Updating…"
                        : "Re-run auto-update →"}
                    </button>
                  ) : null}
                </div>
              </div>

              <div className="kj-body">
                {activeSitePriceError ? (
                  <div className="pa-error mono">Creem active-price hook error: {activeSitePriceError}</div>
                ) : activeSitePrice ? (
                  <div className="pa-active-strip mono">
                    <div>
                      <span className="pa-k">ACTIVE LUMENFRAME OFFER</span>
                      <strong>
                        {formatCentsPrice(
                          activeSitePrice.active_variant.price_cents,
                          activeSitePrice.active_variant.currency,
                        )}{" "}
                        · {activeSitePrice.active_variant.pricing_model} ·{" "}
                        {activeSitePrice.active_variant.units_included ?? "?"} img
                        {activeSitePrice.active_variant.units_included
                          ? ` (€${(activeSitePrice.active_variant.price_cents / 100 / activeSitePrice.active_variant.units_included).toFixed(3)}/img)`
                          : ""}
                      </strong>
                    </div>
                    <div className="pa-active-meta">
                      <span>
                        CREEM:{" "}
                        <strong>
                          {activeSitePrice.creem_active_product?.id ??
                            activeSitePrice.active_variant.creem_product_id ??
                            "unlinked"}
                        </strong>{" "}
                        ({activeSitePrice.creem_configured ? "test live" : "offline fallback"})
                      </span>
                      <a
                        href={`${activeSitePrice.site_url}/pricing`}
                        target="_blank"
                        rel="noreferrer"
                        className="pa-site-link"
                      >
                        Verify live on {activeSitePrice.site} ↗
                      </a>
                    </div>
                  </div>
                ) : (
                  <div className="kj-empty mono">
                    {activeSitePriceLoading
                      ? "Querying Creem test store and LumenFrame active pricing config…"
                      : "Click Sync Creem to read the currently live price from Creem and LumenFrame."}
                  </div>
                )}

                {pricingDecisionError ? (
                  <div className="pa-error mono">DeepSeek pricing agent error: {pricingDecisionError}</div>
                ) : null}

                {pricingDecision ? (
                  <div className="pa-decision-box">
                    <div className="pa-decision-top mono">
                      <div className="pa-verdict-row">
                        <span
                          className={`pa-verdict-badge ${pricingDecision.decision.action === "update" ? "is-update" : "is-keep"}`}
                        >
                          {pricingDecision.decision.action === "update"
                            ? "PRICE UPDATED AUTOMATICALLY"
                            : "CURRENT PRICE KEPT"}
                        </span>
                        <span className="pa-conf">
                          CONFIDENCE: {pricingDecision.decision.confidence.toUpperCase()}
                        </span>
                        {keenableContextRivalsCount > 0 ? (
                          <span className="pa-conf">
                            KEENABLE CONTEXT: {keenableContextRivalsCount} RIVALS
                          </span>
                        ) : null}
                        <span className="pa-model">
                          {pricingDecision.model_used} ·{" "}
                          {pricingDecision.tokens_in + pricingDecision.tokens_out} tok
                        </span>
                      </div>
                    </div>

                    <p className="pa-summary">{pricingDecision.decision.summary}</p>

                    <div className="pa-proposed mono">
                      <div>
                        <span className="pa-k">SELECTED CONFIG</span>
                        <strong>
                          {formatCentsPrice(
                            pricingDecision.decision.recommended_pricing.price_cents,
                            pricingDecision.decision.recommended_pricing.currency,
                          )}{" "}
                          · {pricingDecision.decision.recommended_pricing.pricing_model} ·{" "}
                          {pricingDecision.decision.recommended_pricing.units_included} img (€
                          {(
                            pricingDecision.decision.recommended_pricing.price_cents /
                            100 /
                            pricingDecision.decision.recommended_pricing.units_included
                          ).toFixed(3)}
                          /img)
                        </strong>
                      </div>
                      <span className="pa-impact">{pricingDecision.decision.expected_impact}</span>
                    </div>

                    {pricingDecision.decision.config_changes.length > 0 ? (
                      <div className="pa-changes">
                        {pricingDecision.decision.config_changes.map((chg) => (
                          <div key={`${chg.field}_${chg.from}_${chg.to}`} className="pa-change-row mono">
                            <span className="pa-chg-field">{chg.field}</span>
                            <span className="pa-chg-diff">
                              {chg.from} → <strong>{chg.to}</strong>
                            </span>
                            <span className="pa-chg-reason">{chg.reason}</span>
                          </div>
                        ))}
                      </div>
                    ) : null}

                    <ul className="pa-reasons">
                      {pricingDecision.decision.reasoning.map((bullet) => (
                        <li key={bullet}>{bullet}</li>
                      ))}
                    </ul>

                    {pricingDecision.tool_trace.length > 0 ? (
                      <div className="pa-trace mono">
                        <span className="pa-k">CREEM HOOK TRACE</span>
                        {pricingDecision.tool_trace.map((step) => (
                          <div key={`${step.step}_${step.tool}`} className="pa-trace-row">
                            <span className={step.status === "ok" ? "pa-step-ok" : "pa-step-err"}>
                              #{step.step} {step.tool}
                            </span>
                            <span>{step.summary}</span>
                          </div>
                        ))}
                      </div>
                    ) : null}

                    {applied ? (
                      <div className="pa-applied-banner mono">
                        <strong>
                          ✓ APPLIED LIVE TO CREEM ({applied.creem_action.toUpperCase()}) &amp; LUMENFRAME
                        </strong>
                        <span>
                          {formatCentsPrice(
                            applied.active_variant.price_cents,
                            applied.active_variant.currency,
                          )}{" "}
                          · {applied.active_variant.pricing_model} ·{" "}
                          {applied.active_variant.creem_product_id ?? "local"} · {applied.history_id}
                        </span>
                      </div>
                    ) : null}
                  </div>
                ) : (
                  <div className="kj-empty mono">
                    {keenableContextLoading
                      ? "Ingesting Keenable competitor context silently for DeepSeek…"
                      : pricingDecisionLoading
                        ? "DeepSeek on Verda is reading the active Creem price and applying the optimal LumenFrame configuration…"
                        : "When the swarm finishes, Keenable competitor context feeds directly into DeepSeek on Verda, which automatically updates the active price on Creem and LumenFrame."}
                  </div>
                )}
              </div>
            </div>
          );
        })()}
      </div>
    </section>
  );
}
