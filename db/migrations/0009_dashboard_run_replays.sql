-- Saved temporal recordings of live buyer-agent swarm runs for pitch/demo replay.
-- Owned by the dashboard workstream.

CREATE TABLE IF NOT EXISTS dashboard_run_replays (
  id TEXT PRIMARY KEY,
  experiment_id TEXT NOT NULL,
  title TEXT NOT NULL,
  agent_target INTEGER NOT NULL DEFAULT 25,
  unit_cost_micro_eur INTEGER NOT NULL DEFAULT 10000,
  data_mode TEXT NOT NULL DEFAULT 'market',
  duration_ms INTEGER NOT NULL DEFAULT 0,
  event_count INTEGER NOT NULL DEFAULT 0,
  summary_json TEXT NOT NULL DEFAULT '{}',
  recording_json TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_dashboard_run_replays_created
  ON dashboard_run_replays (created_at DESC);

CREATE INDEX IF NOT EXISTS idx_dashboard_run_replays_experiment
  ON dashboard_run_replays (experiment_id);
