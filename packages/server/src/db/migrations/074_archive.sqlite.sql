-- Archiving with channel delisting (#190).

-- When a record was archived, and why. Kept by the entity repository while the status is archived.
CREATE TABLE entity_archive (
  entity_id    TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL,
  archived_at  TEXT NOT NULL,
  archived_by  TEXT,
  reason       TEXT CHECK (reason IN ('discontinued', 'seasonal', 'replaced', 'duplicate')),
  note         TEXT,
  redirect_url TEXT,
  FOREIGN KEY (workspace_id, entity_id) REFERENCES entity (workspace_id, id) ON DELETE CASCADE
);
CREATE INDEX entity_archive_workspace ON entity_archive (workspace_id);

INSERT INTO entity_archive (entity_id, workspace_id, archived_at)
SELECT id, workspace_id, updated_at FROM entity WHERE status = 'archived';

-- Records that may have reached a channel before listings were kept.
CREATE TABLE entity_possibly_released (
  entity_id    TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL,
  FOREIGN KEY (workspace_id, entity_id) REFERENCES entity (workspace_id, id) ON DELETE CASCADE
);

INSERT INTO entity_possibly_released (entity_id, workspace_id)
SELECT id, workspace_id FROM entity
WHERE workspace_id IN (SELECT workspace_id FROM delivery_target);

-- What each delivery target has received. No key to the record or the target: a record that is
-- merged away can still be delisted, and removing a target does not forget that a record was sent.
CREATE TABLE channel_listing (
  workspace_id TEXT NOT NULL REFERENCES workspace (id) ON DELETE CASCADE,
  target_id    TEXT NOT NULL,
  entity_id    TEXT NOT NULL,
  root_id      TEXT NOT NULL,
  sent_row     TEXT NOT NULL,
  run_id       TEXT NOT NULL,
  listed_at    TEXT NOT NULL,
  delisted_at  TEXT,
  PRIMARY KEY (target_id, entity_id)
);
CREATE INDEX channel_listing_entity ON channel_listing (workspace_id, entity_id);
CREATE INDEX channel_listing_root ON channel_listing (workspace_id, root_id);

CREATE TABLE workspace_archive_policy (
  workspace_id        TEXT PRIMARY KEY REFERENCES workspace (id) ON DELETE CASCADE,
  delete_after_months INTEGER NOT NULL CHECK (delete_after_months >= 0)
);

ALTER TABLE delivery_run ADD COLUMN delist INTEGER NOT NULL DEFAULT 0 CHECK (delist IN (0, 1));
