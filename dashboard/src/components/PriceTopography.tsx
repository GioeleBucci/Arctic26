import { useEffect, useRef } from "react";
import {
  BILLING_BANDS,
  type EpochSnapshot,
  evaluateField,
  formatMoney,
  type MapPin,
  nxToPriceCents,
  nyToBand,
} from "../data/benchmarkData.ts";

interface PriceTopographyProps {
  snapshot: EpochSnapshot;
  lockedCoord: { nx: number; ny: number };
  hoverCoord: { nx: number; ny: number } | null;
  selectedPin: MapPin | null;
  probing: boolean;
  onHoverCoord: (coord: { nx: number; ny: number } | null) => void;
  onLockCoord: (coord: { nx: number; ny: number }, pin: MapPin | null) => void;
}

const SVG_W = 1000;
const SVG_H = 740;

/**
 * Interactive Atkinson 1-bit error-diffusion dithered price-space equilibrium map.
 * Stipple density encodes agent willingness to pay across Price (X) x Billing Model (Y).
 */
export function PriceTopography({
  snapshot,
  lockedCoord,
  hoverCoord,
  selectedPin,
  probing,
  onHoverCoord,
  onLockCoord,
}: PriceTopographyProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const w = 500;
    const h = 370;
    canvas.width = w;
    canvas.height = h;

    const lum = new Float32Array(w * h);

    for (let y = 0; y < h; y++) {
      const ny = y / h;
      for (let x = 0; x < w; x++) {
        const nx = x / w;
        const val = evaluateField(nx, ny, snapshot.peaks);
        // Subtle crisp topographic iso-contour rings at 25% / 50% / 75% intervals
        const contour = Math.abs(((val * 5.4) % 1) - 0.5) < 0.042 ? -0.15 : 0;
        lum[y * w + x] = Math.max(0.06, Math.min(0.99, 0.975 - val * 0.72 + contour));
      }
    }

    const img = ctx.createImageData(w, h);
    const data = img.data;

    // Glacial fjord-cobalt ink (#16346E) on crisp snow white (#FFFFFF)
    const inkR = 22;
    const inkG = 52;
    const inkB = 110;

    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = y * w + x;
        const oldVal = lum[i] ?? 1;
        const newVal = oldVal < 0.54 ? 0 : 1;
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

        // Atkinson error diffusion (6/8 distributed to preserve crisp snow highlights)
        if (x + 1 < w) lum[i + 1] = (lum[i + 1] ?? 1) + err;
        if (x + 2 < w) lum[i + 2] = (lum[i + 2] ?? 1) + err;
        if (y + 1 < h) {
          if (x > 0) lum[i + w - 1] = (lum[i + w - 1] ?? 1) + err;
          lum[i + w] = (lum[i + w] ?? 1) + err;
          if (x + 1 < w) lum[i + w + 1] = (lum[i + w + 1] ?? 1) + err;
        }
        if (y + 2 < h) {
          lum[i + 2 * w] = (lum[i + 2 * w] ?? 1) + err;
        }
      }
    }

    ctx.putImageData(img, 0, 0);
  }, [snapshot]);

  function pointerToNormalized(clientX: number, clientY: number): { nx: number; ny: number } | null {
    const el = containerRef.current;
    if (!el) return null;
    const rect = el.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return null;
    const nx = Math.max(0.02, Math.min(0.98, (clientX - rect.left) / rect.width));
    const ny = Math.max(0.03, Math.min(0.97, (clientY - rect.top) / rect.height));
    return { nx, ny };
  }

  function handleCanvasClick(e: React.MouseEvent<HTMLButtonElement>) {
    const coord = pointerToNormalized(e.clientX, e.clientY);
    if (!coord) return;
    onLockCoord(coord, null);
  }

  function handlePointerMove(e: React.MouseEvent<HTMLButtonElement>) {
    const coord = pointerToNormalized(e.clientX, e.clientY);
    if (coord) onHoverCoord(coord);
  }

  const activeX = lockedCoord.nx * SVG_W;
  const activeY = lockedCoord.ny * SVG_H;
  const activePriceCents = selectedPin ? selectedPin.priceCents : nxToPriceCents(lockedCoord.nx);
  const activeBand = nyToBand(lockedCoord.ny);
  const activeWinPct = selectedPin
    ? selectedPin.winRatePct
    : Math.round(evaluateField(lockedCoord.nx, lockedCoord.ny, snapshot.peaks) * 860) / 10;

  return (
    <div ref={containerRef} className="topo-stage">
      <canvas ref={canvasRef} className="topo-canvas" />

      {/* Full-surface interactive probe plane */}
      <button
        type="button"
        className="topo-hitplane"
        aria-label="Click any coordinate on the price-space equilibrium map to inspect conversion"
        onMouseMove={handlePointerMove}
        onMouseLeave={() => onHoverCoord(null)}
        onClick={handleCanvasClick}
      />

      {/* Crisp Vector Coordinate Grid & Reticle Layer */}
      <svg
        className="topo-svg"
        viewBox={`0 0 ${SVG_W} ${SVG_H}`}
        preserveAspectRatio="none"
        aria-hidden="true"
      >
        {/* Coordinate Hairlines */}
        <g stroke="#0A1322" strokeOpacity="0.12" strokeWidth="1">
          <line x1="0" y1={SVG_H * 0.25} x2={SVG_W} y2={SVG_H * 0.25} />
          <line x1="0" y1={SVG_H * 0.5} x2={SVG_W} y2={SVG_H * 0.5} />
          <line x1="0" y1={SVG_H * 0.75} x2={SVG_W} y2={SVG_H * 0.75} />
          {[5, 10, 15, 20].map((eur) => {
            const x = ((eur - 1) / 24) * SVG_W;
            return <line key={eur} x1={x} y1="0" x2={x} y2={SVG_H} />;
          })}
        </g>

        {/* Faint Hover Ghost Crosshair */}
        {hoverCoord ? (
          <g stroke="#0A1322" strokeOpacity="0.28" strokeWidth="1" strokeDasharray="3 3">
            <line x1={hoverCoord.nx * SVG_W} y1="0" x2={hoverCoord.nx * SVG_W} y2={SVG_H} />
            <line x1="0" y1={hoverCoord.ny * SVG_H} x2={SVG_W} y2={hoverCoord.ny * SVG_H} />
          </g>
        ) : null}

        {/* Surgical Locked Crosshair */}
        <g>
          <line
            x1={activeX}
            y1="0"
            x2={activeX}
            y2={SVG_H}
            stroke={
              selectedPin?.kind === "competitor" || selectedPin?.kind === "deadzone" ? "#C93A2B" : "#1D4ED8"
            }
            strokeWidth="1.4"
            strokeDasharray="5 4"
          />
          <line
            x1="0"
            y1={activeY}
            x2={SVG_W}
            y2={activeY}
            stroke={
              selectedPin?.kind === "competitor" || selectedPin?.kind === "deadzone" ? "#C93A2B" : "#1D4ED8"
            }
            strokeWidth="1.4"
            strokeDasharray="5 4"
          />
          <circle
            cx={activeX}
            cy={activeY}
            r={probing ? 28 : 20}
            fill="none"
            stroke={
              selectedPin?.kind === "competitor" || selectedPin?.kind === "deadzone" ? "#C93A2B" : "#1D4ED8"
            }
            strokeWidth="1.8"
          />
          <circle
            cx={activeX}
            cy={activeY}
            r="4.5"
            fill={
              selectedPin?.kind === "competitor" || selectedPin?.kind === "deadzone" ? "#C93A2B" : "#1D4ED8"
            }
          />
        </g>
      </svg>

      {/* Y-Axis Billing Model Labels (DOM for razor-sharp unstretched text) */}
      <div className="y-labels mono">
        {BILLING_BANDS.map((b, idx) => (
          <div key={b.model} className="y-tag" style={{ top: `${idx * 25 + 2.5}%` }}>
            {b.label}
          </div>
        ))}
      </div>

      {/* X-Axis Price Ticks */}
      <div className="x-labels mono">
        {[5, 10, 15, 20].map((eur) => (
          <div key={eur} className="x-tag" style={{ left: `${((eur - 1) / 24) * 100}%` }}>
            €{eur}
          </div>
        ))}
      </div>

      {/* Interactive Competitor & Variant Pins */}
      {snapshot.pins.map((pin) => {
        const isSelected = selectedPin?.id === pin.id;
        const isRival = pin.kind === "competitor";
        const isOptimal = pin.kind === "optimal";
        const isDead = pin.kind === "deadzone";
        const placeLeft = pin.nx > 0.62;

        return (
          <button
            key={pin.id}
            type="button"
            className={`map-pin ${pin.kind} ${isSelected ? "selected" : ""} ${placeLeft ? "flip-left" : ""}`}
            style={{ left: `${pin.nx * 100}%`, top: `${pin.ny * 100}%` }}
            onClick={(e) => {
              e.stopPropagation();
              onLockCoord({ nx: pin.nx, ny: pin.ny }, pin);
            }}
          >
            <span className="pin-dot" />
            <span className="pin-card mono">
              <span className="pin-kicker">
                {isOptimal ? "● " : isRival ? "▲ " : isDead ? "× " : "◆ "}
                {pin.sublabel}
              </span>
              <span className="pin-main">{pin.label}</span>
            </span>
          </button>
        );
      })}

      {/* Floating Custom Coordinate Tag when user clicks open terrain */}
      {!selectedPin ? (
        <div
          className={`free-callout mono ${lockedCoord.nx > 0.64 ? "flip-left" : ""}`}
          style={{ left: `${lockedCoord.nx * 100}%`, top: `${lockedCoord.ny * 100}%` }}
        >
          <span className="fc-kicker">CUSTOM COORDINATE · INTERPOLATED</span>
          <span className="fc-val">
            {formatMoney(activePriceCents)} {activeBand?.label} · {activeWinPct.toFixed(1)}% est.
          </span>
        </div>
      ) : null}
    </div>
  );
}
