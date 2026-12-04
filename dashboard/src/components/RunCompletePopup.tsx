import { useEffect, useRef, useState } from "react";
import type { OfferPosition } from "../data/marketField.ts";
import { formatPerUnit, formatUnitPrice, PRODUCT_NAME, PRODUCT_NAME_UPPER, UNIT } from "../data/product.ts";
import type { RivalInsight } from "../data/rivalInsights.ts";

interface RunCompletePopupProps {
  startPricePerImg: number;
  finalOffer: OfferPosition;
  marketCutPct: number;
  /** Rivals around the edge with their own herds; click one to see why agents chose it. */
  rivals: RivalInsight[];
  siteUrl: string;
  isReplay: boolean;
  runHourly: boolean;
  onToggleHourly: (on: boolean) => void;
  onNewRun: () => void;
  onDismiss: () => void;
}

/** The price ramps while the herd pulls in; "price calibrated" lands right after. */
const RAMP_DELAY_MS = 250;
const RAMP_MS = 1500;
const CALIBRATED_AT_MS = RAMP_DELAY_MS + RAMP_MS + 150;

const W = 320;
const H = 180;
const CW = 96;
const CH = 54;
/** Height over width of the 16:9 stage: herd offsets use it so clusters stay round. */
const ASPECT = H / W;
const HERD_SIZE = 110;

interface HerdSpot {
  sx: number;
  sy: number;
  tx: number;
  ty: number;
  delay: number;
  phase: number;
}

function seeded(i: number, k: number): number {
  const v = Math.sin(i * 12.9898 + k * 78.233) * 43758.5453;
  return v - Math.floor(v);
}

interface HerdTarget {
  x: number;
  y: number;
  sharePct: number;
}

/**
 * Herd spots start on the edges. LumenFrame's share settles in a ring around the centre; each rival's
 * share settles in a small cluster around its icon.
 */
function makeHerd(rivals: HerdTarget[]): HerdSpot[] {
  const rivalSpots = rivals.flatMap((r) =>
    Array.from({ length: Math.max(3, Math.round((r.sharePct / 100) * HERD_SIZE)) }, () => r),
  );
  return Array.from({ length: HERD_SIZE }, (_, i) => {
    const rival = rivalSpots[i];
    const edge = Math.floor(seeded(i, 1) * 4);
    const along = seeded(i, 2);
    const [sx, sy] =
      edge === 0 ? [along, -0.08] : edge === 1 ? [1.08, along] : edge === 2 ? [along, 1.08] : [-0.08, along];
    const angle = seeded(i, 3) * Math.PI * 2;
    const straggler = seeded(i, 4) < 0.14;
    // Heights are the unit: 0.3 to 0.44 sits just outside the clear core, around the loop.
    const radius = straggler ? 0.5 + seeded(i, 5) * 0.14 : 0.3 + seeded(i, 5) ** 1.4 * 0.14;
    const near = 0.04 + seeded(i, 8) * 0.07;
    return {
      sx,
      sy,
      tx: rival ? rival.x + Math.cos(angle) * near * ASPECT : 0.5 + Math.cos(angle) * radius * ASPECT,
      ty: rival ? rival.y + Math.sin(angle) * near : 0.5 + Math.sin(angle) * radius,
      delay: seeded(i, 6) * 0.45,
      phase: seeded(i, 7) * Math.PI * 2,
    };
  });
}

