import { useEffect, useRef, useState } from "react";
import { formatPerUnit } from "../data/product.ts";
import { fetchReplays, formatReplayClock, type ReplayListItem } from "../data/replayPlayer.ts";
import { Spinner } from "./Spinner.tsx";

/** "Thu 4 Dec · 13:42" in the viewer's time zone. */
export function formatRunDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso.slice(0, 16).replace("T", " ");
  const day = d.toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" });
  const time = d.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
  return `${day} · ${time}`;
}

interface RunPickerProps {
  /** The replay on screen, or null when the live view is on screen. */
  activeReplay: { id: string; created_at: string } | null;
  liveLabel: string;
  liveActive: boolean;
  onSelectLive: () => void;
  onSelectReplay: (id: string) => void;
  /** Shown under the toggle when a replay could not load. */
  error?: string | null;
}

/**
 * The curtain in the top right: one small toggle that drops a list of the live view and every past run.
 * Replays play locally; picking Live goes back to the real run.
 */
export function RunPicker({
  activeReplay,
  liveLabel,
  liveActive,
  onSelectLive,
  onSelectReplay,
  error: loadError = null,
}: RunPickerProps) {
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [replays, setReplays] = useState<ReplayListItem[]>([]);
  const rootRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    setLoading(true);
    setError(null);
    fetchReplays()
      .then((data) => setReplays(data.replays))
      .catch((err: unknown) => setError(err instanceof Error ? err.message : "Could not load past runs."))
      .finally(() => setLoading(false));

    const onDown = (e: PointerEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    window.addEventListener("pointerdown", onDown);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("pointerdown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const pick = (fn: () => void) => {
    setOpen(false);
    fn();
  };

  return (
    <div className={`run-picker mono ${open ? "is-open" : ""}`} ref={rootRef}>
      <button
        type="button"
        className={`run-picker-toggle ${activeReplay ? "is-replay" : ""}`}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        <span className={activeReplay ? "rp-dot is-replay" : liveActive ? "rp-dot is-live" : "rp-dot"} />
        <span className="rp-toggle-label">
          {activeReplay ? `Replay · ${formatRunDate(activeReplay.created_at)}` : "Live"}
        </span>
        <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
          <path d="M1.5 3.5 L5 7 L8.5 3.5" fill="none" stroke="currentColor" strokeWidth="1.6" />
        </svg>
      </button>

      {loadError && !open ? <div className="rp-error">{loadError}</div> : null}

      {open ? (
        <div className="run-picker-curtain" role="listbox" aria-label="Live view and past runs">
          <button
            type="button"
            role="option"
            aria-selected={!activeReplay}
            className={`rp-item rp-live ${activeReplay ? "" : "is-selected"}`}
            onClick={() => pick(onSelectLive)}
          >
            <span className="rp-item-top">
              <span className={liveActive ? "rp-dot is-live" : "rp-dot"} />
              <strong>Live</strong>
            </span>
            <span className="rp-item-sub">{liveLabel}</span>
          </button>

          <div className="rp-section">PAST RUNS</div>
          <div className="rp-list">
            {loading ? (
              <div className="rp-empty">
                <Spinner size="sm" label="Loading past runs" />
              </div>
            ) : error ? (
              <div className="rp-empty">{error}</div>
            ) : replays.length === 0 ? (
              <div className="rp-empty">No finished runs yet. Each run saves itself when it ends.</div>
            ) : (
              replays.map((rep) => (
                <button
                  key={rep.id}
                  type="button"
                  role="option"
                  aria-selected={activeReplay?.id === rep.id}
                  className={`rp-item ${activeReplay?.id === rep.id ? "is-selected" : ""}`}
                  onClick={() => pick(() => onSelectReplay(rep.id))}
                >
                  <span className="rp-item-top">
                    <strong>{rep.custom_name || formatRunDate(rep.created_at)}</strong>
                    <span className="rp-item-time">{formatReplayClock(rep.duration_ms)}</span>
                  </span>
                  <span className="rp-item-sub">
                    {rep.custom_name ? `${formatRunDate(rep.created_at)} · ` : ""}
                    {rep.summary.final_price_per_img !== null
                      ? formatPerUnit(rep.summary.final_price_per_img)
                      : "no price"}{" "}
                    · {rep.summary.finished_runs} runs · {rep.summary.verified_orders} Creem
                  </span>
                </button>
              ))
            )}
          </div>
        </div>
      ) : null}
    </div>
  );
}
