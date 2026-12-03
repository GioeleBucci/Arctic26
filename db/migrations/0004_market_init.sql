-- Tables owned by the market/ workstream (prefix: market_).
-- Shared D1 database: arctic26. Dashboard reads market_competitors and market_records directly.
-- Never edit this migration after CI applies it; add a new migration instead.

CREATE TABLE IF NOT EXISTS market_competitors (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  homepage TEXT NOT NULL,
  pricing_url TEXT,
  category TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_market_competitors_category ON market_competitors(category);

CREATE TABLE IF NOT EXISTS market_records (
  id TEXT PRIMARY KEY,
  competitor_id TEXT NOT NULL,
  observed_at TEXT NOT NULL,
  captured_at TEXT NOT NULL,
  kind TEXT NOT NULL,
  title TEXT NOT NULL,
  summary TEXT NOT NULL,
  data_json TEXT NOT NULL DEFAULT '{}',
  source TEXT NOT NULL,
  source_url TEXT,
  FOREIGN KEY (competitor_id) REFERENCES market_competitors(id)
);

CREATE INDEX IF NOT EXISTS idx_market_records_observed_at ON market_records(observed_at DESC);
CREATE INDEX IF NOT EXISTS idx_market_records_competitor ON market_records(competitor_id, observed_at DESC);
CREATE INDEX IF NOT EXISTS idx_market_records_source ON market_records(source);

CREATE TABLE IF NOT EXISTS market_monitors (
  id TEXT PRIMARY KEY,
  competitor_id TEXT NOT NULL,
  name TEXT NOT NULL,
  type TEXT NOT NULL,
  target_url TEXT,
  query TEXT,
  status TEXT NOT NULL,
  webhook_url TEXT,
  webhook_secret TEXT,
  last_run_id TEXT,
  last_triggered_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (competitor_id) REFERENCES market_competitors(id)
);

CREATE INDEX IF NOT EXISTS idx_market_monitors_competitor ON market_monitors(competitor_id);

CREATE TABLE IF NOT EXISTS market_webhook_events (
  event_id TEXT PRIMARY KEY,
  monitor_id TEXT NOT NULL,
  event_type TEXT NOT NULL,
  received_at TEXT NOT NULL,
  record_id TEXT,
  payload_summary TEXT
);

CREATE TABLE IF NOT EXISTS market_demo_competitor_state (
  id TEXT PRIMARY KEY,
  competitor_id TEXT NOT NULL,
  competitor_name TEXT NOT NULL,
  plan_name TEXT NOT NULL,
  price_cents INTEGER NOT NULL,
  currency TEXT NOT NULL,
  unit TEXT NOT NULL,
  units_included INTEGER NOT NULL,
  headline TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL
);

-- Seed real image-generation API competitors plus one controlled demo vendor for live monitor triggers.
INSERT OR IGNORE INTO market_competitors (id, name, homepage, pricing_url, category) VALUES
  ('cmp_falai', 'fal.ai', 'https://fal.ai', 'https://fal.ai/pricing', 'image_generation'),
  ('cmp_replicate', 'Replicate', 'https://replicate.com', 'https://replicate.com/pricing', 'image_generation'),
  ('cmp_recraft', 'Recraft', 'https://www.recraft.ai', 'https://www.recraft.ai/pricing', 'image_generation'),
  ('cmp_ideogram', 'Ideogram', 'https://ideogram.ai', 'https://about.ideogram.ai/api-pricing', 'image_generation'),
  ('cmp_bfl', 'Black Forest Labs', 'https://bfl.ai', 'https://docs.bfl.ml/pricing', 'image_generation'),
  ('cmp_novapulse', 'NovaPulse AI (Controlled Demo)', 'https://arctic26-market.derewah.workers.dev/demo-competitor', 'https://arctic26-market.derewah.workers.dev/demo-competitor/pricing', 'image_generation');

-- Seed controlled public pricing page state for the live Keenable page monitor trigger on the dashboard.
INSERT OR IGNORE INTO market_demo_competitor_state (
  id, competitor_id, competitor_name, plan_name, price_cents, currency, unit, units_included, headline, version, updated_at
) VALUES (
  'default',
  'cmp_novapulse',
  'NovaPulse AI (Controlled Demo)',
  'Developer Credit Pack',
  450,
  'EUR',
  '100 images',
  100,
  'Fast raster and hero-image API for developer workflows.',
  1,
  '2026-12-02T12:00:00+02:00'
);

-- Seed initial multi-month timeline labeled honestly as 'fixture' until live Keenable sync runs.
INSERT OR IGNORE INTO market_records (
  id, competitor_id, observed_at, captured_at, kind, title, summary, data_json, source, source_url
) VALUES
  (
    'mkt_oct01falai',
    'cmp_falai',
    '2026-10-01T09:00:00+02:00',
    '2026-12-03T12:00:00+02:00',
    'price',
    'fal.ai lists FLUX.1 [pro] API at 5 cents per image',
    'Metered developer API with no monthly minimum; FLUX.1 [dev] starts at 3 cents per megapixel.',
    '{"currency":"USD","plans":[{"name":"FLUX.1 [pro]","price_cents":5,"unit":"image"},{"name":"FLUX.1 [dev]","price_cents":3,"unit":"megapixel"}]}',
    'fixture',
    'https://fal.ai/pricing'
  ),
  (
    'mkt_oct04replicate',
    'cmp_replicate',
    '2026-10-04T10:00:00+02:00',
    '2026-12-03T12:00:00+02:00',
    'price',
    'Replicate bills FLUX.1 [pro] at 6 cents per output image',
    'Pay-per-output billing with no upfront commitment, plus per-second GPU billing on custom models.',
    '{"currency":"USD","plans":[{"name":"FLUX.1 [pro]","price_cents":6,"unit":"image"},{"name":"FLUX.1 [schnell]","price_cents":1,"unit":"image"}]}',
    'fixture',
    'https://replicate.com/pricing'
  ),
  (
    'mkt_oct09recraft',
    'cmp_recraft',
    '2026-10-09T12:00:00+02:00',
    '2026-12-03T12:00:00+02:00',
    'plan',
    'Recraft gates commercial vector and brand tools behind a 20 USD monthly plan',
    'Buyer agents running small one-off landing page tasks skip recurring 20 USD monthly commitments.',
    '{"currency":"USD","plans":[{"name":"Pro Monthly","price_cents":2000,"unit":"month","billing_period":"month"}]}',
    'fixture',
    'https://www.recraft.ai/pricing'
  ),
  (
    'mkt_oct14ideogram',
    'cmp_ideogram',
    '2026-10-14T14:00:00+02:00',
    '2026-12-03T12:00:00+02:00',
    'price',
    'Ideogram 2.0 API charges 8 cents per generated image',
    'Strong text-in-image accuracy, priced higher per call than general FLUX endpoints.',
    '{"currency":"USD","plans":[{"name":"Ideogram 2.0 API","price_cents":8,"unit":"image"},{"name":"Ideogram 2.0 Turbo","price_cents":5,"unit":"image"}]}',
    'fixture',
    'https://about.ideogram.ai/api-pricing'
  ),
  (
    'mkt_nov02recraftv3',
    'cmp_recraft',
    '2026-11-02T11:00:00+02:00',
    '2026-12-03T12:00:00+02:00',
    'model_release',
    'Recraft V3 tops public image arena and opens standalone API units at 4 cents',
    'New SOTA design model removes the monthly subscription barrier for API callers at 4 cents per raster image.',
    '{"currency":"USD","arena_rank":1,"plans":[{"name":"Recraft V3 Raster API","price_cents":4,"unit":"image"},{"name":"Recraft V3 Vector API","price_cents":8,"unit":"image"}]}',
    'fixture',
    'https://www.recraft.ai/pricing'
  ),
  (
    'mkt_nov07bflultra',
    'cmp_bfl',
    '2026-11-07T15:00:00+02:00',
    '2026-12-03T12:00:00+02:00',
    'launch',
    'Black Forest Labs launches FLUX1.1 [pro] at 4 cents and Ultra 4MP at 6 cents',
    'Direct BFL API undercuts 5 cent per-image credit bundles while delivering faster 4MP hero assets.',
    '{"currency":"USD","plans":[{"name":"FLUX1.1 [pro]","price_cents":4,"unit":"image"},{"name":"FLUX1.1 [pro] Ultra","price_cents":6,"unit":"image"}]}',
    'fixture',
    'https://docs.bfl.ml/pricing'
  ),
  (
    'mkt_nov12falaipromo',
    'cmp_falai',
    '2026-11-12T09:30:00+02:00',
    '2026-12-03T12:00:00+02:00',
    'promotion',
    'fal.ai drops fast FLUX API batches to 3 cents per image with instant keys',
    'Lower per-image pricing and sub-2s latency pull budget-conscious buyer agents away from 5 EUR packs.',
    '{"currency":"USD","plans":[{"name":"FLUX Fast API","price_cents":3,"unit":"image"}]}',
    'fixture',
    'https://fal.ai/pricing'
  ),
  (
    'mkt_nov19virality',
    'cmp_recraft',
    '2026-11-19T16:00:00+02:00',
    '2026-12-03T12:00:00+02:00',
    'virality',
    'Recraft V3 and FLUX1.1 benchmarks surge across developer search results',
    'Viral benchmark comparisons increase competitor appearance in top web search snippets seen by agents.',
    '{"impact":"share_drop_to_40_pct","channels":["X","Hacker News","Hugging Face Arena"]}',
    'fixture',
    'https://www.recraft.ai'
  ),
  (
    'mkt_dec01replicate',
    'cmp_replicate',
    '2026-12-01T10:00:00+02:00',
    '2026-12-03T12:00:00+02:00',
    'price',
    'Replicate December FLUX1.1 [pro] API sits at 4 cents per image',
    'Current December market reference before re-testing sub-3-cent credit and metered packs.',
    '{"currency":"USD","plans":[{"name":"FLUX1.1 [pro]","price_cents":4,"unit":"image"}]}',
    'fixture',
    'https://replicate.com/pricing'
  ),
  (
    'mkt_dec02novapulse',
    'cmp_novapulse',
    '2026-12-02T12:00:00+02:00',
    '2026-12-03T12:00:00+02:00',
    'price',
    'NovaPulse AI (Controlled Demo) baseline pack at 4.50 EUR for 100 images',
    'Baseline price on our controlled public competitor page before firing the live Keenable page monitor.',
    '{"currency":"EUR","controlled_demo":true,"plans":[{"name":"Developer Credit Pack","price_cents":450,"unit":"100 images","units_included":100}]}',
    'fixture',
    'https://arctic26-market.derewah.workers.dev/demo-competitor/pricing'
  );