/** Dithered herd that pulls in from every edge and keeps breathing around LumenFrame. */
function HerdConvergence({ rivals }: { rivals: HerdTarget[] }) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const rivalsKey = rivals.map((r) => `${r.x.toFixed(3)}:${r.y.toFixed(3)}:${r.sharePct}`).join("|");

  // biome-ignore lint/correctness/useExhaustiveDependencies: keyed on rival positions and shares
  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    canvas.width = W;
    canvas.height = H;
    const herd = makeHerd(rivals);
    const coarse = new Float32Array(CW * CH);
    const lum = new Float32Array(W * H);
    const img = ctx.createImageData(W, H);
    const data = img.data;
    const start = performance.now();
    let raf = 0;

    const frame = (now: number) => {
      const t = now - start;
      coarse.fill(0);
      for (const spot of herd) {
        const raw = (t - RAMP_DELAY_MS) / RAMP_MS - spot.delay;
        const local = Math.min(1, Math.max(0, raw / (1 - spot.delay)));
        const ease = 1 - (1 - local) ** 3;
        const x = spot.sx + (spot.tx - spot.sx) * ease + Math.sin(t * 0.0011 + spot.phase) * 0.012 * local;
        const y = spot.sy + (spot.ty - spot.sy) * ease + Math.cos(t * 0.0009 + spot.phase) * 0.018 * local;
        const gx = x * (CW - 1);
        const gy = y * (CH - 1);
        for (let cy = Math.max(0, Math.floor(gy - 5)); cy <= Math.min(CH - 1, Math.ceil(gy + 5)); cy++) {
          const dy = (cy - gy) / 2.6;
          for (let cx = Math.max(0, Math.floor(gx - 6)); cx <= Math.min(CW - 1, Math.ceil(gx + 6)); cx++) {
            const dx = (cx - gx) / 3.2;
            const d2 = dx * dx + dy * dy;
            if (d2 < 3.2) coarse[cy * CW + cx] = (coarse[cy * CW + cx] ?? 0) + Math.exp(-d2 * 1.1) * 0.14;
          }
        }
      }

      for (let y = 0; y < H; y++) {
        const ny = y / H;
        const gy = ny * (CH - 1);
        const y0 = Math.floor(gy);
        const y1 = Math.min(CH - 1, y0 + 1);
        const fy = gy - y0;
        for (let x = 0; x < W; x++) {
          const nx = x / W;
          const gx = nx * (CW - 1);
          const x0 = Math.floor(gx);
          const x1 = Math.min(CW - 1, x0 + 1);
          const fx = gx - x0;
          const c =
            ((coarse[y0 * CW + x0] ?? 0) * (1 - fx) + (coarse[y0 * CW + x1] ?? 0) * fx) * (1 - fy) +
            ((coarse[y1 * CW + x0] ?? 0) * (1 - fx) + (coarse[y1 * CW + x1] ?? 0) * fx) * fy;
          const d = 1 - Math.exp(-c * 1.3);
          const contour = Math.abs(d - 0.3) < 0.02 || Math.abs(d - 0.6) < 0.022 ? -0.3 : 0;
          // Keep the core clear so LumenFrame and the price read cleanly.
          const ex = (nx - 0.5) / 0.15;
          const ey = (ny - 0.5) / 0.22;
          const core = Math.exp(-(ex * ex + ey * ey) * 1.6);
          lum[y * W + x] = Math.min(1, 0.99 - d * 0.7 + contour + core * 0.9);
        }
      }

      for (let y = 0; y < H; y++) {
        for (let x = 0; x < W; x++) {
          const i = y * W + x;
          const old = lum[i] ?? 1;
          const ink = old < 0.55;
          const err = (old - (ink ? 0 : 1)) / 8;
          const p = i * 4;
          data[p] = ink ? 15 : 255;
          data[p + 1] = ink ? 28 : 255;
          data[p + 2] = ink ? 52 : 255;
          data[p + 3] = 255;
          if (x + 1 < W) lum[i + 1] = (lum[i + 1] ?? 1) + err;
          if (x + 2 < W) lum[i + 2] = (lum[i + 2] ?? 1) + err;
          if (y + 1 < H) {
            if (x > 0) lum[i + W - 1] = (lum[i + W - 1] ?? 1) + err;
            lum[i + W] = (lum[i + W] ?? 1) + err;
            if (x + 1 < W) lum[i + W + 1] = (lum[i + W + 1] ?? 1) + err;
          }
          if (y + 2 < H) lum[i + 2 * W] = (lum[i + 2 * W] ?? 1) + err;
        }
      }
      ctx.putImageData(img, 0, 0);
      raf = window.requestAnimationFrame(frame);
    };
    raf = window.requestAnimationFrame(frame);
    return () => window.cancelAnimationFrame(raf);
  }, [rivalsKey]);

  return <canvas ref={canvasRef} className="rcp-herd" />;
}

