-- The version history position a delivery of live data was built from (#575), also on what the
-- target holds, because delivery runs are deleted after a while. Null for a delivery of a release,
-- which knows its own, and for deliveries made before this was stored.
ALTER TABLE delivery_run ADD COLUMN history_sequence INTEGER;
ALTER TABLE channel_listing ADD COLUMN history_sequence INTEGER;
