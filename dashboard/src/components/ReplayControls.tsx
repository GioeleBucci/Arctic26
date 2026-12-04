import { useRef } from "react";
import {
  formatReplayClock,
  parseRecordingJson,
  type ReplayExperimentOption,
  type ReplayFrame,
  type ReplayListItem,
  type RunRecording,
} from "../data/replayPlayer.ts";

function downloadRecordingJson(recording: RunRecording): void {
  const blob = new Blob([JSON.stringify(recording, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  const slug = recording.title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 40);
  a.download = `calibre-replay-${slug || recording.experiment_id}.json`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export type ReplaySpeedMode = 1 | 2 | 4 | 8 | "fit25";

interface ReplayBarProps {
  recording: RunRecording;
  frame: ReplayFrame;
  playing: boolean;
  speed: ReplaySpeedMode;
  onTogglePlay: () => void;
  onRestart: () => void;
  onSeek: (ms: number) => void;
  onSpeedChange: (speed: ReplaySpeedMode) => void;
  onExit: () => void;
}

const SPEED_OPTIONS: Array<{ id: ReplaySpeedMode; label: string }> = [
  { id: 1, label: "1×" },
  { id: 2, label: "2×" },
  { id: 4, label: "4×" },
  { id: 8, label: "8×" },
  { id: "fit25", label: "25s" },
];

export function ReplayBar({
  recording,
  frame,
  playing,
  speed,
  onTogglePlay,
  onRestart,
  onSeek,
  onSpeedChange,
  onExit,
}: ReplayBarProps) {
  const duration = Math.max(1, frame.durationMs);

  return (
    <section className="replay-bar mono" aria-label="Run replay controls">
      <div className="replay-bar-left">
        <span className="replay-pill">● REPLAY</span>
        <strong className="replay-title" title={recording.title}>
          {recording.title}
        </strong>
        <span className="replay-meta">
          {frame.appliedEvents}/{frame.totalEvents} events · {recording.summary.source.toUpperCase()}
        </span>
      </div>

      <div className="replay-bar-center">
        <button
          type="button"
          className="replay-btn replay-btn-primary"
          onClick={onTogglePlay}
          aria-label={playing ? "Pause replay" : "Play replay"}
        >
          {playing ? "❚❚ Pause" : frame.playheadMs >= frame.durationMs ? "▶ Replay" : "▶ Play"}
        </button>
        <button
          type="button"
          className="replay-btn"
          onClick={onRestart}
          title="Restart from t = 0"
          aria-label="Restart replay"
        >
          ↺
        </button>

        <div className="replay-scrubber-wrap">
          <div className="replay-ticks" aria-hidden="true">
            {frame.completedRunMarkers.map((marker) => (
              <span
                key={marker.runId}
                className="replay-tick"
                style={{ left: `${Math.min(100, (marker.offsetMs / duration) * 100)}%` }}
              />
            ))}
          </div>
          <input
            type="range"
            className="replay-scrubber"
            min={0}
            max={frame.durationMs}
            step={Math.max(50, Math.round(frame.durationMs / 400))}
            value={Math.round(frame.playheadMs)}
            onChange={(e) => onSeek(Number(e.target.value))}
            aria-label="Replay timeline position"
          />
        </div>

        <span className="replay-clock">
          {formatReplayClock(frame.playheadMs)} / {formatReplayClock(frame.durationMs)}
        </span>
      </div>

      <div className="replay-bar-right">
        <fieldset className="replay-speed-group" aria-label="Playback speed">
          {SPEED_OPTIONS.map((opt) => (
            <button
              key={String(opt.id)}
              type="button"
              className={speed === opt.id ? "replay-speed-btn active" : "replay-speed-btn"}
              onClick={() => onSpeedChange(opt.id)}
              title={
                opt.id === "fit25" ? "Auto-scale full run to 25 seconds for pitch demo" : `${opt.label} speed`
              }
            >
              {opt.label}
            </button>
          ))}
        </fieldset>
        <button
          type="button"
          className="replay-btn"
          onClick={() => downloadRecordingJson(recording)}
          title="Download offline JSON backup for pitch"
        >
          Export
        </button>
        <button type="button" className="replay-btn replay-btn-exit" onClick={onExit}>
          Exit
        </button>
      </div>
    </section>
  );
}

interface ReplayPickerModalProps {
  open: boolean;
  loading: boolean;
  saving: boolean;
  error: string | null;
  replays: ReplayListItem[];
  experiments: ReplayExperimentOption[];
  activeExperimentId: string | null;
  onClose: () => void;
  onRefresh: () => void;
  onPlaySaved: (id: string) => void;
  onDeleteSaved: (id: string) => void;
  onSaveAndPlayExperiment: (experimentId: string, title?: string) => void;
  onImportRecording: (recording: RunRecording) => void;
}

export function ReplayPickerModal({
  open,
  loading,
  saving,
  error,
  replays,
  experiments,
  activeExperimentId,
  onClose,
  onRefresh,
  onPlaySaved,
  onDeleteSaved,
  onSaveAndPlayExperiment,
  onImportRecording,
}: ReplayPickerModalProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  if (!open) return null;

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    void file.text().then((text) => {
      try {
        const parsed = parseRecordingJson(text);
        onImportRecording(parsed);
      } catch (err) {
        window.alert(err instanceof Error ? err.message : "Invalid replay file.");
      } finally {
        if (fileInputRef.current) fileInputRef.current.value = "";
      }
    });
  };

  return (
    <div className="replay-modal-backdrop" role="dialog" aria-modal="true" aria-label="Saved run replays">
      <div className="replay-modal">
        <div className="replay-modal-head mono">
          <div>
            <strong>RUN HISTORY & REPLAYS</strong>
            <span className="replay-modal-sub">Temporal agent recordings for pitch & offline demo</span>
          </div>
          <div className="replay-modal-head-actions">
            <input
              ref={fileInputRef}
              type="file"
              accept="application/json,.json"
              style={{ display: "none" }}
              onChange={handleFileChange}
            />
            <button type="button" className="replay-btn" onClick={() => fileInputRef.current?.click()}>
              Import JSON
            </button>
            <button type="button" className="replay-btn" onClick={onRefresh} disabled={loading}>
              {loading ? "Loading…" : "Refresh"}
            </button>
            <button type="button" className="replay-btn" onClick={onClose} aria-label="Close">
              ×
            </button>
          </div>
        </div>

        {error ? <div className="replay-modal-error mono">{error}</div> : null}

        <div className="replay-modal-body">
          <section className="replay-section">
            <div className="replay-section-head mono">
              <span>SAVED REPLAYS ({replays.length})</span>
              {activeExperimentId ? (
                <button
                  type="button"
                  className="replay-btn replay-btn-primary"
                  disabled={saving}
                  onClick={() => onSaveAndPlayExperiment(activeExperimentId)}
                >
                  {saving ? "Saving…" : "Save current run"}
                </button>
              ) : null}
            </div>

            {replays.length === 0 ? (
              <div className="replay-empty mono">
                No saved replays yet. Record the current live run or pick any past experiment below.
              </div>
            ) : (
              <div className="replay-list">
                {replays.map((rep) => (
                  <div key={rep.id} className="replay-row">
                    <div className="replay-row-info">
                      <div className="replay-row-title">
                        <strong>{rep.title}</strong>
                        <span className="replay-row-tag mono">{rep.summary.source}</span>
                      </div>
                      <div className="replay-row-meta mono">
                        <span>{rep.experiment_id}</span>
                        <span>·</span>
                        <span>
                          {rep.summary.final_price_per_img !== null
                            ? `€${rep.summary.final_price_per_img.toFixed(3)}/img`
                            : "no price"}
                        </span>
                        <span>·</span>
                        <span>{rep.summary.final_cut_pct}% cut</span>
                        <span>·</span>
                        <span>
                          {rep.summary.finished_runs}/{rep.agent_target} runs
                        </span>
                        <span>·</span>
                        <span>{rep.summary.verified_orders} Creem</span>
                        <span>·</span>
                        <span>{formatReplayClock(rep.duration_ms)}</span>
                      </div>
                    </div>
                    <div className="replay-row-actions mono">
                      <button
                        type="button"
                        className="replay-btn replay-btn-primary"
                        onClick={() => onPlaySaved(rep.id)}
                      >
                        ▶ Replay
                      </button>
                      <button
                        type="button"
                        className="replay-btn"
                        title="Delete replay"
                        onClick={() => onDeleteSaved(rep.id)}
                      >
                        ×
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>

          <section className="replay-section">
            <div className="replay-section-head mono">
              <span>PAST SWARM EXPERIMENTS IN D1 ({experiments.length})</span>
            </div>
            {experiments.length === 0 ? (
              <div className="replay-empty mono">No swarm experiments found in D1.</div>
            ) : (
              <div className="replay-list">
                {experiments.map((exp) => (
                  <div key={exp.id} className="replay-row">
                    <div className="replay-row-info">
                      <div className="replay-row-title">
                        <strong>{exp.name}</strong>
                        <span className="replay-row-tag mono">{exp.status}</span>
                      </div>
                      <div className="replay-row-meta mono">
                        <span>{exp.id}</span>
                        <span>·</span>
                        <span>
                          {exp.saved_runs}/{exp.expected_runs} runs
                        </span>
                        <span>·</span>
                        <span>{exp.created_at.slice(0, 16).replace("T", " ")}</span>
                      </div>
                    </div>
                    <div className="replay-row-actions mono">
                      <button
                        type="button"
                        className="replay-btn"
                        disabled={saving || exp.saved_runs === 0}
                        onClick={() => onSaveAndPlayExperiment(exp.id, exp.name)}
                      >
                        {saving ? "Building…" : "Record & Replay →"}
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
