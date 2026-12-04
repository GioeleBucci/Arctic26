import type { AgentRun } from "@arctic/contracts";
import { useCallback, useEffect, useRef, useState } from "react";
import type { TriedPricePoint } from "../data/liveOptimizer.ts";
import {
  AGENT_SEEDS,
  type CompetitorSpec,
  decideAgentChoice,
  formatOfferHeadline,
  getCompetitorAtDay,
  type MapScaleConfig,
  matchRunToMapVendor,
  type OfferPosition,
} from "../data/marketField.ts";

interface DynamicDitherMapProps {
  day: number;
  offer: OfferPosition;
  competitors: CompetitorSpec[];
  scale: MapScaleConfig;
  showHistoryTrails: boolean;
  triedHistory: TriedPricePoint[];
  stepVector: { from: OfferPosition; to: OfferPosition } | null;
  isOptimizing: boolean;
  /** When true, the Atkinson dither shifts to confirmed Nordic pine green! */
  isConfirmed?: boolean;
  /** When true (Market DB mode), render only real AgentRun particles with zero synthetic agents. */
  realOnly?: boolean;
  liveRuns?: AgentRun[];
  empiricalBias?: number;
  hoveredCompetitorId?: string | null;
  onHoverCompetitor?: (id: string | null) => void;
  onMoveOffer?: (next: { pricePerImg: number; packImages: number }) => void;
  onResetAll?: () => void;
  canReset?: boolean;
}

export interface Viewport {
  centerPrice: number;
  centerPack: number;
  spanPrice: number;
  spanPack: number;
}

interface TrailSample {
  price: number;
  pack: number;
}

interface LiveParticle {
  id: number;
  price: number;
  pack: number;
  vPrice: number;
  vPack: number;
  trail: TrailSample[];
  chosen: string;
  isRealRun: boolean;
}

const COARSE_W = 84;
const COARSE_H = 56;
const DITHER_W = 360;
const DITHER_H = 240;
const MAX_TRAIL = 8;
const DEFAULT_CENTER_PACK = 235;
const DEFAULT_SPAN_PACK = 465;
const MIN_ZOOM_SPAN_FACTOR = 0.16; // up to ~6.25x zoom in
const MAX_ZOOM_SPAN_FACTOR = 2.5; // up to 0.4x zoom out

export function clampViewport(v: Viewport, sc: MapScaleConfig): Viewport {
  const spanPrice = Math.max(
    sc.defaultSpanPrice * MIN_ZOOM_SPAN_FACTOR,
    Math.min(sc.defaultSpanPrice * MAX_ZOOM_SPAN_FACTOR, v.spanPrice),
  );
  const spanPack = Math.max(
    DEFAULT_SPAN_PACK * MIN_ZOOM_SPAN_FACTOR,
    Math.min(DEFAULT_SPAN_PACK * MAX_ZOOM_SPAN_FACTOR, v.spanPack),
  );
  const minCenterPrice = Math.max(0.002, sc.minPrice - sc.defaultSpanPrice * 0.25);
  const maxCenterPrice = sc.maxPrice + sc.defaultSpanPrice * 0.45;
  return {
    centerPrice: Math.max(minCenterPrice, Math.min(maxCenterPrice, v.centerPrice)),
    centerPack: Math.max(20, Math.min(620, v.centerPack)),
    spanPrice,
    spanPack,
  };
}

export function zoomAroundNormPoint(
  prev: Viewport,
  factor: number,
  nx: number,
  ny: number,
  sc: MapScaleConfig,
): Viewport {
  const anchorPrice = prev.centerPrice - prev.spanPrice / 2 + nx * prev.spanPrice;
  const anchorPack = prev.centerPack + prev.spanPack / 2 - ny * prev.spanPack;
  const nextSpanPrice = Math.max(
    sc.defaultSpanPrice * MIN_ZOOM_SPAN_FACTOR,
    Math.min(sc.defaultSpanPrice * MAX_ZOOM_SPAN_FACTOR, prev.spanPrice * factor),
  );
  const nextSpanPack = Math.max(
    DEFAULT_SPAN_PACK * MIN_ZOOM_SPAN_FACTOR,
    Math.min(DEFAULT_SPAN_PACK * MAX_ZOOM_SPAN_FACTOR, prev.spanPack * factor),
  );
  return clampViewport(
    {
      centerPrice: anchorPrice + (0.5 - nx) * nextSpanPrice,
      centerPack: anchorPack - (0.5 - ny) * nextSpanPack,
      spanPrice: nextSpanPrice,
      spanPack: nextSpanPack,
    },
    sc,
  );
}

