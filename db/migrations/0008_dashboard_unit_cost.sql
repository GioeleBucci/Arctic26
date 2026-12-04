-- Workstream 4 (dashboard/): the cost to generate one image, set before the run.
-- The Worker needs it to pick the most profitable variant. Stored in micro-euros (1 EUR = 1,000,000).

ALTER TABLE dashboard_run ADD COLUMN unit_cost_micro_eur INTEGER NOT NULL DEFAULT 10000;
