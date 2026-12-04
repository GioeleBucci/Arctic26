import type {
  ActiveSitePrice,
  ApplyPriceResponse,
  PricingAgentDecisionResponse,
  PricingModel,
} from "@arctic/contracts";
import { useEffect, useId, useMemo, useState } from "react";
import type {
  MarketShareMember,
  MarketShareTimelinePoint,
  OfferEconomics,
  OptimizationSummary,
} from "../data/optimizationSummary.ts";
import { Spinner } from "./Spinner.tsx";

export interface SwarmCompletionPopupProps {
  summary: OptimizationSummary;
  isMarket: boolean;
  isReplay: boolean;
  keenableContextLoading: boolean;
  keenableContextRivalsCount: number;
  activeSitePrice: ActiveSitePrice | null;
  activeSitePriceError: string | null;
  pricingDecision: PricingAgentDecisionResponse | null;
  pricingDecisionLoading: boolean;
  pricingDecisionError: string | null;
  pricingApplyResult: ApplyPriceResponse | null;
  stopBusy: boolean;
  onDismiss: () => void;
  onStopRun: () => void;
  onTriggerAutoPricing?: () => void;
}

const MODEL_SHORT_LABELS: Record<PricingModel, string> = {
  credits: "credits",
  one_time: "one-time",
  subscription: "monthly",
  usage: "usage",
};

function currencySymbol(currency: string): string {
  if (currency === "EUR") return "€";
  if (currency === "USD") return "$";
  return `${currency} `;
}

function formatMoney(amount: number, currency = "EUR", decimals = 2): string {
  const sym = currencySymbol(currency);
  const sign = amount < 0 ? "-" : "";
  return `${sign}${sym}${Math.abs(amount).toFixed(decimals)}`;
}

function formatSignedMoney(amount: number, currency = "EUR", decimals = 2): string {
  const sym = currencySymbol(currency);
  const sign = amount > 0.0005 ? "+" : amount < -0.0005 ? "-" : "";
  return `${sign}${sym}${Math.abs(amount).toFixed(decimals)}`;
}

function formatSignedInt(val: number, suffix: string): string {
  const sign = val > 0 ? "+" : "";
  return `${sign}${val}${suffix}`;
}

/** Smooth monotone-clamped SVG cubic Bezier path so curves never overshoot [0, 100]. */
function buildSmoothPath(points: Array<{ x: number; y: number }>): string {
  if (points.length === 0) return "";
  if (points.length === 1) {
    const p = points[0];
    return p ? `M ${p.x.toFixed(1)} ${p.y.toFixed(1)}` : "";
  }
  const first = points[0];
  if (!first) return "";
  if (points.length === 2) {
    const second = points[1];
    return second
      ? `M ${first.x.toFixed(1)} ${first.y.toFixed(1)} L ${second.x.toFixed(1)} ${second.y.toFixed(1)}`
      : "";
  }

  let d = `M ${first.x.toFixed(1)} ${first.y.toFixed(1)}`;
  for (let i = 0; i < points.length - 1; i += 1) {
    const p0 = points[Math.max(0, i - 1)];
    const p1 = points[i];
    const p2 = points[i + 1];
    const p3 = points[Math.min(points.length - 1, i + 2)];
    if (!p0 || !p1 || !p2 || !p3) continue;

    const dx = p2.x - p1.x;
    const cp1x = p1.x + dx / 3;
    const cp2x = p2.x - dx / 3;

    // Clamp tangents to prevent overshoot past local extrema
    const minY = Math.min(p1.y, p2.y);
    const maxY = Math.max(p1.y, p2.y);
    const rawCp1y = p1.y + (p2.y - p0.y) / 6;
    const rawCp2y = p2.y - (p3.y - p1.y) / 6;
    const cp1y = Math.max(minY, Math.min(maxY, rawCp1y));
    const cp2y = Math.max(minY, Math.min(maxY, rawCp2y));

    d += ` C ${cp1x.toFixed(1)} ${cp1y.toFixed(1)}, ${cp2x.toFixed(1)} ${cp2y.toFixed(1)}, ${p2.x.toFixed(1)} ${p2.y.toFixed(1)}`;
  }
  return d;
}

