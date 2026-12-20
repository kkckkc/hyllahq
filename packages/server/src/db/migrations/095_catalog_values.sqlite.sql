-- Catalog-specific content (#292). A value is shared, for one catalog or for one channel, never for
-- both, so at most one of catalog and channel is other than ''. Values written before this are not
-- kept: no workspace is in use yet, and a development database is reset.
DROP TABLE value_candidate;
CREATE TABLE value_candidate (
  workspace_id    TEXT NOT NULL,
  entity_id       TEXT NOT NULL,
  attribute_id    TEXT NOT NULL,
  locale          TEXT NOT NULL DEFAULT '',
  catalog         TEXT NOT NULL DEFAULT '',
  channel         TEXT NOT NULL DEFAULT '',
  source          TEXT NOT NULL,
  state           TEXT NOT NULL CHECK (state IN ('active', 'proposed', 'rejected')),
  value           TEXT NOT NULL,
  number          REAL,
  actor           TEXT,
  token           TEXT,
  job             TEXT,
  raw_ref         TEXT,
  source_locale   TEXT,
  source_sequence INTEGER,
  updated_at      TEXT NOT NULL,
  PRIMARY KEY (workspace_id, entity_id, attribute_id, locale, catalog, channel, source),
  CHECK (catalog = '' OR channel = ''),
  FOREIGN KEY (workspace_id, entity_id) REFERENCES entity (workspace_id, id),
  FOREIGN KEY (workspace_id, attribute_id) REFERENCES attribute (workspace_id, id)
);

CREATE INDEX value_candidate_attribute_idx ON value_candidate (workspace_id, attribute_id);

DROP TABLE change_request_item;
CREATE TABLE change_request_item (
  request_id   TEXT NOT NULL REFERENCES change_request (id) ON DELETE CASCADE,
  attribute_id TEXT NOT NULL,
  locale       TEXT NOT NULL,
  catalog      TEXT NOT NULL,
  channel      TEXT NOT NULL,
  value        TEXT NOT NULL,
  base_value   TEXT NOT NULL,
  PRIMARY KEY (request_id, attribute_id, locale, catalog, channel),
  CHECK (catalog = '' OR channel = '')
);

-- Its triggers go with it
DROP TABLE translation_memory;
DROP TABLE translation_memory_text;
CREATE TABLE translation_memory (
  id                INTEGER PRIMARY KEY,
  workspace_id      TEXT NOT NULL REFERENCES workspace (id) ON DELETE CASCADE,
  entity_id         TEXT NOT NULL,
  attribute_id      TEXT NOT NULL,
  locale            TEXT NOT NULL,
  catalog           TEXT NOT NULL,
  channel           TEXT NOT NULL,
  source_locale     TEXT NOT NULL,
  source_text       TEXT NOT NULL,
  source_normalized TEXT NOT NULL,
  source_length     INTEGER NOT NULL,
  target_text       TEXT NOT NULL,
  origin            TEXT NOT NULL,
  updated_at        TEXT NOT NULL,
  UNIQUE (workspace_id, entity_id, attribute_id, locale, catalog, channel)
);

CREATE INDEX translation_memory_pair
  ON translation_memory (workspace_id, locale, source_locale, source_length);

CREATE VIRTUAL TABLE translation_memory_text USING fts5(
  source_normalized, content='translation_memory', content_rowid='id', tokenize='trigram'
);

CREATE TRIGGER translation_memory_insert AFTER INSERT ON translation_memory
BEGIN
  INSERT INTO translation_memory_text (rowid, source_normalized)
  VALUES (new.id, new.source_normalized);
END;
CREATE TRIGGER translation_memory_delete AFTER DELETE ON translation_memory
BEGIN
  INSERT INTO translation_memory_text (translation_memory_text, rowid, source_normalized)
  VALUES ('delete', old.id, old.source_normalized);
END;
CREATE TRIGGER translation_memory_update AFTER UPDATE OF source_normalized ON translation_memory
BEGIN
  INSERT INTO translation_memory_text (translation_memory_text, rowid, source_normalized)
  VALUES ('delete', old.id, old.source_normalized);
  INSERT INTO translation_memory_text (rowid, source_normalized)
  VALUES (new.id, new.source_normalized);
END;

ALTER TABLE value_change ADD COLUMN catalog TEXT NOT NULL DEFAULT '';
ALTER TABLE value_conflict ADD COLUMN catalog TEXT NOT NULL DEFAULT '';
ALTER TABLE search_value ADD COLUMN catalog TEXT NOT NULL DEFAULT '';
ALTER TABLE outdated_translation ADD COLUMN catalog TEXT NOT NULL DEFAULT '';
ALTER TABLE ai_proposal ADD COLUMN catalog TEXT NOT NULL DEFAULT '';
ALTER TABLE translation_job_item ADD COLUMN catalog TEXT NOT NULL DEFAULT '';
ALTER TABLE comment_thread ADD COLUMN catalog TEXT NOT NULL DEFAULT '';
ALTER TABLE anomaly ADD COLUMN catalog TEXT NOT NULL DEFAULT '';

DROP INDEX value_change_value;
CREATE INDEX value_change_value
  ON value_change (entity_id, attribute_id, locale, catalog, channel);

DROP INDEX value_conflict_open;
CREATE UNIQUE INDEX value_conflict_open ON value_conflict
  (workspace_id, entity_id, attribute_id, locale, catalog, channel, source) WHERE status = 'open';

DROP INDEX search_value_key;
CREATE INDEX search_value_key ON search_value
  (workspace_id, attribute_id, value_key, root_id, entity_id, locale, catalog, channel);
DROP INDEX search_value_entity;
CREATE INDEX search_value_entity ON search_value
  (workspace_id, entity_id, attribute_id, locale, catalog, channel);

DROP INDEX ai_proposal_open;
CREATE UNIQUE INDEX ai_proposal_open
  ON ai_proposal (workspace_id, entity_id, attribute_id, locale, catalog, channel, provider)
  WHERE status = 'proposed';

DROP INDEX translation_job_item_value;
CREATE INDEX translation_job_item_value ON translation_job_item
  (workspace_id, entity_id, attribute_id, locale, catalog, channel, status);

-- Its keys now hold the catalog: { attribute_id: { "locale|catalog|channel": value } }
DELETE FROM entity_resolved;
