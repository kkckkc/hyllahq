-- migrate: foreign keys off
CREATE TABLE channel_new (
  workspace_id      TEXT NOT NULL REFERENCES workspace (id),
  code              TEXT NOT NULL,
  label             TEXT NOT NULL,
  created_at        TEXT NOT NULL,
  syndication_level INTEGER CHECK (syndication_level >= 0),
  catalog_code      TEXT,
  PRIMARY KEY (workspace_id, code),
  FOREIGN KEY (workspace_id, catalog_code) REFERENCES catalog (workspace_id, code)
);

-- Keep rowids so a failed foreign_key_check identifies the original channel row.
INSERT INTO channel_new (rowid, workspace_id, code, label, created_at, syndication_level, catalog_code)
SELECT rowid, workspace_id, code, label, created_at, syndication_level, catalog_code FROM channel;

DROP TABLE channel;
ALTER TABLE channel_new RENAME TO channel;

CREATE INDEX channel_catalog ON channel (workspace_id, catalog_code);