function useRevealProgress(durationMs: number, resetKey: string): number {
  const isBrowser = typeof window !== "undefined";
  const [progress, setProgress] = useState<number>(isBrowser ? 0 : 1);

  useEffect(() => {
    if (!isBrowser || !resetKey) return;
    const reduced =
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reduced) {
      setProgress(1);
      return;
    }

    setProgress(0);
    let raf = 0;
    const start = performance.now();
    const tick = (now: number) => {
      const raw = Math.min(1, (now - start) / durationMs);
      // Cubic ease-out for calm, purposeful settling
      const eased = 1 - (1 - raw) ** 3;
      setProgress(eased);
      if (raw < 1) {
        raf = window.requestAnimationFrame(tick);
      }
    };
    raf = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(raf);
  }, [durationMs, isBrowser, resetKey]);

  return progress;
}

const LINE_W = 400;
const LINE_H = 196;
const LINE_PAD_L = 34;
const LINE_PAD_R = 16;
const LINE_PAD_T = 14;
const LINE_PAD_B = 26;
const LINE_PLOT_W = LINE_W - LINE_PAD_L - LINE_PAD_R;
const LINE_PLOT_H = LINE_H - LINE_PAD_T - LINE_PAD_B;

function lineXOf(t: number): number {
  return LINE_PAD_L + Math.max(0, Math.min(1, t)) * LINE_PLOT_W;
}

function lineYOf(pct: number): number {
  return LINE_PAD_T + LINE_PLOT_H - (Math.max(0, Math.min(100, pct)) / 100) * LINE_PLOT_H;
}

