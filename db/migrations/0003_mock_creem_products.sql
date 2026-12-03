-- Bind exp_live01 variants to the team's active Creem test-mode store products.
-- Never edit already-applied migrations (0001, 0002).

UPDATE mock_variants SET creem_product_id = 'prod_1yvWOoXyZHTyzsAomTuRoj' WHERE id = 'var_credits390';
UPDATE mock_variants SET creem_product_id = 'prod_5m7R9qyIkGN2rbSQHSz4Zy' WHERE id = 'var_once190';
UPDATE mock_variants SET creem_product_id = 'prod_4evqiHnDVQMnn5l5ymilTA' WHERE id = 'var_sub1200';
UPDATE mock_variants SET creem_product_id = 'prod_5yNzCho8dXnZLFpTvOsCFl' WHERE id = 'var_usage250';
