import { useEffect, useState } from "react";
import { formatPerUnit } from "../data/product.ts";

function formatCount(n: number): string {
  if (n >= 1_000) {
    const k = n / 1_000;
    return Number.isInteger(k) ? `${k}k` : `${k.toFixed(1)}k`;
  }
  return String(n);
}

export function SetupPanel({
  unitCostEur,
  agentTarget,
  disabled = false,
  error = null,
  onRelease,
}: {
  unitCostEur: number;
  agentTarget: number;
  disabled?: boolean;
  /** Shown when the last release failed to start a run. */
  error?: string | null;
  onRelease: () => void;
}) {
  return (
    <div className="setup-panel">
      <h2 className="setup-title">Where do you start losing money?</h2>
      <div className="setup-cost mono">
        <span>YOUR COST</span>
        <strong>{formatPerUnit(unitCostEur)}</strong>
      </div>
      {error ? <div className="setup-error mono">{error}</div> : null}
      <button type="button" className="hero-start-btn mono setup-go" disabled={disabled} onClick={onRelease}>
        Release {formatCount(agentTarget)} agents →
      </button>
    </div>
  );
}

export function LoadingPanel({ agentTarget, durationMs }: { agentTarget: number; durationMs: number }) {
  const [progress, setProgress] = useState<number>(0);

  useEffect(() => {
    const t0 = performance.now();
    let raf = 0;
    const frame = (now: number) => {
      const raw = Math.min(1, (now - t0) / durationMs);
      setProgress(1 - (1 - raw) ** 2);
      if (raw < 1) raf = window.requestAnimationFrame(frame);
    };
    raf = window.requestAnimationFrame(frame);
    return () => window.cancelAnimationFrame(raf);
  }, [durationMs]);

  const deployed = Math.round(progress * agentTarget);
  const stage =
    progress < 0.34 ? "Seeding personas" : progress < 0.7 ? "Assigning missions" : "Opening browsers";

  return (
    <div className="loading-panel mono" role="status" aria-live="polite">
      <img
        src="/calibre-icon.gif"
        alt=""
        className="loading-icon"
        width={40}
        height={40}
        aria-hidden="true"
      />
      <span className="loading-k">DEPLOYING BUYER AGENTS</span>
      <strong className="loading-v">
        {formatCount(deployed)}
        <span className="loading-dim"> / {formatCount(agentTarget)}</span>
      </strong>
      <div className="loading-bar">
        <div className="loading-bar-fill" style={{ width: `${progress * 100}%` }} />
      </div>
      <span className="loading-sub">{stage}…</span>
    </div>
  );
}