export function computeNiceTicks(
  minVal: number,
  maxVal: number,
  targetCount: number,
  minAllowed: number,
  minStep = 0,
): { ticks: number[]; step: number } {
  const span = maxVal - minVal;
  if (!(span > 0)) return { ticks: [], step: 1 };
  const rough = span / Math.max(2, targetCount);
  const mag = 10 ** Math.floor(Math.log10(rough));
  const res = rough / mag;
  const mult = res <= 1.5 ? 1 : res <= 3.2 ? 2 : res <= 7 ? 5 : 10;
  const step = Math.max(minStep, mult * mag);
  const start = Math.ceil(Math.max(minAllowed, minVal) / step) * step;
  const ticks: number[] = [];
  for (let v = start; v <= maxVal + step * 1e-6 && ticks.length < 24; v += step) {
    ticks.push(Number(v.toPrecision(10)));
  }
  return { ticks, step };
}

function FallbackMark({ id }: { id: string }) {
  if (id === "cmp_pixelforge") {
    return (
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true">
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
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true">
        <circle cx="12" cy="12" r="9" stroke="#0A1322" strokeWidth="1.8" />
        <path d="M12 3L15.2 12L12 21L8.8 12L12 3Z" fill="#0A1322" />
        <circle cx="12" cy="12" r="2.2" fill="#FFFFFF" />
      </svg>
    );
  }
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <polygon points="12,2.5 21,7.5 21,16.5 12,21.5 3,16.5 3,7.5" stroke="#0A1322" strokeWidth="1.8" />
      <line x1="12" y1="2.5" x2="12" y2="21.5" stroke="#0A1322" strokeWidth="1.4" />
      <line x1="3" y1="7.5" x2="21" y2="16.5" stroke="#0A1322" strokeWidth="1.4" />
      <line x1="21" y1="7.5" x2="3" y2="16.5" stroke="#0A1322" strokeWidth="1.4" />
    </svg>
  );
}

/**
 * Full-bleed Atkinson 1-bit dithered live herding topography map.
 * - Renders true circular DOM breadcrumb dots (zero horizontal squashing!).
 * - Shifts dither ink cleanly from obsidian black -> confirmed pine green when converged.
 * - Draws true 2D curved velocity trails behind all 100 herding agents.
 */
