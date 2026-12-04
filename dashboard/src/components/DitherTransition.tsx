import { useEffect, useRef } from "react";
import { easeInOut, radialDistance } from "./HeroShaderCanvas.tsx";

const W = 240;
const H = 135;
const COVER_MS = 420;
const REVEAL_MS = 700;

/**
 * Full-screen dithered curtain for switching views on the map page, in the hero's style.
 * The dither closes in from the edges, the view swaps under it, then it crawls out from the centre.
 */
export function DitherTransition({
  runId,
  onCovered,
  onDone,
}: {
  /** A new id starts a transition. */
  runId: number;
  onCovered: () => void;
  onDone: () => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const callbacks = useRef({ onCovered, onDone });
  callbacks.current = { onCovered, onDone };

  // biome-ignore lint/correctness/useExhaustiveDependencies: one animation per runId
  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    canvas.width = W;
    canvas.height = H;
    const lum = new Float32Array(W * H);
    const covered = new Uint8Array(W * H);
    const img = ctx.createImageData(W, H);
    const data = img.data;
    const start = performance.now();
    let swapped = false;
    let rafId = 0;

    const frame = (now: number) => {
      const elapsed = now - start;
      const closing = elapsed < COVER_MS;
      if (!closing && !swapped) {
        swapped = true;
        callbacks.current.onCovered();
      }
      const p = closing ? elapsed / COVER_MS : Math.min(1, (elapsed - COVER_MS) / REVEAL_MS);
      // Closing: the clear disc shrinks to nothing. Opening: it grows past the corners.
      const front = (closing ? 1 - easeInOut(p) : easeInOut(p)) * 1.3;
      const t = now * 0.0006;

      for (let y = 0; y < H; y++) {
        const ny = y / H;
        for (let x = 0; x < W; x++) {
          const nx = x / W;
          const i = y * W + x;
          const r = radialDistance(nx, ny);
          if (r < front - 0.05) {
            covered[i] = 0;
            lum[i] = 1;
            continue;
          }
          covered[i] = 1;
          const field = Math.sin(nx * 7.1 + t) * Math.cos(ny * 5.3 - t * 0.7) * 0.5 + 0.5;
          const ring = (r - front) / 0.07;
          lum[i] = 0.9 - field * 0.22 - 0.55 * Math.exp(-ring * ring);
        }
      }

      for (let y = 0; y < H; y++) {
        for (let x = 0; x < W; x++) {
          const i = y * W + x;
          const oldVal = lum[i] ?? 1;
          const ink = oldVal < 0.55;
          const err = (oldVal - (ink ? 0 : 1)) / 8;
          const px = i * 4;
          if (!covered[i]) {
            data[px + 3] = 0;
          } else if (ink) {
            data[px] = 15;
            data[px + 1] = 28;
            data[px + 2] = 52;
            data[px + 3] = 255;
          } else {
            data[px] = 246;
            data[px + 1] = 248;
            data[px + 2] = 251;
            data[px + 3] = 255;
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

      if (!closing && p >= 1) {
        callbacks.current.onDone();
        return;
      }
      rafId = window.requestAnimationFrame(frame);
    };
    rafId = window.requestAnimationFrame(frame);
    return () => window.cancelAnimationFrame(rafId);
  }, [runId]);

  return <canvas ref={canvasRef} className="dither-transition" />;
}