function AnimatedShareLineChart({
  members,
  timeline,
  hoveredMemberId,
  onHoverMember,
  progress,
}: {
  members: MarketShareMember[];
  timeline: MarketShareTimelinePoint[];
  hoveredMemberId: string | null;
  onHoverMember: (id: string | null) => void;
  progress: number;
}) {
  const clipId = useId();
  const gradId = useId();
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  const series = useMemo(() => {
    return members.map((m) => {
      const pts = timeline.map((pt) => ({
        x: lineXOf(pt.t),
        y: lineYOf(pt.shares[m.id] ?? 0),
        pct: pt.shares[m.id] ?? 0,
      }));
      const path = buildSmoothPath(pts);
      const last = pts[pts.length - 1];
      const first = pts[0];
      const areaPath =
        m.isTarget && path && first && last
          ? `${path} L ${last.x.toFixed(1)} ${(LINE_PAD_T + LINE_PLOT_H).toFixed(1)} L ${first.x.toFixed(1)} ${(LINE_PAD_T + LINE_PLOT_H).toFixed(1)} Z`
          : "";
      return { member: m, pts, path, areaPath, last };
    });
  }, [members, timeline]);

  const xTicks = useMemo(() => {
    if (timeline.length <= 1) return timeline;
    const midIdx = Math.floor((timeline.length - 1) / 2);
    const out: MarketShareTimelinePoint[] = [];
    const first = timeline[0];
    const mid = timeline[midIdx];
    const last = timeline[timeline.length - 1];
    if (first) out.push(first);
    if (mid && mid !== first && mid !== last) out.push(mid);
    if (last && last !== first) out.push(last);
    return out;
  }, [timeline]);

  const activePoint = hoverIdx !== null ? timeline[hoverIdx] : null;
  const activeX = activePoint ? lineXOf(activePoint.t) : null;
  const revealW = Math.max(0, LINE_PLOT_W * progress + 6);

  return (
    <div className="scp-chart-card">
      <div className="scp-chart-head mono">
        <strong>MARKET SHARE OVER TIME</strong>
        <span>{activePoint ? activePoint.label.toUpperCase() : "OPTIMIZATION TRAJECTORY"}</span>
      </div>

      <div
        className="scp-line-wrap"
        onPointerLeave={() => setHoverIdx(null)}
        onPointerMove={(e) => {
          if (timeline.length === 0) return;
          const rect = e.currentTarget.getBoundingClientRect();
          const relX = ((e.clientX - rect.left) / Math.max(1, rect.width)) * LINE_W;
          const normT = Math.max(0, Math.min(1, (relX - LINE_PAD_L) / LINE_PLOT_W));
          let bestI = 0;
          let bestDist = Number.POSITIVE_INFINITY;
          for (let i = 0; i < timeline.length; i += 1) {
            const d = Math.abs((timeline[i]?.t ?? 0) - normT);
            if (d < bestDist) {
              bestDist = d;
              bestI = i;
            }
          }
          setHoverIdx(bestI);
        }}
      >
        <svg
          viewBox={`0 0 ${LINE_W} ${LINE_H}`}
          className="scp-svg"
          role="img"
          aria-label="Market share over time during optimization"
        >
          <defs>
            <clipPath id={clipId}>
              <rect x={LINE_PAD_L - 3} y={0} width={revealW} height={LINE_H} />
            </clipPath>
            <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#0B6E5B" stopOpacity="0.18" />
              <stop offset="100%" stopColor="#0B6E5B" stopOpacity="0.01" />
            </linearGradient>
          </defs>

          {/* Horizontal percentage gridlines */}
          {[0, 25, 50, 75, 100].map((pct) => {
            const y = lineYOf(pct);
            return (
              <g key={pct}>
                <line
                  x1={LINE_PAD_L}
                  y1={y}
                  x2={LINE_W - LINE_PAD_R}
                  y2={y}
                  stroke={pct === 0 ? "#B4C4D6" : "#E5ECF4"}
                  strokeWidth={1}
                  strokeDasharray={pct === 0 ? undefined : "2 3"}
                />
                <text
                  x={LINE_PAD_L - 6}
                  y={y + 3}
                  textAnchor="end"
                  fontSize="9"
                  fill="#7F8FA4"
                  className="mono"
                >
                  {pct}%
                </text>
              </g>
            );
          })}

          {/* End-of-optimization hairline */}
          <line
            x1={LINE_W - LINE_PAD_R}
            y1={LINE_PAD_T}
            x2={LINE_W - LINE_PAD_R}
            y2={LINE_PAD_T + LINE_PLOT_H}
            stroke="#0B6E5B"
            strokeOpacity="0.35"
            strokeWidth={1}
            strokeDasharray="3 3"
          />

          {/* Animated clipped lines + LumenFrame area */}
          <g clipPath={`url(#${clipId})`}>
            {series.map((s) =>
              s.areaPath ? (
                <path key={`${s.member.id}_area`} d={s.areaPath} fill={`url(#${gradId})`} />
              ) : null,
            )}
            {series.map((s) => {
              const dimmed = hoveredMemberId !== null && hoveredMemberId !== s.member.id;
              const emphasized = hoveredMemberId === s.member.id;
              return (
                <path
                  key={s.member.id}
                  d={s.path}
                  fill="none"
                  stroke={s.member.color}
                  strokeWidth={emphasized ? 3.2 : s.member.isTarget ? 2.6 : 1.75}
                  strokeOpacity={dimmed ? 0.2 : s.member.isTarget ? 1 : 0.88}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  className="scp-line-path"
                  onPointerEnter={() => onHoverMember(s.member.id)}
                  onPointerLeave={() => onHoverMember(null)}
                />
              );
            })}
          </g>

          {/* Terminal dots once line animation finishes */}
          {progress > 0.86
            ? series.map((s) => {
                if (!s.last) return null;
                const dotScale = Math.min(1, (progress - 0.86) / 0.14);
                const dimmed = hoveredMemberId !== null && hoveredMemberId !== s.member.id;
                return (
                  <circle
                    key={`${s.member.id}_end`}
                    cx={s.last.x}
                    cy={s.last.y}
                    r={(s.member.isTarget ? 4.2 : 3) * dotScale}
                    fill={s.member.color}
                    stroke="#FFFFFF"
                    strokeWidth={1.5}
                    opacity={dimmed ? 0.25 : 1}
                  />
                );
              })
            : null}

          {/* Interactive hover crosshair */}
          {activeX !== null && activePoint ? (
            <g pointerEvents="none">
              <line
                x1={activeX}
                y1={LINE_PAD_T}
                x2={activeX}
                y2={LINE_PAD_T + LINE_PLOT_H}
                stroke="#0A1322"
                strokeOpacity="0.35"
                strokeWidth={1}
              />
              {series.map((s) => {
                const pt = s.pts[hoverIdx ?? 0];
                if (!pt) return null;
                return (
                  <circle
                    key={`${s.member.id}_hover`}
                    cx={pt.x}
                    cy={pt.y}
                    r={s.member.isTarget ? 4.5 : 3.2}
                    fill={s.member.color}
                    stroke="#FFFFFF"
                    strokeWidth={1.5}
                  />
                );
              })}
            </g>
          ) : null}

          {/* X-axis tick labels */}
          {xTicks.map((pt, idx) => (
            <text
              key={`${pt.t}_${pt.label}`}
              x={lineXOf(pt.t)}
              y={LINE_H - 7}
              textAnchor={idx === 0 ? "start" : idx === xTicks.length - 1 ? "end" : "middle"}
              fontSize="9"
              fill={idx === xTicks.length - 1 ? "#0B6E5B" : "#7F8FA4"}
              fontWeight={idx === xTicks.length - 1 ? 600 : 400}
              className="mono"
            >
              {pt.label}
            </text>
          ))}
        </svg>

        {activePoint ? (
          <div className="scp-hover-strip mono">
            <span className="scp-hover-t">{activePoint.label}</span>
            {members.slice(0, 4).map((m) => (
              <span key={m.id} className="scp-hover-item">
                <span className="scp-swatch" style={{ background: m.color }} />
                {m.isTarget ? "You" : m.label}: <strong>{activePoint.shares[m.id] ?? 0}%</strong>
              </span>
            ))}
          </div>
        ) : null}
      </div>
    </div>
  );
}

