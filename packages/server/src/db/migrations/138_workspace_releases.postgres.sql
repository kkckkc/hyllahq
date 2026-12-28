-- A release covers several channels (#696). What it shares is here, and what it froze for each channel
-- and language is in channel_release. Its parts always move together, so they have one revision.
CREATE TABLE workspace_release (
  id           TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspace (id) ON DELETE CASCADE,
  -- Shown as r1, r2, …
  number       INTEGER NOT NULL,
  name         TEXT NOT NULL,
  created_by   TEXT NOT NULL,
  token_id     TEXT,
  created_at   TIMESTAMPTZ NOT NULL,
  -- What it was made from, as JSON text
  selection    TEXT NOT NULL,
  revision     INTEGER NOT NULL DEFAULT 0,
  -- When its job is to go on
  due          TIMESTAMPTZ,
  UNIQUE (workspace_id, number)
);
CREATE INDEX workspace_release_due ON workspace_release (due) WHERE due IS NOT NULL;

-- Those from before have one channel. They keep their id, which jobs that are queued refer to.
INSERT INTO workspace_release (id, workspace_id, number, name, created_by, token_id, created_at,
  selection, revision, due)
SELECT id, workspace_id, ROW_NUMBER() OVER (PARTITION BY workspace_id ORDER BY created_at, id), name,
  created_by, token_id, created_at, selection, publication_revision, publication_due
FROM channel_release;

ALTER TABLE channel_release
  ADD COLUMN workspace_release_id TEXT REFERENCES workspace_release (id) ON DELETE CASCADE;
UPDATE channel_release SET workspace_release_id = id;
CREATE INDEX channel_release_release ON channel_release (workspace_release_id);
ALTER TABLE channel_release ALTER COLUMN workspace_release_id SET NOT NULL;

DROP INDEX channel_release_due;
ALTER TABLE channel_release DROP COLUMN selection;
ALTER TABLE channel_release DROP COLUMN publication_revision;
ALTER TABLE channel_release DROP COLUMN publication_due;
