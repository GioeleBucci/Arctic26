import type { AgentLiveState, AgentRun, Variant } from "@arctic/contracts";
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { matchCompetitorId, pipelinePhase } from "../data/liveAggregate.ts";
import type { CheckoutPhase, TriedPricePoint } from "../data/liveOptimizer.ts";
import {
  AGENT_SEEDS,
  breakEvenPricePerImg,
  type CompetitorSpec,
  CREEM_FEE_FIXED_EUR,
  CREEM_FEE_PCT,
  decideAgentChoice,
  formatOfferHeadline,
  getCompetitorAtDay,
  type MapScaleConfig,
  matchRunToMapVendor,
  type OfferPosition,
  unitCostThroughPoint,
} from "../data/marketField.ts";
import {
  CURRENCY_SYMBOL,
  formatPerUnit,
  formatUnitPrice,
  PRODUCT_NAME,
  PRODUCT_NAME_UPPER,
  TARGET_NAME_RE,
  UNIT,
  UNITS_AXIS,
} from "../data/product.ts";
import { AgentInsightPanel, agentHeadline, comparedVendors } from "./AgentInsightPanel.tsx";

/** Costs snap to 0.1 cent so the preview curve and the saved curve match. */
function roundCost(unitCostEur: number): number {
  return Math.round(unitCostEur * 1000) / 1000;
}

/** Seconds the view takes to cover ~63% of the way to its target. Slow on purpose: the map drifts, never jumps. */
const VIEW_EASE_S = 0.42;
/** Insight mode opens 25% closer and never zooms out past the fitted view or in past 3.3x. */
const INSIGHT_OPEN_ZOOM = 0.8;
const INSIGHT_MIN_SPAN = 0.3;
const HIT_RADIUS_PX = 14;
/** How far past the fitted view the centre may travel, as a share of its span, so edge herds can be centred. */
const PAN_SLACK = 0.32;
/** Opacity of the herd cloud from agents outside the picked pipeline stage. */
const FADED_HEAT = 0.2;
/** Steps of the LumenFrame trail kept on screen. */
const TRAIL_STEPS = 6;
const BAYER4 = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];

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
  /** Your cost per image in €. Prices left of its break-even curve lose money. */
  unitCostEur?: number | null;
  /** Called on every move of the break-even handle. */
  onSetUnitCost?: (unitCostEur: number) => void;
  /** False hides competitors, agents and LumenFrame, leaving the bare grid and the cost floor. */
  revealed?: boolean;
  /** False hides the break-even handle and locks the cost floor. */
  costEditable?: boolean;
  /** Insight mode: the map can be dragged and zoomed, and agents can be hovered and opened. */
  insight?: boolean;
  onToggleInsight?: () => void;
  /** Live agent states, in the same order as liveRuns. */
  liveAgents?: AgentLiveState[];
  variants?: Variant[];
  /** Pipeline stage picked in insight mode. Agents in other stages fade. */
  phaseFilter?: CheckoutPhase | null;
  selectedAgentId?: string | null;
  onSelectAgent?: (runId: string | null) => void;
  /** Points the view must always show, for example every tested price. */
  focusPoints?: Array<{ pricePerImg: number; packImages: number }>;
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
const DEFAULT_CENTER_PACK = UNITS_AXIS.center;
const DEFAULT_SPAN_PACK = UNITS_AXIS.span;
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

/** The default view, grown so every focus point sits inside its inner 84%. Never shrinks. */
export function fitViewFor(
  sc: MapScaleConfig,
  points: Array<{ pricePerImg: number; packImages: number }>,
): Viewport {
  let minP = sc.defaultCenterPrice - sc.defaultSpanPrice / 2;
  let maxP = sc.defaultCenterPrice + sc.defaultSpanPrice / 2;
  const minV = DEFAULT_CENTER_PACK - DEFAULT_SPAN_PACK / 2;
  let maxV = DEFAULT_CENTER_PACK + DEFAULT_SPAN_PACK / 2;
  for (const pt of points) {
    if (!Number.isFinite(pt.pricePerImg) || !Number.isFinite(pt.packImages)) continue;
    const padP = (maxP - minP) * 0.08;
    const padV = (maxV - minV) * 0.08;
    if (pt.pricePerImg > maxP - padP) maxP = pt.pricePerImg + padP;
    if (pt.pricePerImg < minP + padP) minP = Math.max(0, pt.pricePerImg - padP);
    // The top edge carries the axis title, so a high pack gets twice the headroom.
    if (pt.packImages > maxV - padV * 2) maxV = pt.packImages + padV * 2;
  }
  return {
    centerPrice: (minP + maxP) / 2,
    centerPack: (minV + maxV) / 2,
    spanPrice: maxP - minP,
    spanPack: maxV - minV,
  };
}

function clampToFit(v: Viewport, fit: Viewport): Viewport {
  const spanPrice = Math.max(fit.spanPrice * INSIGHT_MIN_SPAN, Math.min(fit.spanPrice, v.spanPrice));
  const spanPack = Math.max(fit.spanPack * INSIGHT_MIN_SPAN, Math.min(fit.spanPack, v.spanPack));
  const clampAxis = (c: number, fitC: number, fitSpan: number, span: number) =>
    Math.max(
      fitC - fitSpan / 2 + span / 2 - fitSpan * PAN_SLACK,
      Math.min(fitC + fitSpan / 2 - span / 2 + fitSpan * PAN_SLACK, c),
    );
  return {
    centerPrice: clampAxis(v.centerPrice, fit.centerPrice, fit.spanPrice, spanPrice),
    centerPack: clampAxis(v.centerPack, fit.centerPack, fit.spanPack, spanPack),
    spanPrice,
    spanPack,
  };
}

export interface LossZoneGeometry {
  zonePoints: Array<[number, number]>;
  curvePoints: Array<[number, number]>;
}