function describeArcSlice(
  cx: number,
  cy: number,
  outerR: number,
  innerR: number,
  startDeg: number,
  endDeg: number,
): string {
  const sweep = endDeg - startDeg;
  if (sweep <= 0.1) return "";
  const clampedSweep = Math.min(359.95, sweep);
  const startRad = ((startDeg - 90) * Math.PI) / 180;
  const endRad = ((startDeg + clampedSweep - 90) * Math.PI) / 180;

  const x1 = cx + outerR * Math.cos(startRad);
  const y1 = cy + outerR * Math.sin(startRad);
  const x2 = cx + outerR * Math.cos(endRad);
  const y2 = cy + outerR * Math.sin(endRad);

  const ix1 = cx + innerR * Math.cos(endRad);
  const iy1 = cy + innerR * Math.sin(endRad);
  const ix2 = cx + innerR * Math.cos(startRad);
  const iy2 = cy + innerR * Math.sin(startRad);

  const largeArc = clampedSweep > 180 ? 1 : 0;
  return [
    `M ${x1.toFixed(2)} ${y1.toFixed(2)}`,
    `A ${outerR} ${outerR} 0 ${largeArc} 1 ${x2.toFixed(2)} ${y2.toFixed(2)}`,
    `L ${ix1.toFixed(2)} ${iy1.toFixed(2)}`,
    `A ${innerR} ${innerR} 0 ${largeArc} 0 ${ix2.toFixed(2)} ${iy2.toFixed(2)}`,
    "Z",
  ].join(" ");
}

