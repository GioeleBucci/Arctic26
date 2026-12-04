-- Workstream 4 (dashboard/): the "run hourly" switch on the persistent run, and custom names for saved runs.

ALTER TABLE dashboard_run ADD COLUMN run_hourly INTEGER NOT NULL DEFAULT 0;

ALTER TABLE dashboard_run_replays ADD COLUMN custom_name TEXT;
