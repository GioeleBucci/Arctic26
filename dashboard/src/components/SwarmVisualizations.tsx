import { useEffect, useRef } from "react";
import { CHECKOUT_PHASES, type LiveTelemetry, type TriedPricePoint } from "../data/liveOptimizer.ts";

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

interface PipelineParticle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  phaseOffset: number;
  jitterX: number;
  jitterY: number;
  agility: number;
}

const PIPE_STAGE_X_NORM = [0.086, 0.25, 0.414, 0.578, 0.742, 0.91];
const PIPE_STAGE_Y_NORM = 0.417;
const RIVAL_X_NORM = 0.685;
const RIVAL_Y_NORM = 0.815;

/**
 * Real agent-heat Atkinson 1-bit dithered backdrop for the checkout pipeline.
 * 64 discrete agents herd into their actual pipeline stages (and rival drop-off),
 * generating genuine KDE contour heat — moving live while running and freezing cleanly when done.
 */
function PipelineAgentHeat({
  stageCounts,
  rivalDiverted,
  isRunning,
  isConverged,
}: {
  stageCounts: number[];
  rivalDiverted: number;
  isRunning: boolean;
  isConverged: boolean;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const propsRef = useRef({ stageCounts, rivalDiverted, isRunning, isConverged });
  propsRef.current = { stageCounts, rivalDiverted, isRunning, isConverged };

  const agentsRef = useRef<PipelineParticle[] | null>(null);
  if (agentsRef.current === null) {
    agentsRef.current = Array.from({ length: 64 }, (_, i) => {
      const a = Math.sin(i * 12.9898) * 43758.5453;
      const b = Math.sin(i * 78.233 + 1.4) * 43758.5453;
      const r1 = a - Math.floor(a);
      const r2 = b - Math.floor(b);
      return {
        x: 0.1 + r1 * 0.65,
        y: PIPE_STAGE_Y_NORM + (r2 - 0.5) * 0.25,
        vx: 0,
        vy: 0,
        phaseOffset: r1 * Math.PI * 2,
        jitterX: (r1 - 0.5) * 0.068,
        jitterY: (r2 - 0.5) * 0.18,
        agility: 0.04 + (i % 7) * 0.012,
      };
    });
  }

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const w = 320;
    const h = 76;
    const cw = 80;
    const ch = 22;
    canvas.width = w;
    canvas.height = h;

    const coarse = new Float32Array(cw * ch);
    const lum = new Float32Array(w * h);
    const img = ctx.createImageData(w, h);
    const data = img.data;

    let rafId = 0;
    let lastDraw = 0;
    const start = performance.now();

    const stepAndRender = (now: number, forceFinal = false) => {
      if (!forceFinal && now - lastDraw < 48) {
        rafId = window.requestAnimationFrame((t) => stepAndRender(t, false));
        return;
      }
      lastDraw = now;

      const { stageCounts: sc, rivalDiverted: rd, isRunning: running, isConverged: conv } = propsRef.current;
      const agents = agentsRef.current;
      if (!agents) return;

      const buckets = [...sc, rd];
      const total = Math.max(
        1,
        buckets.reduce((acc, v) => acc + v, 0),
      );
      const targets: Array<{ tx: number; ty: number }> = [];
      for (let bIdx = 0; bIdx < buckets.length; bIdx++) {
        const share = Math.round(((buckets[bIdx] ?? 0) / total) * agents.length);
        const tx = bIdx < 6 ? (PIPE_STAGE_X_NORM[bIdx] ?? 0.5) : RIVAL_X_NORM;
        const ty = bIdx < 6 ? PIPE_STAGE_Y_NORM : RIVAL_Y_NORM;
        for (let k = 0; k < share && targets.length < agents.length; k++) {
          targets.push({ tx, ty });
        }
      }
      while (targets.length < agents.length) {
        targets.push({ tx: PIPE_STAGE_X_NORM[4] ?? 0.74, ty: PIPE_STAGE_Y_NORM });
      }

      const elapsed = (now - start) * 0.001;
      const subSteps = forceFinal ? 20 : 1;

      for (let s = 0; s < subSteps; s++) {
        for (let i = 0; i < agents.length; i++) {
          const ag = agents[i];
          const tgt = targets[i];
          if (!ag || !tgt) continue;
          const wanderX = running ? Math.sin(elapsed * 1.4 + ag.phaseOffset) * 0.012 : 0;
          const wanderY = running ? Math.cos(elapsed * 1.2 + ag.phaseOffset) * 0.032 : 0;
          const gx = tgt.tx + ag.jitterX + wanderX;
          const gy = tgt.ty + ag.jitterY + wanderY;
          ag.vx = (ag.vx + (gx - ag.x) * ag.agility) * 0.74;
          ag.vy = (ag.vy + (gy - ag.y) * ag.agility) * 0.74;
          ag.x += ag.vx;
          ag.y += ag.vy;
        }
      }

      coarse.fill(0);
      for (let i = 0; i < agents.length; i++) {
        const ag = agents[i];
        if (!ag) continue;
        const cxCenter = ag.x * (cw - 1);
        const cyCenter = ag.y * (ch - 1);
        const x0 = Math.max(0, Math.floor(cxCenter - 6));
        const x1 = Math.min(cw - 1, Math.ceil(cxCenter + 6));
        const y0 = Math.max(0, Math.floor(cyCenter - 5));
        const y1 = Math.min(ch - 1, Math.ceil(cyCenter + 5));
        for (let cy = y0; cy <= y1; cy++) {
          const dy = (cy - cyCenter) / 2.6;
          const dy2 = dy * dy;
          const off = cy * cw;
          for (let cx = x0; cx <= x1; cx++) {
            const dx = (cx - cxCenter) / 3.4;
            const d2 = dx * dx + dy2;
            if (d2 < 3.2) {
              coarse[off + cx] = (coarse[off + cx] ?? 0) + Math.exp(-d2 * 1.15) * 0.085;
            }
          }
        }
      }

      for (let j = 0; j < coarse.length; j++) {
        coarse[j] = 1 - Math.exp(-(coarse[j] ?? 0) * 1.25);
      }

      for (let y = 0; y < h; y++) {
        const gy = (y / (h - 1)) * (ch - 1);
        const y0 = Math.floor(gy);
        const y1 = Math.min(ch - 1, y0 + 1);
        const fy = gy - y0;
        for (let x = 0; x < w; x++) {
          const gx = (x / (w - 1)) * (cw - 1);
          const x0 = Math.floor(gx);
          const x1 = Math.min(cw - 1, x0 + 1);
          const fx = gx - x0;

          const c00 = coarse[y0 * cw + x0] ?? 0;
          const c10 = coarse[y0 * cw + x1] ?? 0;
          const c01 = coarse[y1 * cw + x0] ?? 0;
          const c11 = coarse[y1 * cw + x1] ?? 0;
          const d = (c00 * (1 - fx) + c10 * fx) * (1 - fy) + (c01 * (1 - fx) + c11 * fx) * fy;

          let contour = 0;
          if (Math.abs(d - 0.24) < 0.022 || Math.abs(d - 0.52) < 0.024) {
            contour = -0.26;
          }
          lum[y * w + x] = Math.max(0.18, Math.min(0.995, 0.992 - d * 0.56 + contour));
        }
      }

      const inkR = 11;
      const inkG = conv ? 110 : 18;
      const inkB = conv ? 91 : 32;

      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const i = y * w + x;
          const oldVal = lum[i] ?? 1;
          const newVal = oldVal < 0.56 ? 0 : 1;
          const err = (oldVal - newVal) / 8;

          const p = i * 4;
          if (newVal === 0) {
            data[p] = inkR;
            data[p + 1] = inkG;
            data[p + 2] = inkB;
            data[p + 3] = 255;
          } else {
            data[p] = 255;
            data[p + 1] = 255;
            data[p + 2] = 255;
            data[p + 3] = 255;
          }

          if (x + 1 < w) lum[i + 1] = (lum[i + 1] ?? 1) + err;
          if (x + 2 < w) lum[i + 2] = (lum[i + 2] ?? 1) + err;
          if (y + 1 < h) {
            if (x > 0) lum[i + w - 1] = (lum[i + w - 1] ?? 1) + err;
            lum[i + w] = (lum[i + w] ?? 1) + err;
            if (x + 1 < w) lum[i + w + 1] = (lum[i + w + 1] ?? 1) + err;
          }
          if (y + 2 < h) lum[i + 2 * w] = (lum[i + 2 * w] ?? 1) + err;
        }
      }

      ctx.putImageData(img, 0, 0);

      if (running) {
        rafId = window.requestAnimationFrame((t) => stepAndRender(t, false));
      }
    };

    if (isRunning) {
      rafId = window.requestAnimationFrame((t) => stepAndRender(t, false));
    } else {
      // Re-settle and draw the crisp frozen green heat frame once complete
      void isConverged;
      void stageCounts;
      void rivalDiverted;
      stepAndRender(performance.now(), true);
    }

    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, [isRunning, isConverged, stageCounts, rivalDiverted]);

  return <canvas ref={canvasRef} className="pipeline-dither-bg" />;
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
  const stageXs = [86, 250, 414, 578, 742, 910];
  const stageY = 86;
  const stageCounts = CHECKOUT_PHASES.map((ph) => telemetry.phaseCounts[ph.id]);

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

        {/* 01 · AGENT-HEAT ATKINSON-DITHERED CHECKOUT PIPELINE */}
        <div className="viz-card">
          <div className="viz-head mono">
            <strong>CHECKOUT PIPELINE</strong>
            <span>
              {isRunning ? "LIVE AGENT FLOW" : "SETTLED"} · {fmtCompact(telemetry.creemCheckouts)} CREEM ·{" "}
              {fmtCompact(telemetry.rivalDiverted)} RIVALS
            </span>
          </div>

          <div className="pipeline-stage">
            <PipelineAgentHeat
              stageCounts={stageCounts}
              rivalDiverted={telemetry.rivalDiverted}
              isRunning={isRunning}
              isConverged={isConverged}
            />

            <svg
              viewBox="0 0 1000 206"
              className="pipeline-svg"
              preserveAspectRatio="xMidYMid meet"
              role="img"
              aria-label="Checkout pipeline across six buyer phases"
            >
              {CHECKOUT_PHASES.slice(0, -1).map((ph, idx) => {
                const x1 = stageXs[idx] ?? 86;
                const x2 = stageXs[idx + 1] ?? 250;
                const isCheckoutPipe = idx >= 2;
                const stroke = isCheckoutPipe ? accent : "#0A1322";
                return (
                  <g key={`pipe_${ph.id}`}>
                    <line
                      x1={x1}
                      y1={stageY}
                      x2={x2}
                      y2={stageY}
                      stroke={stroke}
                      strokeWidth="1.5"
                      strokeDasharray={isRunning ? "4 4" : undefined}
                      opacity={isCheckoutPipe ? 0.85 : 0.35}
                    />
                    {isRunning
                      ? [0, 1].map((k) => (
                          <rect key={`pkt_${ph.id}_${k}`} x="-3" y="-3" width="6" height="6" fill={stroke}>
                            <animateMotion
                              dur={`${1.7 + idx * 0.14}s`}
                              begin={`${k * 0.85}s`}
                              repeatCount="indefinite"
                              path={`M ${x1} ${stageY} L ${x2} ${stageY}`}
                            />
                          </rect>
                        ))
                      : null}
                  </g>
                );
              })}

              <path
                d="M 414 114 L 414 168 L 574 168"
                fill="none"
                stroke="#0A1322"
                strokeOpacity="0.45"
                strokeWidth="1.4"
                strokeDasharray={isRunning ? "3 4" : undefined}
              />
              {isRunning ? (
                <rect x="-2.5" y="-2.5" width="5" height="5" fill="#C93A2B">
                  <animateMotion dur="2.1s" repeatCount="indefinite" path="M 414 114 L 414 168 L 574 168" />
                </rect>
              ) : null}
              <g transform="translate(580, 154)">
                <rect x="0" y="0" width="214" height="28" fill="#FFFFFF" stroke="#0A1322" strokeWidth="1.2" />
                <text
                  x="12"
                  y="18"
                  fill="#0A1322"
                  fontFamily="IBM Plex Mono, monospace"
                  fontSize="10.5"
                  fontWeight="600"
                >
                  TO RIVALS: {fmtCompact(telemetry.rivalDiverted)}
                </text>
              </g>

              {CHECKOUT_PHASES.map((ph, idx) => {
                const cx = stageXs[idx] ?? 86;
                const count = telemetry.phaseCounts[ph.id];
                const isActiveNode = count > 0;
                const isCheckout = idx >= 3 && isActiveNode;
                const boxW = 72;
                const boxH = 48;
                return (
                  <g key={ph.id} opacity={isActiveNode || isRunning ? 1 : 0.45}>
                    <rect
                      x={cx - boxW / 2}
                      y={stageY - boxH / 2}
                      width={boxW}
                      height={boxH}
                      fill={isCheckout ? accent : "#FFFFFF"}
                      stroke={isCheckout ? accent : "#0A1322"}
                      strokeWidth="1.8"
                    />
                    <text
                      x={cx}
                      y={stageY + 6}
                      textAnchor="middle"
                      fill={isCheckout ? "#FFFFFF" : "#0A1322"}
                      fontFamily="IBM Plex Mono, monospace"
                      fontSize="16"
                      fontWeight="700"
                    >
                      {fmtCompact(count)}
                    </text>
                    <text
                      x={cx}
                      y={stageY - 34}
                      textAnchor="middle"
                      fill="#0A1322"
                      fontFamily="Schibsted Grotesk, sans-serif"
                      fontSize="12.5"
                      fontWeight="700"
                    >
                      {ph.label}
                    </text>
                    <text
                      x={cx}
                      y={stageY + 42}
                      textAnchor="middle"
                      fill="#64748B"
                      fontFamily="IBM Plex Mono, monospace"
                      fontSize="9.5"
                    >
                      {ph.sub}
                    </text>
                  </g>
                );
              })}
            </svg>
          </div>
        </div>

        {/* 02 · SIMPLE 4-COLUMN LIVE LEDGER DIRECTLY UNDER THE PIPELINE */}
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

        {/* 03 & 04 · SIMPLE PRICE WALK + CALM FROZEN-ON-COMPLETE BUYER FEED */}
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
