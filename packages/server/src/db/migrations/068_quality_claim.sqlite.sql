-- Which claim on a mark is current, so that an outdated evaluation does not save its scores
ALTER TABLE quality_stale ADD COLUMN claim TEXT;