function AnimatedSharePieChart({
  slices,
  hoveredMemberId,
  onHoverMember,
  progress,
}: {
  slices: MarketShareMember[];
  hoveredMemberId: string | null;
  onHoverMember: (id: string | null) => void;
  progress: number;
}) {
  const size = 188;
  const cx = size / 2;
  const cy = size / 2;
  const outerR = 76;
  const innerR = 45;

  const total = slices.reduce((s, item) => s + Math.max(0, item.finalPct), 0);
  const maxSweep = 360 * progress;

  let cursorDeg = 0;
  const geometry = slices.map((slice) => {
    const sliceDeg = total > 0 ? (slice.finalPct / total) * 360 : 0;
    const startDeg = cursorDeg;
    const endDeg = cursorDeg + sliceDeg;
    cursorDeg = endDeg;

    const visibleStart = Math.min(startDeg, maxSweep);
    const visibleEnd = Math.min(endDeg, maxSweep);
    const path =
      visibleEnd - visibleStart > 0.2
        ? describeArcSlice(cx, cy, outerR, innerR, visibleStart, visibleEnd)
        : "";
    return { slice, path };
  });

  const target = slices.find((s) => s.isTarget) ?? slices[0] ?? null;
  const focused = hoveredMemberId ? (slices.find((s) => s.id === hoveredMemberId) ?? target) : target;

  return (
    <div className="scp-chart-card scp-pie-card">
      <div className="scp-chart-head mono">
        <strong>FINAL MARKET SHARE</strong>
        <span>SETTLED SPLIT</span>
      </div>

      <div className="scp-pie-wrap">
        <svg
          viewBox={`0 0 ${size} ${size}`}
          className="scp-pie-svg"
          role="img"
          aria-label="Final market share pie chart"
        >
          {/* Subtle track ring */}
          <circle
            cx={cx}
            cy={cy}
            r={(outerR + innerR) / 2}
            fill="none"
            stroke="#EDF2F8"
            strokeWidth={outerR - innerR}
          />

          {geometry.map(({ slice, path }) => {
            if (!path) return null;
            const dimmed = hoveredMemberId !== null && hoveredMemberId !== slice.id;
            const emphasized = hoveredMemberId === slice.id;
            return (
              <path
                key={slice.id}
                d={path}
                fill={slice.color}
                stroke="#FFFFFF"
                strokeWidth={slices.length > 1 ? 1.8 : 0}
                opacity={dimmed ? 0.3 : 1}
                className={`scp-pie-slice ${emphasized ? "is-active" : ""}`}
                onPointerEnter={() => onHoverMember(slice.id)}
                onPointerLeave={() => onHoverMember(null)}
              >
                <title>{`${slice.label}: ${slice.finalPct}%`}</title>
              </path>
            );
          })}

          {focused ? (
            <g pointerEvents="none">
              <text
                x={cx}
                y={cy - 2}
                textAnchor="middle"
                fontSize="24"
                fontWeight="700"
                fill={focused.isTarget ? "#0B6E5B" : "#0A1322"}
                className="mono"
              >
                {focused.finalPct}%
              </text>
              <text
                x={cx}
                y={cy + 14}
                textAnchor="middle"
                fontSize="9"
                fontWeight="600"
                fill="#4F6075"
                className="mono"
              >
                {(focused.isTarget ? "LUMENFRAME" : focused.label.toUpperCase()).slice(0, 14)}
              </text>
            </g>
          ) : null}
        </svg>
      </div>
    </div>
  );
}

function ProfitStageCard({ tag, econ, accent }: { tag: string; econ: OfferEconomics; accent?: "pine" }) {
  return (
    <div className={`scp-profit-card ${accent === "pine" ? "is-after" : ""}`}>
      <div className="scp-profit-tag mono">{tag}</div>
      <div className="scp-profit-main mono">
        <strong className="scp-profit-val">
          {formatMoney(econ.expectedProfitPerAgentEur, econ.currency, 2)}
        </strong>
        <span>/ agent</span>
      </div>
      <div className="scp-profit-params mono">
        <span>
          <strong>{formatMoney(econ.pricePerImg, econ.currency, 3)}</strong>/img
        </span>
        <span>·</span>
        <span>
          {formatMoney(econ.packPriceEur, econ.currency, 2)} {MODEL_SHORT_LABELS[econ.billingMode]} (
          {econ.packImages} img)
        </span>
      </div>
      <div className="scp-profit-sub mono">
        <span>
          Net/sale <strong>{formatMoney(econ.netProfitPerSaleEur, econ.currency, 2)}</strong>
        </span>
        <span>·</span>
        <span>{econ.marginPct}% margin</span>
        <span>·</span>
        <span>{econ.sharePct}% share</span>
      </div>
    </div>
  );
}

