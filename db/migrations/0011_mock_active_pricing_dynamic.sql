-- Workstream 1 (mock/): remember whether the live price came from a Calibre run (dynamic) or was set
-- by hand on /admin. Only a dynamic price gets the "Dynamic price" treatment on the pricing pages.

ALTER TABLE mock_active_pricing ADD COLUMN dynamic INTEGER NOT NULL DEFAULT 0;
