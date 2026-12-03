import { useCallback, useEffect, useRef, useState } from "react";
import {
  AGENT_SEEDS,
  type CompetitorSpec,
  decideAgentChoice,
  formatOfferHeadline,
  getCompetitorAtDay,
  type MapScaleConfig,
  type OfferPosition,
} from "../data/marketField.ts";
import type { CreemCurvePoint } from "../data/swarmClient.ts";

interface DynamicDitherMapProps {
  day: number;
  offer: OfferPosition;
  competitors: CompetitorSpec[];
  scale: MapScaleConfig;
  showHistoryTrails: boolean;
  curvePoints: CreemCurvePoint[];
  activePointId: string | null;
  onSelectCurveIndex: (index: number) => void;
  onResetAll: () => void;
  canReset: boolean;
}

interface Viewport {
  centerPrice: number;
  centerPack: number;
  spanPrice: number;
  spanPack: number;
}

interface LiveParticle {
  id: number;
  price: number;
  pack: number;
  vPrice: number;
  vPack: number;
  prevPrice: number;
  prevPack: number;
  chosen: string;
}

const COARSE_W = 84;
const COARSE_H = 56;
const DITHER_W = 360;
const DITHER_H = 240;

function FallbackMark({ id }: { id: string }) {
  if (id === "cmp_pixelforge") {
    return (
      <svg width="24" height="24" viewBox="0 0 24 24" fill="none" aria-hidden="true">
        <rect x="3" y="3" width="8" height="8" fill="#0A1322" />
        <rect x="13" y="3" width="8" height="8" stroke="#0A1322" strokeWidth="1.8" />
        <rect x="3" y="13" width="8" height="8" stroke="#0A1322" strokeWidth="1.8" />
        <rect x="13" y="13" width="8" height="8" fill="#0A1322" />
        <rect x="15.5" y="15.5" width="3" height="3" fill="#FFFFFF" />
      </svg>
    );
  }
  if (id === "cmp_imagina") {
    return (
      <svg width="24" height="24" viewBox="0 0 24 24" fill="none" aria-hidden="true">
        <circle cx="12" cy="12" r="9" stroke="#0A1322" strokeWidth="1.8" />
        <path d="M12 3L15.2 12L12 21L8.8 12L12 3Z" fill="#0A1322" />
        <circle cx="12" cy="12" r="2.2" fill="#FFFFFF" />
      </svg>
    );
  }
  return (
    <svg width="24" height="24" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <polygon points="12,2.5 21,7.5 21,16.5 12,21.5 3,16.5 3,7.5" stroke="#0A1322" strokeWidth="1.8" />
      <line x1="12" y1="2.5" x2="12" y2="21.5" stroke="#0A1322" strokeWidth="1.4" />
      <line x1="3" y1="7.5" x2="21" y2="16.5" stroke="#0A1322" strokeWidth="1.4" />
      <line x1="21" y1="7.5" x2="3" y2="16.5" stroke="#0A1322" strokeWidth="1.4" />
    </svg>
  );
}

/**
 * Constantly active monochrome Atkinson 1-bit dithered live-herding topography map.
 * Supports both the live market/ dataset (with pre-loaded brand logos) and Mock mode.
 */
