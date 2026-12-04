import { formatReplayClock, type ReplayFrame } from "../data/replayPlayer.ts";

export type ReplaySpeedMode = 1 | 2 | 4 | 8 | "fit25";

const SPEED_OPTIONS: Array<{ id: ReplaySpeedMode; label: string; title: string }> = [
  { id: 1, label: "1×", title: "Real time" },
  { id: 2, label: "2×", title: "Twice as fast" },
  { id: 4, label: "4×", title: "Four times as fast" },
  { id: 8, label: "8×", title: "Eight times as fast" },
  { id: "fit25", label: "25s", title: "Fit the whole run into 25 seconds" },
];

interface ReplayChipProps {
  frame: ReplayFrame;
  playing: boolean;
  speed: ReplaySpeedMode;
  onTogglePlay: () => void;
  onRestart: () => void;
  onSeek: (ms: number) => void;
  onSpeedChange: (speed: ReplaySpeedMode) => void;
}

/** Floating playback chip over the map: play, restart, timeline and speed. Leave a replay with the run picker. */
export function ReplayChip({
  frame,
  playing,
  speed,
  onTogglePlay,
  onRestart,
  onSeek,
  onSpeedChange,
}: ReplayChipProps) {
  const duration = Math.max(1, frame.durationMs);
  const atEnd = frame.playheadMs >= frame.durationMs;
  const progress = Math.min(100, (frame.playheadMs / duration) * 100);

  return (
    <section className="replay-chip mono" aria-label="Replay controls">
      <span className="rc-tag">REPLAY</span>

      <button
        type="button"
        className="rc-btn rc-play"
        onClick={onTogglePlay}
        aria-label={playing ? "Pause" : atEnd ? "Play again" : "Play"}
        title={playing ? "Pause" : atEnd ? "Play again" : "Play"}
      >
        {playing ? (
          <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
            <rect x="2" y="1.5" width="3" height="9" fill="currentColor" />
            <rect x="7" y="1.5" width="3" height="9" fill="currentColor" />
          </svg>
        ) : (
          <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
            <path d="M3 1.5 L10.5 6 L3 10.5 Z" fill="currentColor" />
          </svg>
        )}
      </button>
      <button type="button" className="rc-btn" onClick={onRestart} aria-label="Restart" title="Restart">
        <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
          <rect x="1.5" y="1.5" width="2" height="9" fill="currentColor" />
          <path d="M10.5 1.5 L4.5 6 L10.5 10.5 Z" fill="currentColor" />
        </svg>
      </button>

      <div className="rc-track">
        <div className="rc-fill" style={{ width: `${progress}%` }} />
        {frame.completedRunMarkers.map((marker) => (
          <span
            key={marker.runId}
            className="rc-tick"
            style={{ left: `${Math.min(100, (marker.offsetMs / duration) * 100)}%` }}
          />
        ))}
        <input
          type="range"
          className="rc-scrub"
          min={0}
          max={frame.durationMs}
          step={Math.max(50, Math.round(frame.durationMs / 400))}
          value={Math.round(frame.playheadMs)}
          onChange={(e) => onSeek(Number(e.target.value))}
          aria-label="Replay position"
        />
      </div>

      <span className="rc-clock">
        {formatReplayClock(frame.playheadMs)} / {formatReplayClock(frame.durationMs)}
      </span>

      <fieldset className="rc-speeds" aria-label="Playback speed">
        {SPEED_OPTIONS.map((opt) => (
          <button
            key={String(opt.id)}
            type="button"
            className={speed === opt.id ? "rc-speed is-active" : "rc-speed"}
            onClick={() => onSpeedChange(opt.id)}
            title={opt.title}
            aria-pressed={speed === opt.id}
          >
            {opt.label}
          </button>
        ))}
      </fieldset>
    </section>
  );
}