function useRampedPrice(from: number, to: number): number {
  const [value, setValue] = useState(from);
  useEffect(() => {
    let raf = 0;
    const start = performance.now() + RAMP_DELAY_MS;
    const tick = (now: number) => {
      const t = Math.min(1, Math.max(0, (now - start) / RAMP_MS));
      setValue(from + (to - from) * (1 - (1 - t) ** 3));
      if (t < 1) raf = window.requestAnimationFrame(tick);
    };
    raf = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(raf);
  }, [from, to]);
  return value;
}

/** Rivals sit on a wide ring near the stage edge, fully inside it, so LumenFrame owns the centre. */
function rivalPosition(i: number, n: number): { x: number; y: number } {
  const angle = -Math.PI * 0.82 + (i / Math.max(1, n)) * Math.PI * 2;
  return { x: 0.5 + Math.cos(angle) * 0.42, y: 0.5 + Math.sin(angle) * 0.37 };
}

function factDate(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "" : d.toLocaleDateString(undefined, { day: "numeric", month: "short" });
}

/** The next top of the hour, when the hourly cron starts the next calibration run. */
function nextCalibrationLabel(now = new Date()): string {
  const next = new Date(now);
  next.setMinutes(0, 0, 0);
  next.setHours(next.getHours() + 1);
  return next.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
}