export function DynamicDitherMap({
  day,
  offer,
  competitors,
  scale,
  showHistoryTrails,
  curvePoints,
  activePointId,
  onSelectCurveIndex,
  onResetAll,
  canReset,
}: DynamicDitherMapProps) {
  const heatmapCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const swarmCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);

  const defaultViewForScale = useCallback(
    (sc: MapScaleConfig): Viewport => ({
      centerPrice: sc.defaultCenterPrice,
      centerPack: 235,
      spanPrice: sc.defaultSpanPrice,
      spanPack: 465,
    }),
    [],
  );

  const [view, setView] = useState<Viewport>(() => defaultViewForScale(scale));
  const [dragMode, setDragMode] = useState<"none" | "pan">("none");
  const dragOrigin = useRef<{ clientX: number; clientY: number; startView: Viewport } | null>(null);

  // Recenter viewport cleanly when user flips between Live Market (1c-10c) and Mock (2c-14c)
  useEffect(() => {
    setView(defaultViewForScale(scale));
  }, [scale, defaultViewForScale]);

  const stateRef = useRef({ day, offer, competitors, scale, view });
  stateRef.current = { day, offer, competitors, scale, view };

  // Persistent 100-agent herding physics state
  const particlesRef = useRef<LiveParticle[] | null>(null);
  if (particlesRef.current === null) {
    particlesRef.current = AGENT_SEEDS.map((seed) => {
      const home = competitors[seed.id % Math.max(1, competitors.length)];
      const p0 =
        (home?.pricePerImg ?? scale.defaultCenterPrice) + seed.restNormDx * scale.defaultSpanPrice * 1.4;
      const v0 = (home?.packImages ?? 180) + seed.restDy * 1.4;
      return {
        id: seed.id,
        price: p0,
        pack: v0,
        vPrice: 0,
        vPack: 0,
        prevPrice: p0,
        prevPack: v0,
        chosen: home?.id ?? "you",
      };
    });
  }

  const minPrice = view.centerPrice - view.spanPrice / 2;
  const maxPrice = view.centerPrice + view.spanPrice / 2;
  const maxPack = view.centerPack + view.spanPack / 2;
  const minPack = view.centerPack - view.spanPack / 2;

  const worldToPct = useCallback(
    (pricePerImg: number, packImages: number) => ({
      xPct: ((pricePerImg - minPrice) / (maxPrice - minPrice)) * 100,
      yPct: ((maxPack - packImages) / (maxPack - minPack)) * 100,
    }),
    [minPrice, maxPrice, minPack, maxPack],
  );

  const renderMonochromeContours = useCallback((coarse: Float32Array) => {
    const canvas = heatmapCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    if (canvas.width !== DITHER_W || canvas.height !== DITHER_H) {
      canvas.width = DITHER_W;
      canvas.height = DITHER_H;
    }

    const lum = new Float32Array(DITHER_W * DITHER_H);

    for (let y = 0; y < DITHER_H; y++) {
      const gy = (y / (DITHER_H - 1)) * (COARSE_H - 1);
      const y0 = Math.floor(gy);
      const y1 = Math.min(COARSE_H - 1, y0 + 1);
      const fy = gy - y0;

      for (let x = 0; x < DITHER_W; x++) {
        const gx = (x / (DITHER_W - 1)) * (COARSE_W - 1);
        const x0 = Math.floor(gx);
        const x1 = Math.min(COARSE_W - 1, x0 + 1);
        const fx = gx - x0;

        const c00 = coarse[y0 * COARSE_W + x0] ?? 0;
        const c10 = coarse[y0 * COARSE_W + x1] ?? 0;
        const c01 = coarse[y1 * COARSE_W + x0] ?? 0;
        const c11 = coarse[y1 * COARSE_W + x1] ?? 0;

        const density = (c00 * (1 - fx) + c10 * fx) * (1 - fy) + (c01 * (1 - fx) + c11 * fx) * fy;

        const d = Math.min(1, density);
        let contourBoost = 0;
        if (
          Math.abs(d - 0.18) < 0.014 ||
          Math.abs(d - 0.36) < 0.015 ||
          Math.abs(d - 0.56) < 0.016 ||
          Math.abs(d - 0.76) < 0.016
        ) {
          contourBoost = -0.34;
        }

        const tone = 0.992 - d * 0.68 + contourBoost;
        lum[y * DITHER_W + x] = Math.max(0.05, Math.min(0.995, tone));
      }
    }

    const img = ctx.createImageData(DITHER_W, DITHER_H);
    const data = img.data;
    const inkR = 11;
    const inkG = 18;
    const inkB = 32;

    for (let y = 0; y < DITHER_H; y++) {
      for (let x = 0; x < DITHER_W; x++) {
        const i = y * DITHER_W + x;
        const oldVal = lum[i] ?? 1;
        const newVal = oldVal < 0.55 ? 0 : 1;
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

        if (x + 1 < DITHER_W) lum[i + 1] = (lum[i + 1] ?? 1) + err;
        if (x + 2 < DITHER_W) lum[i + 2] = (lum[i + 2] ?? 1) + err;
        if (y + 1 < DITHER_H) {
          if (x > 0) lum[i + DITHER_W - 1] = (lum[i + DITHER_W - 1] ?? 1) + err;
          lum[i + DITHER_W] = (lum[i + DITHER_W] ?? 1) + err;
          if (x + 1 < DITHER_W) lum[i + DITHER_W + 1] = (lum[i + DITHER_W + 1] ?? 1) + err;
        }
        if (y + 2 < DITHER_H) lum[i + 2 * DITHER_W] = (lum[i + 2 * DITHER_W] ?? 1) + err;
      }
    }

    ctx.putImageData(img, 0, 0);
  }, []);

  // Constantly active 60fps herding swarm loop
  useEffect(() => {
    let rafId = 0;
    const coarse = new Float32Array(COARSE_W * COARSE_H);
    const startTime = performance.now();

    const tick = (now: number) => {
      const elapsedSec = (now - startTime) * 0.001;
      const {
        day: curDay,
        offer: curOffer,
        competitors: curComps,
        scale: curScale,
        view: curView,
      } = stateRef.current;
      const particles = particlesRef.current;
      if (!particles) return;

      const vMinP = curView.centerPrice - curView.spanPrice / 2;
      const vMaxP = curView.centerPrice + curView.spanPrice / 2;
      const vMaxV = curView.centerPack + curView.spanPack / 2;
      const vMinV = curView.centerPack - curView.spanPack / 2;
      const spanP = vMaxP - vMinP;
      const spanV = vMaxV - vMinV;

      for (let i = 0; i < particles.length; i++) {
        const pt = particles[i];
        const seed = AGENT_SEEDS[i];
        if (!pt || !seed) continue;

        pt.prevPrice = pt.price;
        pt.prevPack = pt.pack;

        const decision = decideAgentChoice(seed, curOffer, curDay, curComps, curScale);
        pt.chosen = decision.vendor;

        const wanderP = Math.sin(elapsedSec * 1.15 + seed.wanderPhase) * curScale.defaultSpanPrice * 0.024;
        const wanderV = Math.cos(elapsedSec * 0.92 + seed.wanderPhase * 1.3) * 11;

        const goalP = decision.targetPrice + wanderP;
        const goalV = decision.targetPack + wanderV;

        const pullK = seed.agility;
        const damping = 0.78;
        pt.vPrice = (pt.vPrice + (goalP - pt.price) * pullK) * damping;
        pt.vPack = (pt.vPack + (goalV - pt.pack) * pullK) * damping;

        pt.price += pt.vPrice;
        pt.pack += pt.vPack;
      }

      coarse.fill(0);
      const radX = 8;
      const radY = 7;

      for (let i = 0; i < particles.length; i++) {
        const pt = particles[i];
        if (!pt) continue;
        const gx = ((pt.price - vMinP) / spanP) * (COARSE_W - 1);
        const gy = ((vMaxV - pt.pack) / spanV) * (COARSE_H - 1);

        const ix0 = Math.max(0, Math.floor(gx - radX));
        const ix1 = Math.min(COARSE_W - 1, Math.ceil(gx + radX));
        const iy0 = Math.max(0, Math.floor(gy - radY));
        const iy1 = Math.min(COARSE_H - 1, Math.ceil(gy + radY));

        for (let cy = iy0; cy <= iy1; cy++) {
          const dy = (cy - gy) / 4.2;
          const dy2 = dy * dy;
          const rowOff = cy * COARSE_W;
          for (let cx = ix0; cx <= ix1; cx++) {
            const dx = (cx - gx) / 4.8;
            const d2 = dx * dx + dy2;
            if (d2 < 3.4) {
              coarse[rowOff + cx] = (coarse[rowOff + cx] ?? 0) + Math.exp(-d2 * 1.1) * 0.055;
            }
          }
        }
      }

      for (let j = 0; j < coarse.length; j++) {
        const v = coarse[j] ?? 0;
        coarse[j] = 1 - Math.exp(-v * 1.35);
      }

      renderMonochromeContours(coarse);

      const sc = swarmCanvasRef.current;
      const stage = stageRef.current;
      if (sc && stage) {
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        const rw = Math.max(1, Math.round(stage.clientWidth * dpr));
        const rh = Math.max(1, Math.round(stage.clientHeight * dpr));
        if (sc.width !== rw || sc.height !== rh) {
          sc.width = rw;
          sc.height = rh;
        }
        const sctx = sc.getContext("2d");
        if (sctx) {
          sctx.clearRect(0, 0, rw, rh);
          for (let i = 0; i < particles.length; i++) {
            const pt = particles[i];
            if (!pt) continue;
            const x = ((pt.price - vMinP) / spanP) * rw;
            const y = ((vMaxV - pt.pack) / spanV) * rh;
            if (x < -10 || x > rw + 10 || y < -10 || y > rh + 10) continue;

            const px = ((pt.prevPrice - vMinP) / spanP) * rw;
            const py = ((vMaxV - pt.pack) / spanV) * rh;
            const dx = x - px;
            const dy = y - py;

            if (dx * dx + dy * dy > 0.3) {
              sctx.beginPath();
              sctx.moveTo(x - dx * 5.5, y - dy * 5.5);
              sctx.lineTo(x, y);
              sctx.strokeStyle = pt.chosen === "you" ? "rgba(29, 78, 216, 0.45)" : "rgba(11, 18, 32, 0.35)";
              sctx.lineWidth = 1.4 * dpr;
              sctx.stroke();
            }

            sctx.beginPath();
            sctx.arc(x, y, (pt.chosen === "you" ? 2.7 : 2.3) * dpr, 0, Math.PI * 2);
            sctx.fillStyle = pt.chosen === "you" ? "#1D4ED8" : "#0B1220";
            sctx.fill();
            sctx.strokeStyle = "#FFFFFF";
            sctx.lineWidth = 0.8 * dpr;
            sctx.stroke();
          }
        }
      }

      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, [renderMonochromeContours]);

  function handleSurfaceDown(e: React.PointerEvent<HTMLDivElement>) {
    if ((e.target as HTMLElement).closest("[data-handle='control']")) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    setDragMode("pan");
    dragOrigin.current = { clientX: e.clientX, clientY: e.clientY, startView: view };
  }

  function handlePointerMove(e: React.PointerEvent<HTMLElement>) {
    if (dragMode === "pan" && dragOrigin.current && stageRef.current) {
      const rect = stageRef.current.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) return;
      const dx = (e.clientX - dragOrigin.current.clientX) / rect.width;
      const dy = (e.clientY - dragOrigin.current.clientY) / rect.height;
      const sv = dragOrigin.current.startView;
      setView({
        ...sv,
        centerPrice: Math.max(
          scale.minPrice + 0.01,
          Math.min(scale.maxPrice - 0.01, sv.centerPrice - dx * sv.spanPrice),
        ),
        centerPack: Math.max(80, Math.min(410, sv.centerPack + dy * sv.spanPack)),
      });
    }
  }

  function handlePointerUp(e: React.PointerEvent<HTMLElement>) {
    if (dragMode !== "none") {
      try {
        e.currentTarget.releasePointerCapture(e.pointerId);
      } catch {
        // ignore
      }
    }
    setDragMode("none");
    dragOrigin.current = null;
  }

  function zoomBy(factor: number) {
    setView((prev) => ({
      ...prev,
      spanPrice: Math.max(
        scale.defaultSpanPrice * 0.45,
        Math.min(scale.defaultSpanPrice * 1.4, prev.spanPrice * factor),
      ),
      spanPack: Math.max(200, Math.min(600, prev.spanPack * factor)),
    }));
  }

  function handleReset() {
    setView(defaultViewForScale(scale));
    onResetAll();
  }

  const offerScreen = worldToPct(offer.pricePerImg, offer.packImages);
  const resolvedCompetitors = competitors.map((c) => getCompetitorAtDay(c, day));
  const packTicks = [50, 150, 250, 350, 450];

  const curveScreenPoints = curvePoints.map((pt) => {
    const pos = worldToPct(pt.pricePerImg, pt.packImages);
    return { pt, xPct: pos.xPct, yPct: pos.yPct };
  });

  const curvePolyline = curveScreenPoints
    .map((p) => `${(p.xPct * 10).toFixed(1)},${(p.yPct * 10).toFixed(1)}`)
    .join(" ");

  const isPanned =
    Math.abs(view.centerPrice - scale.defaultCenterPrice) > 0.002 ||
    Math.abs(view.centerPack - 235) > 5 ||
    Math.abs(view.spanPrice - scale.defaultSpanPrice) > 0.002;

  return (
    <div
      ref={stageRef}
      className={`dither-map ${dragMode === "pan" ? "is-panning" : ""}`}
      onPointerDown={handleSurfaceDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerUp}
    >
      <canvas ref={heatmapCanvasRef} className="dither-canvas" />
      <canvas ref={swarmCanvasRef} className="swarm-canvas" />

      <svg className="map-svg" viewBox="0 0 1000 1000" preserveAspectRatio="none" aria-hidden="true">
        <g stroke="#0A1322" strokeOpacity="0.09" strokeWidth="1">
          {scale.priceTicks.map((p) => {
            const { xPct } = worldToPct(p, 200);
            if (xPct < 0 || xPct > 100) return null;
            return <line key={p} x1={xPct * 10} y1="0" x2={xPct * 10} y2="1000" />;
          })}
          {packTicks.map((v) => {
            const { yPct } = worldToPct(scale.defaultCenterPrice, v);
            if (yPct < 0 || yPct > 100) return null;
            return <line key={v} x1="0" y1={yPct * 10} x2="1000" y2={yPct * 10} />;
          })}
        </g>

        {showHistoryTrails
          ? resolvedCompetitors.map((comp) => {
              if (comp.presence < 0.08 || comp.history.length < 2) return null;
              const pts = comp.history.map((kf) => {
                const s = worldToPct(kf.pricePerImg, kf.packImages);
                return `${(s.xPct * 10).toFixed(1)},${(s.yPct * 10).toFixed(1)}`;
              });
              const startPt = worldToPct(
                comp.history[0]?.pricePerImg ?? comp.currentPricePerImg,
                comp.history[0]?.packImages ?? comp.currentPackImages,
              );
              return (
                <g key={`trail_${comp.id}`} opacity={comp.presence * 0.7}>
                  <polyline
                    points={pts.join(" ")}
                    fill="none"
                    stroke="#0A1322"
                    strokeWidth="2"
                    strokeDasharray="5 5"
                  />
                  <circle
                    cx={startPt.xPct * 10}
                    cy={startPt.yPct * 10}
                    r="4.5"
                    fill="#FFFFFF"
                    stroke="#0A1322"
                    strokeWidth="2"
                  />
                </g>
              );
            })
          : null}

        {curveScreenPoints.length >= 2 ? (
          <g>
            <polyline
              points={curvePolyline}
              fill="none"
              stroke="#FFFFFF"
              strokeOpacity="0.88"
              strokeWidth="7"
              strokeLinecap="square"
              strokeLinejoin="miter"
            />
            <polyline
              points={curvePolyline}
              fill="none"
              stroke="#1D4ED8"
              strokeOpacity="0.92"
              strokeWidth="2.8"
              strokeDasharray="8 5"
              strokeLinecap="square"
              strokeLinejoin="miter"
            />
          </g>
        ) : null}

        <g stroke="#1D4ED8" strokeOpacity="0.3" strokeWidth="1" strokeDasharray="4 4">
          <line x1={offerScreen.xPct * 10} y1="0" x2={offerScreen.xPct * 10} y2="1000" />
          <line x1="0" y1={offerScreen.yPct * 10} x2="1000" y2={offerScreen.yPct * 10} />
        </g>
      </svg>

      <div className="axis-y mono" aria-hidden="true">
        <span className="axis-title-y">PACK SIZE (IMAGES) ↑</span>
        {packTicks.map((v) => {
          const { yPct } = worldToPct(minPrice, v);
          if (yPct < 9 || yPct > 88) return null;
          return (
            <span key={v} className="axis-label-y" style={{ top: `${yPct}%` }}>
              {v} img
            </span>
          );
        })}
      </div>

      <div className="axis-x mono" aria-hidden="true">
        <span className="axis-title-x">PRICE PER IMAGE (€ / IMG) →</span>
        {scale.priceTicks.map((p) => {
          const { xPct } = worldToPct(p, minPack);
          if (xPct < 6 || xPct > 94) return null;
          return (
            <span key={p} className="axis-label-x" style={{ left: `${xPct}%` }}>
              €{p.toFixed(2)}
            </span>
          );
        })}
      </div>

      {/* Competitor Markers with Pre-Loaded Real Brand Logos */}
      {resolvedCompetitors.map((comp) => {
        if (comp.presence < 0.08) return null;
        const pos = worldToPct(comp.currentPricePerImg, comp.currentPackImages);
        if (pos.xPct < -6 || pos.xPct > 106 || pos.yPct < -6 || pos.yPct > 106) return null;
        const flip = pos.xPct > 66;
        return (
          <div
            key={comp.id}
            className={`comp-marker ${flip ? "flip" : ""}`}
            style={{
              left: `${pos.xPct}%`,
              top: `${pos.yPct}%`,
              opacity: comp.presence,
            }}
          >
            <span className="comp-icon-box">
              {comp.logoSrc ? (
                <img src={comp.logoSrc} alt={comp.name} className="comp-logo-img" />
              ) : (
                <FallbackMark id={comp.id} />
              )}
            </span>
            <span className="comp-card">
              <strong className="comp-name">{comp.name}</strong>
              <span className="comp-tag mono">{comp.liveTag}</span>
            </span>
          </div>
        );
      })}

      {/* Creem Test-Price Nodes along the Curve */}
      {curveScreenPoints.map(({ pt, xPct, yPct }, idx) => {
        if (xPct < -4 || xPct > 104 || yPct < -4 || yPct > 104) return null;
        const isActive = pt.id === activePointId;
        return (
          <button
            key={pt.id}
            type="button"
            data-handle="control"
            className={`curve-node mono ${isActive ? "active" : ""} ${pt.creemProductId ? "is-creem" : ""}`}
            style={{ left: `${xPct}%`, top: `${yPct}%` }}
            onClick={() => onSelectCurveIndex(idx)}
            title={`${pt.label}${pt.creemProductId ? ` · Creem ${pt.creemProductId}` : ""}`}
            aria-label={`Select Creem test price ${pt.shortLabel}`}
          >
            <span className="curve-node-dot" />
            <span className="curve-node-tag">€{pt.pricePerImg.toFixed(3)}</span>
          </button>
        );
      })}

      <div
        className="you-marker is-guided"
        style={{ left: `${offerScreen.xPct}%`, top: `${offerScreen.yPct}%` }}
      >
        <span className="you-icon-box">
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <rect x="3" y="3" width="18" height="18" stroke="#FFFFFF" strokeWidth="1.8" />
            <line x1="12" y1="3" x2="12" y2="21" stroke="#93C5FD" strokeWidth="1.4" />
            <line x1="3" y1="12" x2="21" y2="12" stroke="#93C5FD" strokeWidth="1.4" />
            <circle cx="12" cy="12" r="3.2" fill="#FFFFFF" />
          </svg>
        </span>
        <span className={`you-card mono ${offerScreen.xPct > 64 ? "flip" : ""}`}>
          <span className="you-k">LUMENFRAME · CREEM TEST</span>
          <span className="you-v">
            €{offer.pricePerImg.toFixed(3)}/img · {formatOfferHeadline(offer)}
          </span>
        </span>
      </div>

      <div className="map-controls mono" data-handle="control">
        <button type="button" onClick={() => zoomBy(0.8)} aria-label="Zoom in">
          +
        </button>
        <button type="button" onClick={() => zoomBy(1.25)} aria-label="Zoom out">
          −
        </button>
        {isPanned || canReset ? (
          <button type="button" className="reset-btn" onClick={handleReset}>
            Reset
          </button>
        ) : null}
      </div>
    </div>
  );
}
