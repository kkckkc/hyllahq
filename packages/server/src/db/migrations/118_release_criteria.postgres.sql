-- The search criteria a release was made from, as they were when its records were resolved (#537).
ALTER TABLE channel_release ADD COLUMN resolved_criteria TEXT;
