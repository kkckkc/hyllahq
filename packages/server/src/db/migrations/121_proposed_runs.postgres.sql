-- Bulk actions, imports and AI propose what the change policy covers (#567). The run is kept by id
-- alone, so that its requests stay together once the run itself is cleaned up.
ALTER TABLE change_request ADD COLUMN job_run_id TEXT;
CREATE INDEX change_request_run ON change_request (workspace_id, job_run_id, status);

-- Whose value a proposal becomes when it is approved, and where that source read it
ALTER TABLE change_request_item ADD COLUMN source TEXT NOT NULL DEFAULT 'ui';
ALTER TABLE change_request_item ADD COLUMN raw_ref TEXT;

ALTER TABLE job_run ADD COLUMN progress_proposed INTEGER NOT NULL DEFAULT 0;