export function SwarmCompletionPopup({
  summary,
  isMarket,
  isReplay,
  keenableContextLoading,
  keenableContextRivalsCount,
  activeSitePrice,
  activeSitePriceError,
  pricingDecision,
  pricingDecisionLoading,
  pricingDecisionError,
  pricingApplyResult,
  stopBusy,
  onDismiss,
  onStopRun,
  onTriggerAutoPricing,
}: SwarmCompletionPopupProps) {
  const [hoveredMemberId, setHoveredMemberId] = useState<string | null>(null);
  const [detailsOpen, setDetailsOpen] = useState<boolean>(false);

  const resetKey = `${summary.sourceKind}:${summary.timeline.length}:${summary.profit.after.packPriceEur.toFixed(2)}`;
  const animProgress = useRevealProgress(900, resetKey);

  const applied = pricingApplyResult ?? pricingDecision?.applied ?? null;
  const aiBusy = keenableContextLoading || pricingDecisionLoading;
  const liveSiteUrl = applied?.site_url ?? activeSitePrice?.site_url ?? null;
  const creemProductId =
    applied?.active_variant.creem_product_id ??
    activeSitePrice?.creem_active_product?.id ??
    activeSitePrice?.active_variant.creem_product_id ??
    null;

  const { profit } = summary;
  const profitUp = profit.profitPerAgentDeltaEur >= 0.005;
  const profitDown = profit.profitPerAgentDeltaEur <= -0.005;

  const badgeText = aiBusy
    ? keenableContextLoading
      ? "GATHERING COMPETITOR CONTEXT…"
      : "AI OPTIMIZING & SYNCING CREEM…"
    : applied
      ? `CREEM UPDATED LIVE (${applied.creem_action.toUpperCase()})`
      : pricingDecision?.decision.action === "keep"
        ? "OPTIMAL CREEM PRICE VERIFIED"
        : "CLEARING PRICE CONFIRMED";

  const topBullets = pricingDecision?.decision.reasoning.slice(0, 3) ?? [];
  const extraBullets = pricingDecision?.decision.reasoning.slice(3) ?? [];
  const hasExpandableDetails =
    extraBullets.length > 0 ||
    (pricingDecision?.decision.config_changes.length ?? 0) > 0 ||
    (pricingDecision?.tool_trace.length ?? 0) > 0;

  return (
    <div className="scp-backdrop" role="dialog" aria-modal="false" aria-label="Swarm optimization summary">
      <div className="scp-modal">
        {/* Compact Header */}
        <div className="scp-head">
          <div className="scp-head-left">
            <span className={`scp-status-pill mono ${aiBusy ? "is-syncing" : "is-live"}`}>
              {aiBusy ? <Spinner size="sm" /> : <span className="scp-dot" aria-hidden="true" />}
              {badgeText}
            </span>
            {pricingDecision ? (
              <span className="scp-meta-chip mono">
                {pricingDecision.decision.confidence.toUpperCase()} CONFIDENCE
              </span>
            ) : null}
            {keenableContextRivalsCount > 0 ? (
              <span className="scp-meta-chip mono">{keenableContextRivalsCount} RIVALS</span>
            ) : null}
          </div>

          <div className="scp-head-right mono">
            {isMarket && !isReplay && onTriggerAutoPricing ? (
              <button
                type="button"
                className="scp-ghost-btn mono"
                disabled={aiBusy}
                onClick={onTriggerAutoPricing}
              >
                {aiBusy ? "Syncing…" : "Re-run AI"}
              </button>
            ) : null}
            <button
              type="button"
              className="scp-close-btn"
              onClick={onDismiss}
              aria-label="Close optimization summary"
            >
              ×
            </button>
          </div>
        </div>

        <div className="scp-body">
          {/* 1. SHARED COLOR LEGEND + TWO ANIMATED GRAPHS SIDE BY SIDE */}
          <fieldset className="scp-legend mono" aria-label="Search participants">
            {summary.members.map((m) => {
              const isHovered = hoveredMemberId === m.id;
              return (
                <button
                  key={m.id}
                  type="button"
                  className={`scp-legend-item ${m.isTarget ? "is-target" : ""} ${isHovered ? "is-hovered" : ""}`}
                  onPointerEnter={() => setHoveredMemberId(m.id)}
                  onPointerLeave={() => setHoveredMemberId(null)}
                >
                  <span className="scp-swatch" style={{ background: m.color }} />
                  <span className="scp-legend-name">{m.label}</span>
                  <strong className="scp-legend-pct">{m.finalPct}%</strong>
                  {m.deltaPp !== 0 ? (
                    <span className={`scp-legend-delta ${m.deltaPp > 0 ? "is-up" : "is-down"}`}>
                      ({formatSignedInt(m.deltaPp, "pp")})
                    </span>
                  ) : null}
                </button>
              );
            })}
          </fieldset>

          <div className="scp-charts-grid">
            <AnimatedShareLineChart
              members={summary.members}
              timeline={summary.timeline}
              hoveredMemberId={hoveredMemberId}
              onHoverMember={setHoveredMemberId}
              progress={animProgress}
            />
            <AnimatedSharePieChart
              slices={summary.finalSlices}
              hoveredMemberId={hoveredMemberId}
              onHoverMember={setHoveredMemberId}
              progress={animProgress}
            />
          </div>

          {/* 2. PROFIT CHANGE: BEFORE -> AFTER OPTIMIZATION */}
          <div className="scp-profit-section">
            <div className="scp-profit-grid">
              <ProfitStageCard tag="BEFORE OPTIMIZATION" econ={profit.before} />

              <div className="scp-delta-bridge mono" role="status" aria-label="Profit change">
                <span className="scp-arrow" aria-hidden="true">
                  →
                </span>
                <strong
                  className={`scp-delta-val ${profitUp ? "is-up" : profitDown ? "is-down" : "is-flat"}`}
                >
                  {Math.abs(profit.profitPerAgentDeltaEur) < 0.005
                    ? "Optimal kept"
                    : `${formatSignedMoney(profit.profitPerAgentDeltaEur, profit.after.currency, 2)}/ag`}
                </strong>
                {profit.profitPerAgentDeltaPct !== null &&
                Math.abs(profit.profitPerAgentDeltaEur) >= 0.005 ? (
                  <span className={`scp-delta-sub ${profitUp ? "is-up" : "is-down"}`}>
                    {formatSignedInt(profit.profitPerAgentDeltaPct, "%")} profit
                  </span>
                ) : profit.shareDeltaPp !== 0 ? (
                  <span className={`scp-delta-sub ${profit.shareDeltaPp > 0 ? "is-up" : "is-down"}`}>
                    {formatSignedInt(profit.shareDeltaPp, "pp")} share
                  </span>
                ) : (
                  <span className="scp-delta-sub">0 change</span>
                )}
              </div>

              <ProfitStageCard
                tag={applied ? "AFTER · LIVE ON CREEM" : "AFTER OPTIMIZATION"}
                econ={profit.after}
                accent="pine"
              />
            </div>

            <div className="scp-creem-strip mono">
              <span>Cost floor {formatMoney(profit.unitCostEur, "EUR", 3)}/img + Creem 3.9% + 40¢</span>
              <span className="scp-creem-right">
                {creemProductId ? (
                  <>
                    Creem: <strong>{creemProductId}</strong>
                    {applied ? ` (${applied.creem_action})` : ""}
                  </>
                ) : (
                  <span>Creem test-mode sync</span>
                )}
                {liveSiteUrl ? (
                  <>
                    {" · "}
                    <a href={`${liveSiteUrl}/pricing`} target="_blank" rel="noreferrer" className="scp-link">
                      Verify on LumenFrame ↗
                    </a>
                  </>
                ) : null}
              </span>
            </div>
          </div>

          {/* 3. CONDENSED AI EXECUTIVE OVERVIEW */}
          <div className="scp-ai-box">
            {pricingDecisionError ? (
              <div className="scp-error mono">Pricing agent error: {pricingDecisionError}</div>
            ) : activeSitePriceError && !pricingDecision ? (
              <div className="scp-error mono">Creem hook error: {activeSitePriceError}</div>
            ) : null}

            {pricingDecision ? (
              <>
                <p className="scp-ai-summary">{pricingDecision.decision.summary}</p>
                {topBullets.length > 0 ? (
                  <ul className="scp-ai-bullets">
                    {topBullets.map((b) => (
                      <li key={b}>{b}</li>
                    ))}
                  </ul>
                ) : null}

                {hasExpandableDetails ? (
                  <div className="scp-details-wrap">
                    <button
                      type="button"
                      className="scp-details-toggle mono"
                      aria-expanded={detailsOpen}
                      onClick={() => setDetailsOpen((v) => !v)}
                    >
                      {detailsOpen ? "Hide details & Creem trace ▴" : "Details & Creem hook trace ▾"}
                      <span className="scp-model-note">
                        {pricingDecision.model_used} ·{" "}
                        {pricingDecision.tokens_in + pricingDecision.tokens_out} tok
                      </span>
                    </button>

                    {detailsOpen ? (
                      <div className="scp-details-drawer">
                        {extraBullets.length > 0 ? (
                          <ul className="scp-ai-bullets">
                            {extraBullets.map((b) => (
                              <li key={b}>{b}</li>
                            ))}
                          </ul>
                        ) : null}

                        {pricingDecision.decision.config_changes.length > 0 ? (
                          <div className="scp-changes mono">
                            {pricingDecision.decision.config_changes.map((chg) => (
                              <div key={`${chg.field}_${chg.from}_${chg.to}`} className="scp-change-row">
                                <strong>{chg.field}</strong>
                                <span>
                                  {chg.from} → <strong>{chg.to}</strong>
                                </span>
                                <span className="scp-change-reason">{chg.reason}</span>
                              </div>
                            ))}
                          </div>
                        ) : null}

                        {pricingDecision.tool_trace.length > 0 ? (
                          <div className="scp-trace mono">
                            {pricingDecision.tool_trace.map((step) => (
                              <div key={`${step.step}_${step.tool}`} className="scp-trace-row">
                                <span className={step.status === "ok" ? "pa-step-ok" : "pa-step-err"}>
                                  #{step.step} {step.tool}
                                </span>
                                <span>{step.summary}</span>
                              </div>
                            ))}
                          </div>
                        ) : null}
                      </div>
                    ) : null}
                  </div>
                ) : null}
              </>
            ) : aiBusy ? (
              <div className="scp-ai-loading mono">
                <Spinner size="sm" />
                <span>
                  {keenableContextLoading
                    ? "Enriching competitor pricing via Keenable before DeepSeek decides…"
                    : "DeepSeek on Verda is verifying margin & pushing the winning price to Creem…"}
                </span>
              </div>
            ) : (
              <p className="scp-ai-summary scp-ai-muted">
                {isReplay
                  ? "Recorded swarm replay reached its clearing price. Inspect the trajectory above or scroll down for individual buyer traces."
                  : isMarket
                    ? "Swarm optimization settled. Trigger Re-run AI above to re-evaluate against live Creem products."
                    : "Simulated market optimization converged on the profit-maximizing clearing price above your cost floor."}
              </p>
            )}
          </div>
        </div>

        {/* Footer Actions */}
        <div className="scp-foot mono">
          <button
            type="button"
            className="scp-inspect-link mono"
            onClick={() => {
              onDismiss();
              if (typeof document !== "undefined") {
                document.getElementById("telemetry")?.scrollIntoView({ behavior: "smooth" });
              }
            }}
          >
            Inspect full breakdown ↓
          </button>
          <div className="scp-foot-actions">
            <button type="button" className="scp-ghost-btn mono" onClick={onDismiss}>
              View price map
            </button>
            {!isReplay ? (
              <button type="button" className="cp-rerun-btn mono" disabled={stopBusy} onClick={onStopRun}>
                {stopBusy ? "Stopping…" : "Stop run"}
              </button>
            ) : null}
          </div>
        </div>
      </div>
    </div>
  );
}
