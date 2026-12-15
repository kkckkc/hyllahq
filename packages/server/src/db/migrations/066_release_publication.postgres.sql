ALTER TABLE channel_release ADD COLUMN publication TEXT;
ALTER TABLE channel_release ADD COLUMN publication_revision INTEGER NOT NULL DEFAULT 0;
ALTER TABLE channel_release ADD COLUMN publication_due TIMESTAMPTZ;
ALTER TABLE channel_release ADD COLUMN published_at TIMESTAMPTZ;
CREATE INDEX channel_release_due ON channel_release (publication_due) WHERE publication_due IS NOT NULL;

CREATE TABLE workspace_release_policy (
  workspace_id TEXT PRIMARY KEY REFERENCES workspace (id) ON DELETE CASCADE,
  policy TEXT NOT NULL
);

UPDATE channel_release SET published_at = (
  SELECT MIN(finished_at) FROM delivery_run WHERE release_id = channel_release.id AND status = 'succeeded'
);
