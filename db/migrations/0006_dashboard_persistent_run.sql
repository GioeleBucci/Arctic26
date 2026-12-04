-- Workstream 4 (dashboard/): single persistent run state (active or inactive).
-- Enforces at most one row (id = 'primary') so every visitor sees the exact same run status.

CREATE TABLE IF NOT EXISTS dashboard_run (
  id TEXT PRIMARY KEY CHECK (id = 'primary'),
  active INTEGER NOT NULL DEFAULT 0,
  phase TEXT NOT NULL DEFAULT 'idle',
  data_mode TEXT NOT NULL DEFAULT 'market',
  agent_target INTEGER NOT NULL DEFAULT 25,
  billing_mode TEXT NOT NULL DEFAULT 'credits',
  day INTEGER NOT NULL DEFAULT 90,
  price_per_img_milli_eur INTEGER NOT NULL DEFAULT 68,
  pack_images INTEGER NOT NULL DEFAULT 260,
  pack_price_cents INTEGER NOT NULL DEFAULT 1768,
  you_pct INTEGER NOT NULL DEFAULT 0,
  margin_pct INTEGER NOT NULL DEFAULT 0,
  profit_per_agent_cents INTEGER NOT NULL DEFAULT 0,
  iteration INTEGER NOT NULL DEFAULT 0,
  swarm_experiment_id TEXT,
  boat_status TEXT NOT NULL DEFAULT 'idle',
  boat_note TEXT,
  tried_history_json TEXT NOT NULL DEFAULT '[]',
  started_at TEXT,
  updated_at TEXT NOT NULL,
  stopped_at TEXT
);