export function DynamicDitherMap({
  day,
  offer,
  competitors,
  scale,
  showHistoryTrails,
  triedHistory,
  stepVector,
  isOptimizing,
  isConfirmed = false,
  realOnly = false,
  liveRuns = [],
  empiricalBias = 0,
  hoveredCompetitorId = null,
  onHoverCompetitor,
  onMoveOffer,
  onResetAll,
  canReset = false,
}: DynamicDitherMapProps) {
  const heatmapCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const swarmCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);

  const defaultViewForScale = useCallback(
    (sc: MapScaleConfig): Viewport => ({
      centerPrice: sc.defaultCenterPrice,
      centerPack: DEFAULT_CENTER_PACK,
      spanPrice: sc.defaultSpanPrice,
      spanPack: DEFAULT_SPAN_PACK,
    }),
    [],
  );

  const [view, setView] = useState<Viewport>(() => defaultViewForScale(scale));
  const [dragMode, setDragMode] = useState<"none" | "pan" | "pinch" | "offer">("none");
  const [localHoveredCompId, setLocalHoveredCompId] = useState<string | null>(null);
  const dragOrigin = useRef<{ clientX: number; clientY: number; startView: Viewport } | null>(null);
  const activePointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const pinchOriginRef = useRef<{ dist: number; nx: number; ny: number; startView: Viewport } | null>(null);

  useEffect(() => {
    setView(defaultViewForScale(scale));
  }, [scale, defaultViewForScale]);

  const stateRef = useRef({
    day,
    offer,
    competitors,
    scale,
    view,
    liveRuns,
    empiricalBias,
    isConfirmed,
    realOnly,
  });
  stateRef.current = {
    day,
    offer,
    competitors,
    scale,
    view,
    liveRuns,
    empiricalBias,
    isConfirmed,
    realOnly,
  };

  // Smooth wheel & trackpad-pinch zoom anchored at the cursor
  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if ((e.target as HTMLElement | null)?.closest("[data-handle='control']")) return;
      e.preventDefault();
      const rect = el.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      const nx = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
      const ny = Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height));
      const normDelta = e.deltaMode === 1 ? e.deltaY * 20 : e.deltaMode === 2 ? e.deltaY * 240 : e.deltaY;
      const sensitivity = e.ctrlKey ? 0.0075 : 0.0018;
      const expArg = Math.max(-0.45, Math.min(0.45, normDelta * sensitivity));
      const factor = Math.exp(expArg);
      setView((prev) => zoomAroundNormPoint(prev, factor, nx, ny, stateRef.current.scale));
    };
    const onDoubleClick = (e: MouseEvent) => {
      if ((e.target as HTMLElement | null)?.closest("[data-handle='offer']")) return;
      if ((e.target as HTMLElement | null)?.closest("[data-handle='control']")) return;
      const rect = el.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      const nx = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
      const ny = Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height));
      setView((prev) => zoomAroundNormPoint(prev, 0.68, nx, ny, stateRef.current.scale));
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    el.addEventListener("dblclick", onDoubleClick);
    return () => {
      el.removeEventListener("wheel", onWheel);
      el.removeEventListener("dblclick", onDoubleClick);
    };
  }, []);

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
        trail: [{ price: p0, pack: v0 }],
        chosen: home?.id ?? "you",
        isRealRun: false,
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

  const clientToWorld = useCallback(
    (clientX: number, clientY: number) => {
      const el = stageRef.current;
      if (!el) return null;
      const rect = el.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) return null;
      const nx = (clientX - rect.left) / rect.width;
      const ny = (clientY - rect.top) / rect.height;
      const rawPrice = Math.max(
        scale.minPrice,
        Math.min(scale.maxPrice, minPrice + nx * (maxPrice - minPrice)),
      );
      const packImages = Math.max(15, Math.min(460, maxPack - ny * (maxPack - minPack)));
      return {
        pricePerImg: Math.round(rawPrice * 500) / 500,
        packImages: Math.round(packImages / 5) * 5,
      };
    },
    [minPrice, maxPrice, minPack, maxPack, scale.minPrice, scale.maxPrice],
  );

  const renderMonochromeContours = useCallback((coarse: Float32Array, confirmed: boolean) => {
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

    // Searching: obsidian black (#0B1220). Confirmed: Nordic pine emerald (#0B6E5B)!
    const inkR = confirmed ? 11 : 11;
    const inkG = confirmed ? 110 : 18;
    const inkB = confirmed ? 91 : 32;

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
        liveRuns: curRuns,
        empiricalBias: curBias,
        isConfirmed: curConfirmed,
        realOnly: curRealOnly,
      } = stateRef.current;
      const particles = particlesRef.current;
      if (!particles) return;

      const vMinP = curView.centerPrice - curView.spanPrice / 2;
      const vMaxP = curView.centerPrice + curView.spanPrice / 2;
      const vMaxV = curView.centerPack + curView.spanPack / 2;
      const vMinV = curView.centerPack - curView.spanPack / 2;
      const spanP = vMaxP - vMinP;
      const spanV = vMaxV - vMinV;

      const resolvedComps = curComps.map((c) => getCompetitorAtDay(c, curDay));
      const activeCount = curRealOnly ? Math.min(particles.length, curRuns.length) : particles.length;

      for (let i = 0; i < activeCount; i++) {
        const pt = particles[i];
        const seed = AGENT_SEEDS[i];
        if (!pt || !seed) continue;

        const realRun = i < curRuns.length ? curRuns[i] : undefined;
        let goalP: number;
        let goalV: number;

        if (realRun) {
          pt.isRealRun = true;
          const mapped = matchRunToMapVendor(realRun, curComps);
          pt.chosen = mapped;
          const restDx = seed.restNormDx * curScale.defaultSpanPrice * 0.85;
          if (mapped === "you") {
            goalP = curOffer.pricePerImg + restDx;
            goalV = curOffer.packImages + seed.restDy * 0.85;
          } else {
            const comp = resolvedComps.find((c) => c.id === mapped);
            if (comp) {
              goalP = comp.currentPricePerImg + restDx;
              goalV = comp.currentPackImages + seed.restDy * 0.85;
            } else {
              goalP = curScale.agentCeilingBase * 0.7;
              goalV = seed.jobImages;
            }
          }
        } else {
          pt.isRealRun = false;
          const decision = decideAgentChoice(seed, curOffer, curDay, curComps, curScale, curBias);
          pt.chosen = decision.vendor;
          goalP = decision.targetPrice;
          goalV = decision.targetPack;
        }

        const wanderP = Math.sin(elapsedSec * 1.15 + seed.wanderPhase) * curScale.defaultSpanPrice * 0.022;
        const wanderV = Math.cos(elapsedSec * 0.92 + seed.wanderPhase * 1.3) * 11;

        const pullK = seed.agility;
        const damping = 0.79;
        pt.vPrice = (pt.vPrice + (goalP + wanderP - pt.price) * pullK) * damping;
        pt.vPack = (pt.vPack + (goalV + wanderV - pt.pack) * pullK) * damping;

        pt.price += pt.vPrice;
        pt.pack += pt.vPack;

        pt.trail.push({ price: pt.price, pack: pt.pack });
        if (pt.trail.length > MAX_TRAIL) {
          pt.trail.shift();
        }
      }

      coarse.fill(0);
      const radX = 8;
      const radY = 7;
      const splatWeight = curRealOnly ? 0.055 * Math.min(4.2, 100 / Math.max(8, activeCount)) : 0.055;

      for (let i = 0; i < activeCount; i++) {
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
              coarse[rowOff + cx] = (coarse[rowOff + cx] ?? 0) + Math.exp(-d2 * 1.1) * splatWeight;
            }
          }
        }
      }

      for (let j = 0; j < coarse.length; j++) {
        const v = coarse[j] ?? 0;
        coarse[j] = 1 - Math.exp(-v * 1.35);
      }

      renderMonochromeContours(coarse, curConfirmed);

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
          sctx.lineCap = "round";
          sctx.lineJoin = "round";

          const youColor = curConfirmed ? "#0B6E5B" : "#1D4ED8";
          const youTrail = curConfirmed ? "rgba(11, 110, 91, 0.52)" : "rgba(29, 78, 216, 0.48)";
          const otherColor = curConfirmed ? "#144D41" : "#0B1220";
          const otherTrail = curConfirmed ? "rgba(11, 110, 91, 0.28)" : "rgba(11, 18, 32, 0.34)";

          for (let i = 0; i < activeCount; i++) {
            const pt = particles[i];
            if (!pt) continue;
            const x = ((pt.price - vMinP) / spanP) * rw;
            const y = ((vMaxV - pt.pack) / spanV) * rh;
            if (x < -12 || x > rw + 12 || y < -12 || y > rh + 12) continue;

            if (pt.trail.length >= 2) {
              const first = pt.trail[0];
              if (first) {
                const fx = ((first.price - vMinP) / spanP) * rw;
                const fy = ((vMaxV - first.pack) / spanV) * rh;
                const moveSq = (x - fx) * (x - fx) + (y - fy) * (y - fy);
                if (moveSq > 2.2 * dpr * dpr) {
                  sctx.beginPath();
                  for (let t = 0; t < pt.trail.length; t++) {
                    const sample = pt.trail[t];
                    if (!sample) continue;
                    const sx = ((sample.price - vMinP) / spanP) * rw;
                    const sy = ((vMaxV - sample.pack) / spanV) * rh;
                    if (t === 0) sctx.moveTo(sx, sy);
                    else sctx.lineTo(sx, sy);
                  }
                  sctx.strokeStyle = pt.chosen === "you" ? youTrail : otherTrail;
                  sctx.lineWidth = (pt.isRealRun ? 1.8 : 1.35) * dpr;
                  sctx.stroke();
                }
              }
            }

            const radius = (pt.isRealRun ? 3.8 : pt.chosen === "you" ? 2.7 : 2.3) * dpr;
            sctx.beginPath();
            sctx.arc(x, y, radius, 0, Math.PI * 2);
            sctx.fillStyle = pt.chosen === "you" ? youColor : otherColor;
            sctx.fill();
            sctx.strokeStyle = "#FFFFFF";
            sctx.lineWidth = (pt.isRealRun ? 1.3 : 0.8) * dpr;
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
    if ((e.target as HTMLElement).closest("[data-handle='offer']")) return;
    if ((e.target as HTMLElement).closest("[data-handle='control']")) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    activePointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (activePointersRef.current.size === 2 && stageRef.current) {
      const pts = [...activePointersRef.current.values()];
      const p0 = pts[0];
      const p1 = pts[1];
      const rect = stageRef.current.getBoundingClientRect();
      if (p0 && p1 && rect.width > 0 && rect.height > 0) {
        const dist = Math.max(12, Math.hypot(p1.x - p0.x, p1.y - p0.y));
        const midX = (p0.x + p1.x) / 2;
        const midY = (p0.y + p1.y) / 2;
        pinchOriginRef.current = {
          dist,
          nx: Math.max(0, Math.min(1, (midX - rect.left) / rect.width)),
          ny: Math.max(0, Math.min(1, (midY - rect.top) / rect.height)),
          startView: view,
        };
        setDragMode("pinch");
        dragOrigin.current = null;
        return;
      }
    }

    setDragMode("pan");
    dragOrigin.current = { clientX: e.clientX, clientY: e.clientY, startView: view };
  }

  function handleOfferDown(e: React.PointerEvent<HTMLButtonElement>) {
    if (!onMoveOffer) return;
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    setDragMode("offer");
  }

  function handlePointerMove(e: React.PointerEvent<HTMLElement>) {
    if (activePointersRef.current.has(e.pointerId)) {
      activePointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    }

    if (dragMode === "pinch" && pinchOriginRef.current && activePointersRef.current.size >= 2) {
      const pts = [...activePointersRef.current.values()];
      const p0 = pts[0];
      const p1 = pts[1];
      if (!p0 || !p1) return;
      const curDist = Math.max(12, Math.hypot(p1.x - p0.x, p1.y - p0.y));
      const factor = pinchOriginRef.current.dist / curDist;
      const { startView, nx, ny } = pinchOriginRef.current;
      setView(zoomAroundNormPoint(startView, factor, nx, ny, scale));
      return;
    }

    if (dragMode === "pan" && dragOrigin.current && stageRef.current) {
      const rect = stageRef.current.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) return;
      const dx = (e.clientX - dragOrigin.current.clientX) / rect.width;
      const dy = (e.clientY - dragOrigin.current.clientY) / rect.height;
      const sv = dragOrigin.current.startView;
      setView(
        clampViewport(
          {
            ...sv,
            centerPrice: sv.centerPrice - dx * sv.spanPrice,
            centerPack: sv.centerPack + dy * sv.spanPack,
          },
          scale,
        ),
      );
    } else if (dragMode === "offer" && onMoveOffer) {
      const pt = clientToWorld(e.clientX, e.clientY);
      if (pt) onMoveOffer(pt);
    }
  }

  function handlePointerUp(e: React.PointerEvent<HTMLElement>) {
    activePointersRef.current.delete(e.pointerId);
    if (dragMode !== "none") {
      try {
        e.currentTarget.releasePointerCapture(e.pointerId);
      } catch {
        // ignore
      }
    }
    if (activePointersRef.current.size === 0) {
      setDragMode("none");
      dragOrigin.current = null;
      pinchOriginRef.current = null;
    } else if (activePointersRef.current.size === 1) {
      const remaining = [...activePointersRef.current.values()][0];
      if (remaining) {
        setDragMode("pan");
        dragOrigin.current = { clientX: remaining.x, clientY: remaining.y, startView: view };
        pinchOriginRef.current = null;
      }
    }
  }

  function zoomBy(factor: number) {
    setView((prev) => zoomAroundNormPoint(prev, factor, 0.5, 0.5, scale));
  }

  function handleFitView() {
    setView(defaultViewForScale(scale));
  }

  function handleReset() {
    setView(defaultViewForScale(scale));
    onResetAll?.();
  }

  const offerScreen = worldToPct(offer.pricePerImg, offer.packImages);
  const resolvedCompetitors = competitors.map((c) => getCompetitorAtDay(c, day));
  const { ticks: priceTicks, step: priceTickStep } = computeNiceTicks(minPrice, maxPrice, 6, 0.002, 0.002);
  const { ticks: packTicks } = computeNiceTicks(minPack, maxPack, 5, 10, 5);
  const priceDecimals = priceTickStep < 0.01 ? 3 : 2;
  const zoomPct = Math.round((scale.defaultSpanPrice / view.spanPrice) * 100);
  const activeHoveredCompId = dragMode === "none" ? (hoveredCompetitorId ?? localHoveredCompId) : null;

  // Chronological breadcrumb points (rendered as crisp DOM circles so ZERO horizontal squashing!)
  const chronologicalBreadcrumbs = [...triedHistory].reverse().map((pt) => {
    const s = worldToPct(pt.pricePerImg, pt.packImages);
    return { pt, xPct: s.xPct, yPct: s.yPct };
  });

  // Live small directional optimization vector arrow
  const vecArrow = (() => {
    if (!stepVector || isConfirmed) return null;
    const from = worldToPct(offer.pricePerImg, offer.packImages);
    const to = worldToPct(stepVector.to.pricePerImg, stepVector.to.packImages);
    const x1 = from.xPct * 10;
    const y1 = from.yPct * 10;
    const x2 = to.xPct * 10;
    const y2 = to.yPct * 10;
    const dx = x2 - x1;
    const dy = y2 - y1;
    const len = Math.hypot(dx, dy);
    if (len < 12) return null;
    const clampedLen = Math.max(55, Math.min(130, len));
    const ux = dx / len;
    const uy = dy / len;
    return { x1, y1, x2: x1 + ux * clampedLen, y2: y1 + uy * clampedLen };
  })();

  const isPanned =
    Math.abs(view.centerPrice - scale.defaultCenterPrice) > 0.002 ||
    Math.abs(view.centerPack - DEFAULT_CENTER_PACK) > 5 ||
    Math.abs(view.spanPrice - scale.defaultSpanPrice) > 0.002 ||
    Math.abs(view.spanPack - DEFAULT_SPAN_PACK) > 5;

  const lineAccent = isConfirmed ? "#0B6E5B" : "#1D4ED8";

  return (
    <div
      ref={stageRef}
      className={`dither-map ${dragMode === "pan" || dragMode === "pinch" ? "is-panning" : ""} ${isConfirmed ? "is-confirmed" : ""}`}
      onPointerDown={handleSurfaceDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerUp}
    >
      <canvas ref={heatmapCanvasRef} className="dither-canvas" />
      <canvas ref={swarmCanvasRef} className="swarm-canvas" />

      {/* Lines only in preserveAspectRatio="none" SVG (all dots live in DOM so circles stay 100% round!) */}
      <svg className="map-svg" viewBox="0 0 1000 1000" preserveAspectRatio="none" aria-hidden="true">
        <defs>
          <marker id="opt-arrowhead" markerWidth="8" markerHeight="8" refX="6" refY="4" orient="auto">
            <path d="M 0 1 L 7 4 L 0 7 Z" fill="#1D4ED8" />
          </marker>
        </defs>

        <g stroke="#0A1322" strokeOpacity="0.09" strokeWidth="1">
          {priceTicks.map((p) => {
            const { xPct } = worldToPct(p, view.centerPack);
            if (xPct < 0 || xPct > 100) return null;
            return <line key={p} x1={xPct * 10} y1="0" x2={xPct * 10} y2="1000" />;
          })}
          {packTicks.map((v) => {
            const { yPct } = worldToPct(view.centerPrice, v);
            if (yPct < 0 || yPct > 100) return null;
            return <line key={v} x1="0" y1={yPct * 10} x2="1000" y2={yPct * 10} />;
          })}
        </g>

        {/* Historical competitor movement lines when History drawer is open */}
        {showHistoryTrails
          ? resolvedCompetitors.map((comp) => {
              if (comp.presence < 0.08 || comp.history.length < 2) return null;
              const pts = comp.history.map((kf) => {
                const s = worldToPct(kf.pricePerImg, kf.packImages);
                return `${(s.xPct * 10).toFixed(1)},${(s.yPct * 10).toFixed(1)}`;
              });
              return (
                <polyline
                  key={`trail_${comp.id}`}
                  points={pts.join(" ")}
                  fill="none"
                  stroke="#0A1322"
                  strokeWidth="1.8"
                  strokeDasharray="5 5"
                  vectorEffect="non-scaling-stroke"
                  opacity={comp.presence * 0.65}
                />
              );
            })
          : null}

        {/* Crawling breadcrumb connecting line */}
        {chronologicalBreadcrumbs.length >= 2 ? (
          <polyline
            points={[
              ...chronologicalBreadcrumbs.map(
                (p) => `${(p.xPct * 10).toFixed(1)},${(p.yPct * 10).toFixed(1)}`,
              ),
              `${(offerScreen.xPct * 10).toFixed(1)},${(offerScreen.yPct * 10).toFixed(1)}`,
            ].join(" ")}
            fill="none"
            stroke={lineAccent}
            strokeOpacity="0.48"
            strokeWidth="1.8"
            strokeDasharray="4 4"
            vectorEffect="non-scaling-stroke"
          />
        ) : null}

        {/* Live directional optimization vector arrow */}
        {vecArrow ? (
          <g>
            <line
              x1={vecArrow.x1}
              y1={vecArrow.y1}
              x2={vecArrow.x2}
              y2={vecArrow.y2}
              stroke="#FFFFFF"
              strokeWidth="5"
              strokeLinecap="round"
              vectorEffect="non-scaling-stroke"
              opacity="0.9"
            />
            <line
              x1={vecArrow.x1}
              y1={vecArrow.y1}
              x2={vecArrow.x2}
              y2={vecArrow.y2}
              stroke="#1D4ED8"
              strokeWidth="2.4"
              strokeLinecap="round"
              vectorEffect="non-scaling-stroke"
              markerEnd="url(#opt-arrowhead)"
            />
          </g>
        ) : null}

        <g stroke={lineAccent} strokeOpacity="0.22" strokeWidth="1" strokeDasharray="3 4">
          <line
            x1={offerScreen.xPct * 10}
            y1="0"
            x2={offerScreen.xPct * 10}
            y2="1000"
            vectorEffect="non-scaling-stroke"
          />
          <line
            x1="0"
            y1={offerScreen.yPct * 10}
            x2="1000"
            y2={offerScreen.yPct * 10}
            vectorEffect="non-scaling-stroke"
          />
        </g>
      </svg>

      {/* TRUE CIRCULAR DOM BREADCRUMB DOTS (ZERO horizontal squashing!) */}
      {chronologicalBreadcrumbs.map(({ pt, xPct, yPct }) => {
        if (xPct < 0 || xPct > 100 || yPct < 0 || yPct > 100) return null;
        return (
          <span
            key={`crumb_${pt.step}`}
            className={`crumb-dot ${isConfirmed ? "is-confirmed" : ""}`}
            style={{ left: `${xPct}%`, top: `${yPct}%` }}
            title={`Step #${pt.step}: €${pt.pricePerImg.toFixed(3)}/img (${pt.youPct}% cut)`}
          />
        );
      })}

      {/* Bold Axes */}
      <div className="axis-y mono" aria-hidden="true">
        <span className="axis-title-y">PACK SIZE (IMAGES) ↑</span>
        {packTicks.map((v) => {
          const { yPct } = worldToPct(minPrice, v);
          if (yPct < 9 || yPct > 88) return null;
          return (
            <span key={v} className="axis-label-y" style={{ top: `${yPct}%` }}>
              {Math.round(v)} img
            </span>
          );
        })}
      </div>

      <div className="axis-x mono" aria-hidden="true">
        <span className="axis-title-x">PRICE PER IMAGE (€ / IMG) →</span>
        {priceTicks.map((p) => {
          const { xPct } = worldToPct(p, minPack);
          if (xPct < 6 || xPct > 94) return null;
          return (
            <span key={p} className="axis-label-x" style={{ left: `${xPct}%` }}>
              €{p.toFixed(priceDecimals)}
            </span>
          );
        })}
      </div>

      {/* Competitor Markers with Pre-Loaded Real Brand Logos */}
      {resolvedCompetitors.map((comp) => {
        if (comp.presence < 0.08) return null;
        const pos = worldToPct(comp.currentPricePerImg, comp.currentPackImages);
        if (pos.xPct < -12 || pos.xPct > 112 || pos.yPct < -12 || pos.yPct > 112) return null;
        const flip = pos.xPct > 68;
        const isHovered = activeHoveredCompId === comp.id;
        const isDimmed = activeHoveredCompId !== null && !isHovered;
        const markerOpacity = isHovered ? 1 : isDimmed ? Math.min(comp.presence, 0.72) : comp.presence;
        return (
          <div
            key={comp.id}
            className={`comp-marker ${flip ? "flip" : ""} ${isHovered ? "is-hovered" : ""}`}
            style={{
              left: `${pos.xPct}%`,
              top: `${pos.yPct}%`,
              opacity: markerOpacity,
            }}
            onPointerEnter={() => {
              setLocalHoveredCompId(comp.id);
              onHoverCompetitor?.(comp.id);
            }}
            onPointerLeave={() => {
              setLocalHoveredCompId((prev) => (prev === comp.id ? null : prev));
              onHoverCompetitor?.(null);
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

      {/* Live Moving LUMENFRAME Character Marker */}
      <button
        type="button"
        data-handle="offer"
        className={`you-marker ${dragMode === "offer" ? "dragging" : ""} ${isOptimizing ? "is-searching" : ""} ${isConfirmed ? "is-confirmed" : ""}`}
        style={{ left: `${offerScreen.xPct}%`, top: `${offerScreen.yPct}%` }}
        onPointerDown={handleOfferDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        aria-label="LumenFrame price position — drag to perturb"
      >
        <span className="you-pulse-halo" />
        <span className="you-icon-box">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <rect x="4" y="4" width="16" height="16" stroke="#FFFFFF" strokeWidth="2.2" />
            <circle cx="12" cy="12" r="3.5" fill="#FFFFFF" />
          </svg>
        </span>
        <span className={`you-card mono ${offerScreen.xPct > 68 ? "flip" : ""}`}>
          <span className="you-k">{isConfirmed ? "LUMENFRAME · CONFIRMED" : "LUMENFRAME · OPTIMIZING"}</span>
          <span className="you-v">
            €{offer.pricePerImg.toFixed(3)}/img · {formatOfferHeadline(offer)}
          </span>
        </span>
      </button>

      <div className="map-controls mono" data-handle="control">
        <button
          type="button"
          onClick={() => zoomBy(1.28)}
          aria-label="Zoom out"
          title="Zoom out (scroll down)"
        >
          −
        </button>
        <button
          type="button"
          className="zoom-readout-btn"
          onClick={handleFitView}
          aria-label="Reset map zoom and pan"
          title="Fit default map view (100%)"
        >
          {zoomPct}%
        </button>
        <button type="button" onClick={() => zoomBy(0.78)} aria-label="Zoom in" title="Zoom in (scroll up)">
          +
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
