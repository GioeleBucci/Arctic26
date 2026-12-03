-- Workstream 2 (swarm/): tables owned by the arctic26-swarm Worker.
-- Stores Experiment, AgentRun, and step trace JSON payloads in the shared D1 database.

CREATE TABLE IF NOT EXISTS swarm_experiments (
  id TEXT PRIMARY KEY,
  status TEXT NOT NULL,
  created_at TEXT NOT NULL,
  expected_runs INTEGER NOT NULL DEFAULT 0,
  payload_json TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_swarm_experiments_created_at
  ON swarm_experiments (created_at DESC);

CREATE TABLE IF NOT EXISTS swarm_runs (
  id TEXT PRIMARY KEY,
  experiment_id TEXT NOT NULL,
  variant_id TEXT NOT NULL,
  outcome TEXT,
  started_at TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  FOREIGN KEY (experiment_id) REFERENCES swarm_experiments(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_swarm_runs_experiment_id
  ON swarm_runs (experiment_id, started_at ASC);

CREATE TABLE IF NOT EXISTS swarm_traces (
  run_id TEXT PRIMARY KEY,
  experiment_id TEXT NOT NULL,
  payload_json TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_swarm_traces_experiment_id
  ON swarm_traces (experiment_id);

CREATE TABLE IF NOT EXISTS swarm_snapshot_jobs (
  id TEXT PRIMARY KEY,
  status TEXT NOT NULL,
  logs_json TEXT NOT NULL,
  result_json TEXT,
  error TEXT,
  updated_at TEXT NOT NULL
);
