-- Bulk actions (#186): the inbox links to the run it is about, and the changes of a run are read
-- back to be reviewed and undone.
ALTER TABLE notification ADD COLUMN job_run_id TEXT;

CREATE INDEX change_set_job ON change_set (workspace_id, job);