export function RunCompletePopup({
  startPricePerImg,
  finalOffer,
  marketCutPct,
  rivals,
  siteUrl,
  isReplay,
  runHourly,
  onToggleHourly,
  onNewRun,
  onDismiss,
}: RunCompletePopupProps) {
  const price = useRampedPrice(startPricePerImg, finalOffer.pricePerImg);
  const pricingUrl = `${siteUrl.replace(/\/+$/, "")}/pricing`;
  const [pickedId, setPickedId] = useState<string | null>(null);
  const placed = rivals.map((r, i) => ({ ...r, ...rivalPosition(i, rivals.length) }));
  const picked = placed.find((r) => r.id === pickedId) ?? null;

  return (
    <div className="rcp-backdrop" role="dialog" aria-modal="true" aria-label="Price calibrated">
      <div className="rcp">
        <header className="rcp-head mono">
          <span className="rcp-brand">
            <img src="/calibre-icon.png" alt="" width={18} height={18} />
            CALIBRE SIMULATION
          </span>
          <button type="button" className="rcp-close" onClick={onDismiss} aria-label="Close">
            ×
          </button>
        </header>

        <div className="rcp-stage">
          <HerdConvergence rivals={placed.map((r) => ({ x: r.x, y: r.y, sharePct: r.sharePct }))} />

          {placed.length > 0 ? (
            <span className="rcp-keenable mono">
              <img src="/logos/keenable-mark.png" alt="" width={13} height={13} />
              POWERED BY KEENABLE
            </span>
          ) : null}

          {placed.map((r) => (
            <button
              key={r.id}
              type="button"
              className={`rcp-rival ${pickedId === r.id ? "is-picked" : ""}`}
              style={{ left: `${r.x * 100}%`, top: `${r.y * 100}%` }}
              onClick={() => setPickedId((prev) => (prev === r.id ? null : r.id))}
              aria-pressed={pickedId === r.id}
              aria-label={`Why agents chose ${r.name}`}
            >
              <span className="rcp-rival-icon">
                {r.logoSrc ? <img src={r.logoSrc} alt="" /> : <span>{r.name.slice(0, 1)}</span>}
              </span>
              <span className="rcp-rival-tag mono">
                {formatUnitPrice(r.pricePerImg)} · {r.sharePct}%
              </span>
            </button>
          ))}

          {picked ? (
            <aside
              className={`rcp-why ${picked.x < 0.5 ? "is-left" : "is-right"} ${picked.y < 0.5 ? "is-top" : "is-bottom"}`}
              aria-label={`Why agents chose ${picked.name}`}
            >
              <header className="rcp-why-head mono">
                <span>WHY AGENTS CHOSE</span>
                <button
                  type="button"
                  className="rcp-why-close"
                  onClick={() => setPickedId(null)}
                  aria-label="Close"
                >
                  ×
                </button>
              </header>
              <strong className="rcp-why-name">
                {picked.name} · {formatPerUnit(picked.pricePerImg)}
              </strong>
              <span className="rcp-why-sub mono">{picked.sharePct}% of agents</span>
              {picked.facts.length > 0 ? (
                <ul className="rcp-why-facts">
                  {picked.facts.map((f) => (
                    <li key={`${f.kind}:${f.observedAt}:${f.title}`}>
                      <span className={`rcp-fact-kind mono kind-${f.kind}`}>{f.label}</span>
                      <span className="rcp-fact-text">
                        {f.url ? (
                          <a href={f.url} target="_blank" rel="noreferrer">
                            {f.title}
                          </a>
                        ) : (
                          f.title
                        )}
                        <em className="rcp-fact-date mono">{factDate(f.observedAt)}</em>
                      </span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="rcp-why-empty mono">No market events on record for this rival yet.</p>
              )}
              {picked.reasons.length > 0 ? (
                <ul className="rcp-why-reasons mono">
                  {picked.reasons.map((reason) => (
                    <li key={reason}>{reason}</li>
                  ))}
                </ul>
              ) : null}
              <span className="rcp-why-src mono">
                <img src="/logos/keenable-mark.png" alt="" width={12} height={12} />
                Market insights from Keenable
              </span>
            </aside>
          ) : null}

          <svg
            className={`rcp-orbit ${runHourly ? "is-hourly" : ""}`}
            viewBox="0 0 200 200"
            aria-hidden="true"
          >
            <defs>
              <marker
                id="rcp-orbit-head"
                viewBox="0 0 10 10"
                refX="5"
                refY="5"
                markerWidth="6"
                markerHeight="6"
                orient="auto"
              >
                <path d="M0 0 L10 5 L0 10 Z" fill="currentColor" />
              </marker>
            </defs>
            {/* An almost-closed loop with an arrowhead: the price keeps being recalibrated. */}
            <path
              className="rcp-orbit-path"
              d="M 100 12 A 88 88 0 1 1 82 13.8"
              markerEnd="url(#rcp-orbit-head)"
            />
          </svg>

          <div className="rcp-center">
            <a
              className="rcp-site-tile"
              href={pricingUrl}
              target="_blank"
              rel="noreferrer"
              title={`Open ${PRODUCT_NAME}'s pricing page`}
            >
              <span className="rcp-site-mark" aria-hidden="true" />
              <span className="rcp-site-name mono">{PRODUCT_NAME_UPPER} ↗</span>
            </a>
            <div className="rcp-price-row">
              <strong className="rcp-price-v">{formatUnitPrice(price)}</strong>
              <span className="rcp-share mono" title={`Share of buyer agents that chose ${PRODUCT_NAME}`}>
                {marketCutPct}%
              </span>
            </div>
            <span className="rcp-price-unit mono">
              per {UNIT.singular} · {finalOffer.packImages} {UNIT.singular} pack
            </span>
            <span className="rcp-calibrated mono" style={{ animationDelay: `${CALIBRATED_AT_MS}ms` }}>
              ✓ PRICE CALIBRATED
            </span>
          </div>
        </div>

        <footer className="rcp-actions mono">
          {!isReplay ? (
            <label className={`rcp-hourly ${runHourly ? "is-on" : ""}`}>
              <input type="checkbox" checked={runHourly} onChange={(e) => onToggleHourly(e.target.checked)} />
              <span className="rcp-switch" aria-hidden="true" />
              <span className="rcp-hourly-text">
                <strong>Recalibrate hourly</strong>
                <em>
                  {runHourly
                    ? `A new swarm runs every hour · next at ${nextCalibrationLabel()}`
                    : "Run a fresh swarm every hour to keep the price calibrated"}
                </em>
              </span>
            </label>
          ) : (
            <span className="rcp-replay-note">Replay of a past calibration</span>
          )}
          {!isReplay ? (
            <button type="button" className="rcp-new" onClick={onNewRun}>
              Start new run →
            </button>
          ) : null}
        </footer>
      </div>
    </div>
  );
}
