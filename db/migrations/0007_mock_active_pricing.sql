-- Live active pricing configuration and audit history owned by mock/ (LumenFrame).
-- Allows the post-run pricing decision agent to read and update the active live offer on Creem & LumenFrame.

CREATE TABLE IF NOT EXISTS mock_active_pricing (
  id TEXT PRIMARY KEY CHECK (id = 'live'),
  experiment_id TEXT NOT NULL,
  variant_id TEXT NOT NULL,
  creem_product_id TEXT,
  updated_by TEXT NOT NULL,
  decision_rationale TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS mock_pricing_history (
  id TEXT PRIMARY KEY,
  previous_variant_id TEXT,
  new_variant_id TEXT NOT NULL,
  previous_price_cents INTEGER,
  new_price_cents INTEGER NOT NULL,
  previous_pricing_model TEXT,
  new_pricing_model TEXT NOT NULL,
  previous_creem_product_id TEXT,
  new_creem_product_id TEXT,
  creem_action TEXT NOT NULL,
  updated_by TEXT NOT NULL,
  rationale TEXT NOT NULL,
  applied_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_mock_pricing_history_applied ON mock_pricing_history(applied_at DESC);

INSERT OR IGNORE INTO mock_active_pricing (
  id, experiment_id, variant_id, creem_product_id, updated_by, decision_rationale, updated_at
) VALUES (
  'live',
  'exp_live01',
  'var_credits390',
  'prod_1yvWOoXyZHTyzsAomTuRoj',
  'seed',
  'Initial competitive launch credit pack synced to Creem test mode.',
  '2026-12-03T12:45:00+02:00'
);