/**
 * Intersects the break-even hyperbola with the viewport (plus an 8px bleed) so panning
 * never cuts off the bottom loss region or causes discrete sample jumps.
 */
export function computeLossZoneGeometry(
  unitCostEur: number,
  view: Viewport,
  w: number,
  h: number,
): LossZoneGeometry | null {
  if (!(w > 0 && h > 0 && view.spanPrice > 0 && view.spanPack > 0)) return null;

  const pad = 8;
  const xLeft = -pad;
  const xRight = w + pad;
  const yTop = -pad;
  const yBot = h + pad;

  const minPrice = view.centerPrice - view.spanPrice / 2;
  const maxPack = view.centerPack + view.spanPack / 2;
  const toX = (p: number) => ((p - minPrice) / view.spanPrice) * w;
  const toY = (n: number) => ((maxPack - n) / view.spanPack) * h;

  const pLeft = minPrice + (xLeft / w) * view.spanPrice;
  const pRight = minPrice + (xRight / w) * view.spanPrice;
  const nTop = maxPack - (yTop / h) * view.spanPack;
  const nBot = maxPack - (yBot / h) * view.spanPack;

  const keepRate = 1 - CREEM_FEE_PCT;
  const pInf = unitCostEur / keepRate;
  const priceAtPack = (n: number) => pInf + CREEM_FEE_FIXED_EUR / (n * keepRate);
  const packAtPrice = (p: number) => CREEM_FEE_FIXED_EUR / ((p - pInf) * keepRate);

  // Top-right is the most profitable corner; if even it loses money, the whole viewport is loss.
  if (nTop <= 0 || pRight <= pInf || priceAtPack(nTop) >= pRight) {
    return {
      zonePoints: [
        [xLeft, yTop],
        [xRight, yTop],
        [xRight, yBot],
        [xLeft, yBot],
      ],
      curvePoints: [],
    };
  }

  // Bottom-left is the least profitable corner; if even it is profitable, no loss zone is visible.
  if (nBot > 0 && pLeft > pInf && priceAtPack(nBot) <= pLeft) {
    return null;
  }

  const nHi = pLeft > pInf ? Math.min(nTop, packAtPrice(pLeft)) : nTop;
  const nAtRight = packAtPrice(pRight);
  const nLo = Math.max(nBot, nAtRight);
  if (!(nHi > nLo)) return null;

  // Sample uniformly in both pack and price so neither the steep top nor flat right tail kinks.
  const samples = 48;
  const pHi = priceAtPack(nHi);
  const pLo = priceAtPack(nLo);
  const packSamples: number[] = [nHi, nLo];
  for (let i = 1; i < samples; i++) {
    const t = i / samples;
    packSamples.push(nHi - t * (nHi - nLo));
    const p = pHi + t * (pLo - pHi);
    const nFromP = packAtPrice(p);
    if (Number.isFinite(nFromP) && nFromP > nLo && nFromP < nHi) {
      packSamples.push(nFromP);
    }
  }
  packSamples.sort((a, b) => b - a);

  const clampX = (x: number) => Math.max(xLeft, Math.min(xRight, x));
  const clampY = (y: number) => Math.max(yTop, Math.min(yBot, y));
  const curvePoints: Array<[number, number]> = [];
  let prevN = Number.POSITIVE_INFINITY;
  const eps = (nHi - nLo) * 1e-6;
  for (const n of packSamples) {
    if (prevN - n < eps && curvePoints.length > 0 && n !== nLo) continue;
    prevN = n;
    curvePoints.push([clampX(toX(priceAtPack(n))), clampY(toY(n))]);
  }
  if (curvePoints.length < 2) return null;

  const first = curvePoints[0];
  const last = curvePoints[curvePoints.length - 1];
  const zonePoints: Array<[number, number]> = [...curvePoints];
  if (last && last[1] < yBot - 0.01) {
    zonePoints.push([xRight, yBot]);
  }
  zonePoints.push([xLeft, yBot]);
  if (first && first[0] > xLeft + 0.01) {
    zonePoints.push([xLeft, yTop]);
  }

  return { zonePoints, curvePoints };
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
  unitCostEur = null,
  onSetUnitCost,
  revealed = true,
  costEditable = true,
  insight = false,
  onToggleInsight,
  liveAgents = [],
  variants = [],
  phaseFilter = null,
  selectedAgentId = null,
  onSelectAgent,
  focusPoints = [],
}: DynamicDitherMapProps) {
  const heatmapCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const swarmCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);

  const focusKey = focusPoints
    .map((p) => `${p.pricePerImg.toFixed(4)}:${Math.round(p.packImages)}`)
    .join("|");
  // biome-ignore lint/correctness/useExhaustiveDependencies: keyed on the rounded focus points
  const fitView = useMemo(() => fitViewFor(scale, focusPoints), [scale, focusKey]);

  // The view eases toward its target every frame; React state mirrors it for the DOM overlays.
  const targetViewRef = useRef<Viewport>(fitView);
  const curViewRef = useRef<Viewport>(fitView);
  const [view, setView] = useState<Viewport>(fitView);
  const [hovered, setHovered] = useState<{ id: string; x: number; y: number } | null>(null);
  const [panning, setPanning] = useState<boolean>(false);
  const panRef = useRef<{
    x: number;
    y: number;
    center: { price: number; pack: number };
    moved: boolean;
  } | null>(null);
  const pulseStartRef = useRef<number>(performance.now());
  const [dragMode, setDragMode] = useState<"none" | "cost">("none");
  const [localHoveredCompId, setLocalHoveredCompId] = useState<string | null>(null);
  const [draftCost, setDraftCost] = useState<number | null>(null);
  const draftCostRef = useRef<number | null>(null);
  const lossPatternId = useId();

  // Opening insight zooms in a little around the centre; closing it drifts back to the fitted view.
  useEffect(() => {
    if (!insight) {
      targetViewRef.current = fitView;
      return;
    }
    targetViewRef.current = clampToFit(
      {
        ...fitView,
        spanPrice: fitView.spanPrice * INSIGHT_OPEN_ZOOM,
        spanPack: fitView.spanPack * INSIGHT_OPEN_ZOOM,
      },
      fitView,
    );
  }, [insight, fitView]);

  const [stageSize, setStageSize] = useState<{ w: number; h: number }>({ w: 0, h: 0 });
  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const ro = new ResizeObserver(([entry]) => {
      if (entry) setStageSize({ w: entry.contentRect.width, h: entry.contentRect.height });
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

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
    fitView,
    liveAgents,
    phaseFilter,
    selectedAgentId,
    hoveredId: hovered?.id ?? null,
    triedHistory,
    isOptimizing,
    insight,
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
    fitView,
    liveAgents,
    phaseFilter,
    selectedAgentId,
    hoveredId: hovered?.id ?? null,
    triedHistory,
    isOptimizing,
    insight,
  };

  // A new optimizer step sends a pulse down the LumenFrame trail.
  useEffect(() => {
    if (stepVector) pulseStartRef.current = performance.now();
  }, [stepVector]);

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

  /**
   * The break-even handle travels a 45° screen diagonal out of the bottom-left corner.
   * `t` is the pixel distance along x; the point is (t, h - t). Cost rises monotonically along it.
   */
  const diagonalToWorld = (t: number, w: number, h: number) => ({
    pricePerImg: minPrice + (t / w) * (maxPrice - minPrice),
    packImages: maxPack - ((h - t) / h) * (maxPack - minPack),
  });

  const renderMonochromeContours = useCallback(
    (coarse: Float32Array, confirmed: boolean, focus: Float32Array | null) => {
      const canvas = heatmapCanvasRef.current;
      if (!canvas) return;
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      if (canvas.width !== DITHER_W || canvas.height !== DITHER_H) {
        canvas.width = DITHER_W;
        canvas.height = DITHER_H;
      }

      const all = ditherMask(coarse);
      const picked = focus ? ditherMask(focus) : null;
      const img = ctx.createImageData(DITHER_W, DITHER_H);
      const data = img.data;
      // Searching: obsidian black (#0B1220). Confirmed: Nordic pine emerald (#0B6E5B).
      const ink = confirmed ? [11, 110, 91] : [11, 18, 32];
      const faded = ink.map((c) => Math.round(255 + (c - 255) * FADED_HEAT));
      for (let i = 0; i < all.length; i++) {
        const p = i * 4;
        const color = picked ? (picked[i] ? ink : all[i] ? faded : null) : all[i] ? ink : null;
        data[p] = color?.[0] ?? 255;
        data[p + 1] = color?.[1] ?? 255;
        data[p + 2] = color?.[2] ?? 255;
        data[p + 3] = 255;
      }
      ctx.putImageData(img, 0, 0);
    },
    [],
  );

  // Constantly active 60fps herding swarm loop
  useEffect(() => {
    let rafId = 0;
    const coarse = new Float32Array(COARSE_W * COARSE_H);
    const coarseFocus = new Float32Array(COARSE_W * COARSE_H);
    const startTime = performance.now();
    let lastNow = startTime;
    let viewSynced = true;

    const tick = (now: number) => {
      const elapsedSec = (now - startTime) * 0.001;
      const dt = Math.min(0.05, (now - lastNow) / 1000);
      lastNow = now;
      const {
        day: curDay,
        offer: curOffer,
        competitors: curComps,
        scale: curScale,
        liveRuns: curRuns,
        empiricalBias: curBias,
        isConfirmed: curConfirmed,
        realOnly: curRealOnly,
        fitView: curFit,
        liveAgents: curAgents,
        phaseFilter: curFilter,
        selectedAgentId: curSelected,
        hoveredId: curHovered,
        triedHistory: curHistory,
        isOptimizing: curOptimizing,
        insight: curInsight,
      } = stateRef.current;

      const target = targetViewRef.current;
      const prevView = curViewRef.current;
      const k = 1 - Math.exp(-dt / VIEW_EASE_S);
      const eased: Viewport = {
        centerPrice: prevView.centerPrice + (target.centerPrice - prevView.centerPrice) * k,
        centerPack: prevView.centerPack + (target.centerPack - prevView.centerPack) * k,
        spanPrice: prevView.spanPrice + (target.spanPrice - prevView.spanPrice) * k,
        spanPack: prevView.spanPack + (target.spanPack - prevView.spanPack) * k,
      };
      const settled =
        Math.abs(eased.centerPrice - target.centerPrice) < target.spanPrice * 5e-4 &&
        Math.abs(eased.centerPack - target.centerPack) < target.spanPack * 5e-4 &&
        Math.abs(eased.spanPrice - target.spanPrice) < target.spanPrice * 5e-4 &&
        Math.abs(eased.spanPack - target.spanPack) < target.spanPack * 5e-4;
      const curView = settled ? target : eased;
      curViewRef.current = curView;
      if (!settled) {
        setView(curView);
        viewSynced = false;
      } else if (!viewSynced) {
        setView(curView);
        viewSynced = true;
      }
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

        // Once confirmed the agents settle and stand still; only the heat keeps breathing (see the splat).
        const wanderAmp = curConfirmed ? 0 : 1;
        const wanderP =
          Math.sin(elapsedSec * 1.15 + seed.wanderPhase) * curScale.defaultSpanPrice * 0.022 * wanderAmp;
        const wanderV = Math.cos(elapsedSec * 0.92 + seed.wanderPhase * 1.3) * 11 * wanderAmp;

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
      coarseFocus.fill(0);
      // Blobs are sized in world units, so zooming scales the herd's shape instead of splitting it
      // into bubbles. The dither grid stays in screen pixels, so its dots stay small.
      const zoomX = curFit.spanPrice / spanP;
      const zoomY = curFit.spanPack / spanV;
      const radX = Math.ceil(8 * zoomX);
      const radY = Math.ceil(7 * zoomY);
      const splatWeight = curRealOnly ? 0.055 * Math.min(4.2, 100 / Math.max(8, activeCount)) : 0.055;

      for (let i = 0; i < activeCount; i++) {
        const pt = particles[i];
        if (!pt) continue;
        const heatSeed = AGENT_SEEDS[i];
        const breatheP =
          curConfirmed && heatSeed
            ? Math.sin(elapsedSec * 1.15 + heatSeed.wanderPhase) * curScale.defaultSpanPrice * 0.014
            : 0;
        const breatheV =
          curConfirmed && heatSeed ? Math.cos(elapsedSec * 0.92 + heatSeed.wanderPhase * 1.3) * 7 : 0;
        const gx = ((pt.price + breatheP - vMinP) / spanP) * (COARSE_W - 1);
        const gy = ((vMaxV - pt.pack - breatheV) / spanV) * (COARSE_H - 1);
        const heatAgent = curAgents[i];
        const inFocus = Boolean(curFilter && heatAgent && pipelinePhase(heatAgent) === curFilter);

        const ix0 = Math.max(0, Math.floor(gx - radX));
        const ix1 = Math.min(COARSE_W - 1, Math.ceil(gx + radX));
        const iy0 = Math.max(0, Math.floor(gy - radY));
        const iy1 = Math.min(COARSE_H - 1, Math.ceil(gy + radY));

        for (let cy = iy0; cy <= iy1; cy++) {
          const dy = (cy - gy) / (4.2 * zoomY);
          const dy2 = dy * dy;
          const rowOff = cy * COARSE_W;
          for (let cx = ix0; cx <= ix1; cx++) {
            const dx = (cx - gx) / (4.8 * zoomX);
            const d2 = dx * dx + dy2;
            if (d2 < 3.4) {
              const add = Math.exp(-d2 * 1.1) * splatWeight;
              coarse[rowOff + cx] = (coarse[rowOff + cx] ?? 0) + add;
              if (inFocus) coarseFocus[rowOff + cx] = (coarseFocus[rowOff + cx] ?? 0) + add;
            }
          }
        }
      }

      for (let j = 0; j < coarse.length; j++) {
        coarse[j] = 1 - Math.exp(-(coarse[j] ?? 0) * 1.35);
        coarseFocus[j] = 1 - Math.exp(-(coarseFocus[j] ?? 0) * 1.35);
      }

      renderMonochromeContours(coarse, curConfirmed, curFilter ? coarseFocus : null);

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
          const toX = (price: number) => ((price - vMinP) / spanP) * rw;
          const toY = (pack: number) => ((vMaxV - pack) / spanV) * rh;
          const cell = Math.max(2, Math.round(2 * dpr));

          drawDitherTrail(
            sctx,
            [
              ...[...curHistory]
                .reverse()
                .slice(-TRAIL_STEPS)
                .map((h) => [toX(h.pricePerImg), toY(h.packImages)] as [number, number]),
              [toX(curOffer.pricePerImg), toY(curOffer.packImages)],
            ],
            cell,
            youColor,
            curOptimizing ? (now - pulseStartRef.current) / 1000 : -1,
          );

          // Lines from the opened agent to every vendor it is comparing.
          const selectedIdx = curSelected ? curAgents.findIndex((a) => a.run_id === curSelected) : -1;
          const selectedAgent = selectedIdx >= 0 ? curAgents[selectedIdx] : undefined;
          const selectedPt =
            selectedIdx >= 0 && selectedIdx < activeCount ? particles[selectedIdx] : undefined;
          // In insight mode, every agent weighing LumenFrame shows its line to it, selected or not.
          if (curInsight) {
            const lx = toX(curOffer.pricePerImg);
            const ly = toY(curOffer.packImages);
            for (let i = 0; i < activeCount; i++) {
              const agent = curAgents[i];
              const pt = particles[i];
              if (!agent || !pt || !isWeighingTarget(agent)) continue;
              if (agent.run_id === curSelected && pipelinePhase(agent) === "comparing") continue;
              if (curFilter && pipelinePhase(agent) !== curFilter) continue;
              drawPixelLine(sctx, toX(pt.price), toY(pt.pack), lx, ly, cell, youTrail, elapsedSec);
            }
          }

          if (selectedAgent && selectedPt && pipelinePhase(selectedAgent) === "comparing") {
            const ax = toX(selectedPt.price);
            const ay = toY(selectedPt.pack);
            for (const vendor of comparedVendors(selectedAgent)) {
              let bx: number | null = null;
              let by: number | null = null;
              if (TARGET_NAME_RE.test(vendor)) {
                bx = toX(curOffer.pricePerImg);
                by = toY(curOffer.packImages);
              } else {
                const id = matchCompetitorId(vendor, curComps);
                const comp = id ? resolvedComps.find((c) => c.id === id) : undefined;
                if (comp) {
                  bx = toX(comp.currentPricePerImg);
                  by = toY(comp.currentPackImages);
                }
              }
              if (bx !== null && by !== null) {
                drawPixelLine(sctx, ax, ay, bx, by, cell, youColor, elapsedSec);
              }
            }
          }

          for (let i = 0; i < activeCount; i++) {
            const pt = particles[i];
            if (!pt) continue;
            const x = ((pt.price - vMinP) / spanP) * rw;
            const y = ((vMaxV - pt.pack) / spanV) * rh;
            if (x < -12 || x > rw + 12 || y < -12 || y > rh + 12) continue;
            const agent = curAgents[i];
            const inFilter = !curFilter || (agent ? pipelinePhase(agent) === curFilter : false);
            const isSelected = Boolean(agent && agent.run_id === curSelected);
            const isHovered = Boolean(agent && agent.run_id === curHovered);
            sctx.globalAlpha = inFilter || isSelected ? 1 : 0.14;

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

            const radius =
              (pt.isRealRun ? 3.8 : pt.chosen === "you" ? 2.7 : 2.3) *
              dpr *
              (isHovered || isSelected ? 1.35 : 1);
            sctx.beginPath();
            sctx.arc(x, y, radius, 0, Math.PI * 2);
            sctx.fillStyle = pt.chosen === "you" ? youColor : otherColor;
            sctx.fill();
            sctx.strokeStyle = "#FFFFFF";
            sctx.lineWidth = (pt.isRealRun ? 1.3 : 0.8) * dpr;
            sctx.stroke();
            if (isSelected) {
              sctx.beginPath();
              sctx.arc(x, y, radius + 4 * dpr, 0, Math.PI * 2);
              sctx.strokeStyle = youColor;
              sctx.lineWidth = 1.5 * dpr;
              sctx.setLineDash([2 * dpr, 2 * dpr]);
              sctx.stroke();
              sctx.setLineDash([]);
            }
          }
          sctx.globalAlpha = 1;
        }
      }

      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, [renderMonochromeContours]);

  function handleCostDown(e: React.PointerEvent<HTMLButtonElement>) {
    if (!onSetUnitCost || !costEditable || unitCostEur === null) return;
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    draftCostRef.current = unitCostEur;
    setDraftCost(unitCostEur);
    setDragMode("cost");
  }

  /** Index of the live agent under a stage point, or -1. Uses the eased view, like the canvas. */
  function agentIndexAt(px: number, py: number, w: number, h: number): number {
    const particles = particlesRef.current;
    if (!particles) return -1;
    const v = curViewRef.current;
    const count = Math.min(particles.length, liveRuns.length, liveAgents.length);
    let best = -1;
    let bestD = HIT_RADIUS_PX * HIT_RADIUS_PX;
    for (let i = 0; i < count; i++) {
      const pt = particles[i];
      if (!pt) continue;
      const x = ((pt.price - (v.centerPrice - v.spanPrice / 2)) / v.spanPrice) * w;
      const y = ((v.centerPack + v.spanPack / 2 - pt.pack) / v.spanPack) * h;
      const d = (x - px) ** 2 + (y - py) ** 2;
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    }
    return best;
  }

  function handleStageDown(e: React.PointerEvent<HTMLElement>) {
    if (!insight || dragMode !== "none") return;
    if ((e.target as HTMLElement).closest("button, .comp-marker, .you-marker, .agent-insight")) return;
    const v = targetViewRef.current;
    panRef.current = {
      x: e.clientX,
      y: e.clientY,
      center: { price: v.centerPrice, pack: v.centerPack },
      moved: false,
    };
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Some pointers cannot be captured; the pan still works while the pointer stays on the map.
    }
  }

  function handlePointerMove(e: React.PointerEvent<HTMLElement>) {
    const rect = stageRef.current?.getBoundingClientRect();
    const pan = panRef.current;
    if (pan && rect && rect.width > 0) {
      const dx = e.clientX - pan.x;
      const dy = e.clientY - pan.y;
      if (!pan.moved && Math.hypot(dx, dy) > 4) {
        pan.moved = true;
        setPanning(true);
        setHovered(null);
      }
      if (pan.moved) {
        const t = targetViewRef.current;
        targetViewRef.current = clampToFit(
          {
            ...t,
            centerPrice: pan.center.price - (dx / rect.width) * t.spanPrice,
            centerPack: pan.center.pack + (dy / rect.height) * t.spanPack,
          },
          fitView,
        );
      }
      return;
    }
    if (insight && dragMode === "none" && rect) {
      const px = e.clientX - rect.left;
      const py = e.clientY - rect.top;
      const idx = agentIndexAt(px, py, rect.width, rect.height);
      const agent = idx >= 0 ? liveAgents[idx] : undefined;
      if (agent) setHovered({ id: agent.run_id, x: px, y: py });
      else if (hovered) setHovered(null);
    }
    if (dragMode === "cost") {
      const rect = stageRef.current?.getBoundingClientRect();
      if (!rect || rect.width === 0 || rect.height === 0) return;
      const px = e.clientX - rect.left;
      const py = e.clientY - rect.top;
      const t = Math.max(2, Math.min(Math.min(rect.width, rect.height) - 2, (px + rect.height - py) / 2));
      const pt = diagonalToWorld(t, rect.width, rect.height);
      const next = Math.min(scale.maxPrice, roundCost(unitCostThroughPoint(pt.pricePerImg, pt.packImages)));
      draftCostRef.current = next;
      setDraftCost(next);
      onSetUnitCost?.(next);
      return;
    }
  }

  function handlePointerUp(e: React.PointerEvent<HTMLElement>) {
    const pan = panRef.current;
    if (pan) {
      panRef.current = null;
      setPanning(false);
      try {
        e.currentTarget.releasePointerCapture(e.pointerId);
      } catch {
        // ignore
      }
      if (!pan.moved) {
        const rect = stageRef.current?.getBoundingClientRect();
        if (rect) {
          const idx = agentIndexAt(e.clientX - rect.left, e.clientY - rect.top, rect.width, rect.height);
          onSelectAgent?.(idx >= 0 ? (liveAgents[idx]?.run_id ?? null) : null);
        }
      }
      return;
    }
    const committed = draftCostRef.current;
    draftCostRef.current = null;
    if (committed !== null) {
      setDraftCost(null);
      if (committed !== unitCostEur) onSetUnitCost?.(committed);
    }
    if (dragMode !== "none") {
      try {
        e.currentTarget.releasePointerCapture(e.pointerId);
      } catch {
        // ignore
      }
      setDragMode("none");
    }
  }

  // Picking a pipeline stage eases the view to where that stage's agents are.
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs when the picked stage changes, not on every agent update
  useEffect(() => {
    if (!insight || !phaseFilter) return;
    const particles = particlesRef.current;
    if (!particles) return;
    const count = Math.min(particles.length, liveRuns.length, liveAgents.length);
    let minP = Number.POSITIVE_INFINITY;
    let maxP = Number.NEGATIVE_INFINITY;
    let minV = Number.POSITIVE_INFINITY;
    let maxV = Number.NEGATIVE_INFINITY;
    for (let i = 0; i < count; i++) {
      const agent = liveAgents[i];
      const pt = particles[i];
      if (!agent || !pt || pipelinePhase(agent) !== phaseFilter) continue;
      minP = Math.min(minP, pt.price);
      maxP = Math.max(maxP, pt.price);
      minV = Math.min(minV, pt.pack);
      maxV = Math.max(maxV, pt.pack);
    }
    if (!Number.isFinite(minP)) return;
    const zoom = Math.min(
      1,
      Math.max(
        INSIGHT_MIN_SPAN + 0.1,
        ((maxP - minP) * 1.8) / fitView.spanPrice,
        ((maxV - minV) * 1.8) / fitView.spanPack,
      ),
    );
    targetViewRef.current = clampToFit(
      {
        centerPrice: (minP + maxP) / 2,
        centerPack: (minV + maxV) / 2,
        spanPrice: fitView.spanPrice * zoom,
        spanPack: fitView.spanPack * zoom,
      },
      fitView,
    );
  }, [insight, phaseFilter]);

  // Wheel zoom in insight mode, around the cursor. The view eases to the new target.
  useEffect(() => {
    const el = stageRef.current;
    if (!el || !insight) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const rect = el.getBoundingClientRect();
      const nx = (e.clientX - rect.left) / rect.width;
      const ny = (e.clientY - rect.top) / rect.height;
      const t = targetViewRef.current;
      const factor = Math.exp(Math.max(-60, Math.min(60, e.deltaY)) * 0.004);
      const anchorPrice = t.centerPrice - t.spanPrice / 2 + nx * t.spanPrice;
      const anchorPack = t.centerPack + t.spanPack / 2 - ny * t.spanPack;
      const spanPrice = t.spanPrice * factor;
      const spanPack = t.spanPack * factor;
      targetViewRef.current = clampToFit(
        {
          centerPrice: anchorPrice + (0.5 - nx) * spanPrice,
          centerPack: anchorPack - (0.5 - ny) * spanPack,
          spanPrice,
          spanPack,
        },
        fitView,
      );
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [insight, fitView]);

  const offerScreen = worldToPct(offer.pricePerImg, offer.packImages);
  const resolvedCompetitors = competitors.map((c) => getCompetitorAtDay(c, day));
  const { ticks: priceTicks, step: priceTickStep } = computeNiceTicks(minPrice, maxPrice, 6, 0.002, 0.002);
  const { ticks: packTicks } = computeNiceTicks(minPack, maxPack, 5, 10, 5);
  const priceDecimals = priceTickStep < 0.01 ? 3 : 2;
  const activeHoveredCompId = dragMode === "none" ? (hoveredCompetitorId ?? localHoveredCompId) : null;

  const lineAccent = isConfirmed ? "#0B6E5B" : "#1D4ED8";

  const floorCost = draftCost ?? unitCostEur;
  const toPoints = (pts: Array<[number, number]>) =>
    pts.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(" ");
  const lossGeometry =
    floorCost !== null && stageSize.w > 0 && stageSize.h > 0
      ? computeLossZoneGeometry(floorCost, view, stageSize.w, stageSize.h)
      : null;
  const floorZone =
    lossGeometry && lossGeometry.zonePoints.length >= 3 ? toPoints(lossGeometry.zonePoints) : null;
  const floorCurve = lossGeometry && lossGeometry.curvePoints.length >= 2 ? lossGeometry.curvePoints : null;
  const diagonalLen = Math.min(stageSize.w, stageSize.h);
  const floorHandle =
    floorCost !== null && diagonalLen > 0
      ? (() => {
          const { w, h } = stageSize;
          const curveRightOfDiagonal = (t: number) => {
            const pt = diagonalToWorld(t, w, h);
            return breakEvenPricePerImg(floorCost, Math.max(1, pt.packImages)) > pt.pricePerImg;
          };
          let lo = 0;
          let hi = diagonalLen;
          if (curveRightOfDiagonal(hi)) lo = hi;
          for (let i = 0; i < 32 && hi - lo > 0.25; i++) {
            const mid = (lo + hi) / 2;
            if (curveRightOfDiagonal(mid)) lo = mid;
            else hi = mid;
          }
          const t = (lo + hi) / 2;
          return { xPct: (t / w) * 100, yPct: ((h - t) / h) * 100 };
        })()
      : null;

  return (
    <div
      ref={stageRef}
      className={`dither-map ${isConfirmed ? "is-confirmed" : ""} ${revealed ? "" : "is-empty"} ${insight ? "is-insight" : ""} ${panning ? "is-panning" : ""} ${hovered ? "is-over-agent" : ""}`}
      onPointerDown={handleStageDown}
      onPointerMove={handlePointerMove}
      onPointerLeave={() => setHovered(null)}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerUp}
    >
      <canvas ref={heatmapCanvasRef} className="dither-canvas" />
      <canvas ref={swarmCanvasRef} className="swarm-canvas" />

      {/* Lines only in preserveAspectRatio="none" SVG (all dots live in DOM so circles stay 100% round!) */}
      <svg className="map-svg" viewBox="0 0 1000 1000" preserveAspectRatio="none" aria-hidden="true">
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

        <g
          className="offer-guides"
          stroke={lineAccent}
          strokeOpacity="0.22"
          strokeWidth="1"
          strokeDasharray="3 4"
        >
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

      {stageSize.w > 0 && stageSize.h > 0 && (floorZone || costEditable) ? (
        <svg
          className="loss-zone"
          viewBox={`0 0 ${stageSize.w} ${stageSize.h}`}
          preserveAspectRatio="none"
          aria-hidden="true"
        >
          <defs>
            <pattern id={lossPatternId} width="5" height="5" patternUnits="userSpaceOnUse">
              <rect width="2" height="2" fill="#C93A2B" />
            </pattern>
          </defs>
          {floorZone ? (
            <>
              <polygon points={floorZone} fill="#C93A2B" fillOpacity="0.06" />
              <polygon points={floorZone} fill={`url(#${lossPatternId})`} fillOpacity="0.55" />
            </>
          ) : null}
          {costEditable ? (
            <line
              x1={0}
              y1={stageSize.h}
              x2={diagonalLen}
              y2={stageSize.h - diagonalLen}
              stroke="#C93A2B"
              strokeOpacity="0.4"
              strokeWidth="1.5"
              strokeDasharray="2 7"
              strokeLinecap="round"
            />
          ) : null}
          {floorCurve ? (
            <>
              <polyline
                points={toPoints(floorCurve)}
                fill="none"
                stroke="#FFFFFF"
                strokeWidth="6"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
              <polyline
                points={toPoints(floorCurve)}
                fill="none"
                stroke="#C93A2B"
                strokeWidth="2.5"
                strokeDasharray="0.1 6"
                strokeLinecap="round"
              />
            </>
          ) : null}
        </svg>
      ) : null}

      {costEditable && floorHandle && floorCost !== null ? (
        <button
          type="button"
          data-handle="cost"
          className={`cost-handle ${dragMode === "cost" ? "dragging" : ""}`}
          style={{ left: `${floorHandle.xPct}%`, top: `${floorHandle.yPct}%` }}
          onPointerDown={handleCostDown}
          aria-label={`Break-even line at ${formatUnitPrice(floorCost)} cost per ${UNIT.singular}. Drag along the diagonal to change.`}
        >
          <span className="cost-knob" aria-hidden="true">
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
              <path
                d="M2.5 8 H13.5 M2.5 8 L5.5 5 M2.5 8 L5.5 11 M13.5 8 L10.5 5 M13.5 8 L10.5 11"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </span>
          <span className={`cost-chip mono ${floorHandle.xPct > 75 ? "flip" : ""}`}>
            <span className="cost-chip-k">BREAK-EVEN · YOUR COST</span>
            <span className="cost-chip-v">{formatPerUnit(floorCost)}</span>
          </span>
        </button>
      ) : null}

      {/* Bold Axes */}
      <div className="axis-y mono" aria-hidden="true">
        <span className="axis-title-y">PACK SIZE ({UNIT.plural.toUpperCase()}) ↑</span>
        {packTicks.map((v) => {
          const { yPct } = worldToPct(minPrice, v);
          if (yPct < 9 || yPct > 88) return null;
          return (
            <span key={v} className="axis-label-y" style={{ top: `${yPct}%` }}>
              {Math.round(v)} {UNIT.short}
            </span>
          );
        })}
      </div>

      <div className="axis-x mono" aria-hidden="true">
        <span className="axis-title-x">
          PRICE PER {UNIT.singular.toUpperCase()} ({CURRENCY_SYMBOL.trim()} / {UNIT.short.toUpperCase()}) →
        </span>
        {priceTicks.map((p) => {
          const { xPct } = worldToPct(p, minPack);
          if (xPct < 6 || xPct > 94) return null;
          return (
            <span key={p} className="axis-label-x" style={{ left: `${xPct}%` }}>
              {formatUnitPrice(p, priceDecimals)}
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
      <div
        data-handle="offer"
        className={`you-marker ${isOptimizing ? "is-searching" : ""} ${isConfirmed ? "is-confirmed" : ""}`}
        style={{ left: `${offerScreen.xPct}%`, top: `${offerScreen.yPct}%` }}
        role="img"
        aria-label={`${PRODUCT_NAME} at ${formatUnitPrice(offer.pricePerImg)} per ${UNIT.singular}`}
      >
        <span className="you-pulse-halo" />
        <span className="you-icon-box">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <rect x="4" y="4" width="16" height="16" stroke="#FFFFFF" strokeWidth="2.2" />
            <circle cx="12" cy="12" r="3.5" fill="#FFFFFF" />
          </svg>
        </span>
        <span className={`you-card mono ${offerScreen.xPct > 68 ? "flip" : ""}`}>
          <span className="you-k">
            {PRODUCT_NAME_UPPER} · {isConfirmed ? "CONFIRMED" : "OPTIMIZING"}
          </span>
          <span className="you-v">
            {formatPerUnit(offer.pricePerImg)} · {formatOfferHeadline(offer)}
          </span>
        </span>
      </div>

      {onToggleInsight && revealed ? (
        <button
          type="button"
          className={`lens-btn ${insight ? "is-on" : ""}`}
          onClick={onToggleInsight}
          aria-pressed={insight}
          aria-label={insight ? "Leave insight mode" : "Inspect the agents (search powered by Keenable)"}
          title={insight ? "Leave insight mode (Esc)" : "Inspect the agents · search powered by Keenable"}
        >
          {/* A magnifier with the Keenable mark in its glass: the agents search the web with Keenable. */}
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <circle cx="10" cy="10" r="7.6" fill="#ffffff" stroke="currentColor" strokeWidth="1.8" />
            <image href="/logos/keenable-mark.png" x="4.6" y="4.6" width="10.8" height="10.8" />
            <path d="M15.6 15.6 L21.5 21.5" stroke="currentColor" strokeWidth="2.4" strokeLinecap="square" />
          </svg>
        </button>
      ) : null}

      {insight && hovered && hovered.id !== selectedAgentId
        ? (() => {
            const agent = liveAgents.find((a) => a.run_id === hovered.id);
            if (!agent) return null;
            const flip = hovered.x > stageSize.w - 300;
            return (
              <div
                className={`agent-hover ${flip ? "flip" : ""}`}
                style={{ left: hovered.x, top: hovered.y }}
                role="tooltip"
              >
                <span className="ah-phase mono">{pipelinePhase(agent).toUpperCase()}</span>
                <span className="ah-line">{agentHeadline(agent)}</span>
                {agent.thought ? <span className="ah-thought">“{agent.thought}”</span> : null}
              </div>
            );
          })()
        : null}

      {insight && selectedAgentId
        ? (() => {
            const agent = liveAgents.find((a) => a.run_id === selectedAgentId);
            if (!agent) return null;
            return (
              <AgentInsightPanel
                agent={agent}
                competitors={resolvedCompetitors}
                variants={variants}
                onClose={() => onSelectAgent?.(null)}
              />
            );
          })()
        : null}
    </div>
  );
}

/** A Bayer-dithered pixel band along the LumenFrame path, densest at the marker. A pulse runs toward it. */
function drawDitherTrail(
  ctx: CanvasRenderingContext2D,
  pts: Array<[number, number]>,
  cell: number,
  color: string,
  pulseSec: number,
): void {
  if (pts.length < 2) return;
  const segs: Array<{ ax: number; ay: number; bx: number; by: number; len: number }> = [];
  let total = 0;
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i];
    const b = pts[i + 1];
    if (!a || !b) continue;
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (len < 0.5) continue;
    segs.push({ ax: a[0], ay: a[1], bx: b[0], by: b[1], len });
    total += len;
  }
  if (total < cell * 3) return;
  const fadeLen = Math.min(total, 260 * cell);
  const pulseAt = pulseSec >= 0 && pulseSec < 1.6 ? total * (pulseSec / 1.6) : -1;
  ctx.fillStyle = color;
  let walked = 0;
  for (const seg of segs) {
    const ux = (seg.bx - seg.ax) / seg.len;
    const uy = (seg.by - seg.ay) / seg.len;
    for (let d = 0; d < seg.len; d += cell * 0.7) {
      const fromHead = total - (walked + d);
      if (fromHead > fadeLen) continue;
      const fade = 1 - fromHead / fadeLen;
      let density = 0.12 + 0.78 * fade * fade;
      if (pulseAt >= 0) {
        const off = (walked + d - pulseAt) / (cell * 9);
        density += Math.exp(-off * off) * 0.55;
      }
      const x = seg.ax + ux * d;
      const y = seg.ay + uy * d;
      for (const k of [-1, 0, 1]) {
        const gx = Math.round((x - uy * k * cell) / cell);
        const gy = Math.round((y + ux * k * cell) / cell);
        const threshold = ((BAYER4[(gy & 3) * 4 + (gx & 3)] ?? 0) + 0.5) / 16;
        if (density * (k === 0 ? 1 : 0.5) > threshold) ctx.fillRect(gx * cell, gy * cell, cell, cell);
      }
    }
    walked += seg.len;
  }
  // Each earlier price is a small hollow square.
  for (const [x, y] of pts.slice(0, -1)) {
    ctx.fillRect(Math.round(x - cell * 1.5), Math.round(y - cell * 1.5), cell * 3, cell * 3);
    ctx.clearRect(Math.round(x - cell * 0.5), Math.round(y - cell * 0.5), cell, cell);
  }
}

/** A marching dotted pixel line from an agent to a vendor it compares. */
/** True while an agent compares or considers LumenFrame, by name or by its current leaning. */
function isWeighingTarget(a: AgentLiveState): boolean {
  const phase = pipelinePhase(a);
  if (phase !== "comparing" && phase !== "considering") return false;
  if (a.inclination.vendor && TARGET_NAME_RE.test(a.inclination.vendor)) return true;
  return comparedVendors(a).some((v) => TARGET_NAME_RE.test(v));
}

function drawPixelLine(
  ctx: CanvasRenderingContext2D,
  ax: number,
  ay: number,
  bx: number,
  by: number,
  cell: number,
  color: string,
  t: number,
): void {
  const len = Math.hypot(bx - ax, by - ay);
  if (len < cell * 2) return;
  const ux = (bx - ax) / len;
  const uy = (by - ay) / len;
  const gap = cell * 3;
  const offset = (t * cell * 10) % gap;
  ctx.fillStyle = color;
  for (let d = offset; d < len; d += gap) {
    ctx.fillRect(Math.round(ax + ux * d - cell / 2), Math.round(ay + uy * d - cell / 2), cell, cell);
  }
}

/** Atkinson-dithers a coarse density grid into the screen-sized 1-bit mask: 1 = ink. */
function ditherMask(coarse: Float32Array): Uint8Array {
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
      const d = Math.min(1, (c00 * (1 - fx) + c10 * fx) * (1 - fy) + (c01 * (1 - fx) + c11 * fx) * fy);
      const contour =
        Math.abs(d - 0.18) < 0.014 ||
        Math.abs(d - 0.36) < 0.015 ||
        Math.abs(d - 0.56) < 0.016 ||
        Math.abs(d - 0.76) < 0.016
          ? -0.34
          : 0;
      lum[y * DITHER_W + x] = Math.max(0.05, Math.min(0.995, 0.992 - d * 0.68 + contour));
    }
  }
  const mask = new Uint8Array(DITHER_W * DITHER_H);
  for (let y = 0; y < DITHER_H; y++) {
    for (let x = 0; x < DITHER_W; x++) {
      const i = y * DITHER_W + x;
      const oldVal = lum[i] ?? 1;
      const newVal = oldVal < 0.55 ? 0 : 1;
      const err = (oldVal - newVal) / 8;
      mask[i] = newVal === 0 ? 1 : 0;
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
  return mask;
}
