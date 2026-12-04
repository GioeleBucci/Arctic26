import { useEffect, useRef } from "react";

const W = 320;
const H = 180;
/** How long the dither takes to crawl from the centre to the corners when the hero leaves. */
export const HERO_LEAVE_MS = 900;

/** Normalised distance from the screen centre: 0 at the centre, 1 at the corners. */
export function radialDistance(nx: number, ny: number): number {
  return Math.hypot((nx - 0.5) * 2, (ny - 0.5) * 2) / Math.SQRT2;
}

export function easeInOut(t: number): number {
  return t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2;
}

/**
 * Full-bleed animated Atkinson 1-bit dithered Nordic glacier & contour shader
 * used as atmospheric background embellishment for the opening hero.
 */
export function HeroShaderCanvas({ leaving = false }: { leaving?: boolean }) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const leavingAtRef = useRef<number | null>(null);
  if (leaving && leavingAtRef.current === null) leavingAtRef.current = performance.now();
  if (!leaving) leavingAtRef.current = null;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    canvas.width = W;
    canvas.height = H;

    const lum = new Float32Array(W * H);
    const img = ctx.createImageData(W, H);
    const data = img.data;

    let rafId = 0;
    let lastFrame = 0;
    const start = performance.now();

    const render = (now: number) => {
      const leftAt = leavingAtRef.current;
      // Calm ~24 fps while idle; every frame while the dither crawls out.
      if (leftAt === null && now - lastFrame < 42) {
        rafId = window.requestAnimationFrame(render);
        return;
      }
      lastFrame = now;

      const t = (now - start) * 0.00055;
      // Leaving: a clear disc grows from the centre and pushes a ring of ink out to the corners.
      const front = leftAt === null ? -1 : easeInOut(Math.min(1, (now - leftAt) / HERO_LEAVE_MS)) * 1.3;

      for (let y = 0; y < H; y++) {
        const ny = y / H;
        for (let x = 0; x < W; x++) {
          const nx = x / W;

          // Layered drifting alpine wave interference shader
          const w1 = Math.sin(nx * 6.2 + t * 1.4 + Math.cos(ny * 4.1 - t * 0.8) * 1.3);
          const w2 = Math.cos(nx * 4.4 - ny * 5.2 + t * 1.1);
          const w3 = Math.sin(nx * 9.5 + ny * 3.8 - t * 1.6) * 0.45;
          const field = (w1 + w2 + w3) * 0.22 + 0.5;

          // Crisp topographic iso-contour bands
          const band = Math.abs(((field * 6.0) % 1) - 0.5);
          const contour = band < 0.065 ? -0.32 : 0;

          // Keep center clear snow-white so hero typography & CTA sit with razor contrast
          const cx = (nx - 0.5) / 0.34;
          const cy = (ny - 0.48) / 0.32;
          const centerClear = Math.exp(-(cx * cx + cy * cy)) * 0.72;

          // Gentle darker glacial framing along outer perimeter & bottom ridges
          const edgeDensity = Math.min(1, Math.hypot((nx - 0.5) * 1.45, (ny - 0.48) * 1.35)) * 0.38;

          let tone = 0.96 - edgeDensity - field * 0.14 + contour + centerClear;
          if (front >= 0) {
            const r = radialDistance(nx, ny);
            const ring = (r - front) / 0.07;
            tone = r < front - 0.05 ? 1 : tone - 0.55 * Math.exp(-ring * ring);
          }
          lum[y * W + x] = Math.max(0.12, Math.min(front >= 0 ? 1 : 0.995, tone));
        }
      }

      // Atkinson 1-bit dithering in deep Nordic fjord ink (#0D1A2D) on snow (#F6F8FB)
      for (let y = 0; y < H; y++) {
        for (let x = 0; x < W; x++) {
          const i = y * W + x;
          const oldVal = lum[i] ?? 1;
          const newVal = oldVal < 0.55 ? 0 : 1;
          const err = (oldVal - newVal) / 8;

          const p = i * 4;
          if (newVal === 0) {
            data[p] = 15;
            data[p + 1] = 28;
            data[p + 2] = 52;
            data[p + 3] = 255;
          } else {
            data[p] = 246;
            data[p + 1] = 248;
            data[p + 2] = 251;
            data[p + 3] = 255;
          }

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
      rafId = window.requestAnimationFrame(render);
    };

    rafId = window.requestAnimationFrame(render);
    return () => window.cancelAnimationFrame(rafId);
  }, []);

  return <canvas ref={canvasRef} className="hero-shader-canvas" />;
}
