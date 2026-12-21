CREATE TABLE workspace_setup_step (
  workspace_id TEXT NOT NULL REFERENCES workspace (id) ON DELETE CASCADE,
  step TEXT NOT NULL CHECK (step IN ('locales', 'erp_import', 'data_model', 'channels', 'invitations')),
  status TEXT NOT NULL CHECK (status IN ('pending', 'completed', 'skipped')),
  PRIMARY KEY (workspace_id, step)
);
