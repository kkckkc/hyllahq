CREATE TABLE enrichment_task (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspace (id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  instructions TEXT NOT NULL,
  creator_id TEXT REFERENCES app_user (id) ON DELETE SET NULL,
  assignee_kind TEXT NOT NULL CHECK (assignee_kind IN ('user', 'role')),
  assignee_id TEXT NOT NULL,
  cancelled_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL,
  UNIQUE (workspace_id, id)
);

CREATE INDEX enrichment_task_workspace ON enrichment_task (workspace_id, updated_at, id);
CREATE INDEX enrichment_task_assignee ON enrichment_task (workspace_id, assignee_kind, assignee_id);
CREATE INDEX enrichment_task_creator ON enrichment_task (workspace_id, creator_id);

CREATE TABLE enrichment_task_product (
  workspace_id TEXT NOT NULL,
  task_id TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  done_at TIMESTAMPTZ,
  done_by TEXT REFERENCES app_user (id) ON DELETE SET NULL,
  PRIMARY KEY (workspace_id, task_id, entity_id),
  FOREIGN KEY (workspace_id, task_id) REFERENCES enrichment_task (workspace_id, id) ON DELETE CASCADE,
  FOREIGN KEY (workspace_id, entity_id) REFERENCES entity (workspace_id, id) ON DELETE CASCADE
);

CREATE INDEX enrichment_task_product_entity ON enrichment_task_product (workspace_id, entity_id);
