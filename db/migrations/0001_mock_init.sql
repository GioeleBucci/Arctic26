-- Initial tables owned by the mock/ workstream (prefix: mock_).
-- Shared D1 database: arctic26. Dashboard reads mock_purchases directly.

CREATE TABLE IF NOT EXISTS mock_experiments (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  status TEXT NOT NULL,
  created_at TEXT NOT NULL,
  seed INTEGER NOT NULL,
  assignment TEXT NOT NULL,
  parent_experiment_id TEXT,
  notes TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS mock_variants (
  id TEXT PRIMARY KEY,
  experiment_id TEXT NOT NULL,
  label TEXT NOT NULL,
  pricing_model TEXT NOT NULL,
  price_cents INTEGER NOT NULL,
  currency TEXT NOT NULL,
  unit TEXT NOT NULL,
  units_included INTEGER,
  billing_period TEXT,
  creem_product_id TEXT,
  FOREIGN KEY (experiment_id) REFERENCES mock_experiments(id)
);

CREATE INDEX IF NOT EXISTS idx_mock_variants_experiment ON mock_variants(experiment_id);
CREATE INDEX IF NOT EXISTS idx_mock_variants_creem_product ON mock_variants(creem_product_id);

CREATE TABLE IF NOT EXISTS mock_sessions (
  token TEXT PRIMARY KEY,
  experiment_id TEXT NOT NULL,
  variant_id TEXT NOT NULL,
  run_id TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS mock_purchases (
  id TEXT PRIMARY KEY,
  experiment_id TEXT NOT NULL,
  variant_id TEXT NOT NULL,
  run_id TEXT,
  creem_checkout_id TEXT NOT NULL,
  creem_order_id TEXT,
  creem_customer_id TEXT,
  amount_cents INTEGER NOT NULL,
  currency TEXT NOT NULL,
  status TEXT NOT NULL,
  verified INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  paid_at TEXT,
  units_used INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_mock_purchases_experiment ON mock_purchases(experiment_id);
CREATE INDEX IF NOT EXISTS idx_mock_purchases_checkout ON mock_purchases(creem_checkout_id);

CREATE TABLE IF NOT EXISTS mock_api_keys (
  api_key TEXT PRIMARY KEY,
  purchase_id TEXT NOT NULL,
  session_token TEXT,
  experiment_id TEXT NOT NULL,
  variant_id TEXT NOT NULL,
  units_total INTEGER,
  units_used INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_mock_api_keys_purchase ON mock_api_keys(purchase_id);
CREATE INDEX IF NOT EXISTS idx_mock_api_keys_session ON mock_api_keys(session_token);

CREATE TABLE IF NOT EXISTS mock_webhook_events (
  event_id TEXT PRIMARY KEY,
  event_type TEXT NOT NULL,
  received_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS mock_assets (
  id TEXT PRIMARY KEY,
  purchase_id TEXT NOT NULL,
  prompt TEXT NOT NULL,
  width INTEGER NOT NULL,
  height INTEGER NOT NULL,
  style TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  content_base64 TEXT NOT NULL,
  provider TEXT NOT NULL,
  created_at TEXT NOT NULL
);

-- Seed one initial image-generation pricing grid so the site renders immediately on first deploy.
INSERT OR IGNORE INTO mock_experiments (
  id, name, status, created_at, seed, assignment, parent_experiment_id, notes
) VALUES (
  'exp_initial1',
  'Image generation, initial grid',
  'running',
  '2026-12-03T12:00:00+02:00',
  42,
  'uniform_random',
  NULL,
  'Initial LumenFrame pricing variants.'
);

INSERT OR IGNORE INTO mock_variants (
  id, experiment_id, label, pricing_model, price_cents, currency, unit, units_included, billing_period, creem_product_id
) VALUES
  ('var_credits500', 'exp_initial1', 'Credits, 100 images for 5 EUR', 'credits', 500, 'EUR', '100 images', 100, NULL, NULL),
  ('var_sub1500', 'exp_initial1', 'Monthly, 15 EUR, 500 images', 'subscription', 1500, 'EUR', 'month', 500, 'month', NULL),
  ('var_once300', 'exp_initial1', 'One time, 3 EUR, 50 images', 'one_time', 300, 'EUR', '50 images', 50, NULL, NULL);
