-- Competitive launch pricing grid with live Creem test-mode product IDs.
-- Never edit 0001_mock_init.sql (already applied by CI).

INSERT OR IGNORE INTO mock_experiments (
  id, name, status, created_at, seed, assignment, parent_experiment_id, notes
) VALUES (
  'exp_live01',
  'LumenFrame competitive launch grid',
  'running',
  '2026-12-03T12:45:00+02:00',
  42,
  'uniform_random',
  'exp_initial1',
  'Competitive image generation variants backed by live Creem test-mode products.'
);

INSERT OR IGNORE INTO mock_variants (
  id, experiment_id, label, pricing_model, price_cents, currency, unit, units_included, billing_period, creem_product_id
) VALUES
  (
    'var_credits390',
    'exp_live01',
    'Credit Pack, 150 images for 3.90 EUR',
    'credits',
    390,
    'EUR',
    '150 images',
    150,
    NULL,
    'prod_2ejwy6AlXZzhHQ7gGgncim'
  ),
  (
    'var_once190',
    'exp_live01',
    'Starter Pack, 60 images for 1.90 EUR',
    'one_time',
    190,
    'EUR',
    '60 images',
    60,
    NULL,
    'prod_45v9PsQ306DxZq6q1PTvJ0'
  ),
  (
    'var_sub1200',
    'exp_live01',
    'Pro Monthly, 12 EUR, 600 images',
    'subscription',
    1200,
    'EUR',
    'month',
    600,
    'month',
    'prod_2ednavzmyTnKHaV1dqVJiU'
  ),
  (
    'var_usage250',
    'exp_live01',
    'Pay-As-You-Go, 2.50 EUR, 100 images',
    'usage',
    250,
    'EUR',
    '100 metered images',
    100,
    NULL,
    'prod_1lu7VzyDn3ILP3RRwX15Ty'
  );
