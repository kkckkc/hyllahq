-- A paused channel sends nothing to any of its targets (#692). What is held back goes out on resume.
ALTER TABLE channel ADD COLUMN paused_at TIMESTAMPTZ;
ALTER TABLE channel ADD COLUMN paused_by TEXT REFERENCES app_user (id) ON DELETE SET NULL;
