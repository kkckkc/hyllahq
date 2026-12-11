-- Service accounts (#22) are users that belong to one workspace and sign in only with API tokens.
-- They have no password and are deactivated rather than deleted, so history keeps its actors.
ALTER TABLE app_user ADD COLUMN kind TEXT NOT NULL DEFAULT 'person'
  CHECK (kind IN ('person', 'service'));
ALTER TABLE app_user ADD COLUMN service_workspace_id TEXT
  REFERENCES workspace (id) ON DELETE CASCADE;
ALTER TABLE app_user ADD CONSTRAINT app_user_service_workspace_kind
  CHECK ((kind = 'service') = (service_workspace_id IS NOT NULL));

CREATE INDEX app_user_service_workspace ON app_user (service_workspace_id);

-- Who issued a token: its owner, or the administrator who issued it for a service account
ALTER TABLE api_token ADD COLUMN created_by TEXT REFERENCES app_user (id) ON DELETE SET NULL;
