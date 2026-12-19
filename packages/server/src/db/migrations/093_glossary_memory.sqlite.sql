-- Translation glossary and memory (#188). A glossary term with no translation is not translated;
-- a locale of '' stands for every language.
CREATE TABLE glossary_term (
  id           TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspace (id) ON DELETE CASCADE,
  locale       TEXT NOT NULL,
  term         TEXT NOT NULL,
  translation  TEXT,
  created_at   TEXT NOT NULL,
  updated_at   TEXT NOT NULL
);

CREATE UNIQUE INDEX glossary_term_idx ON glossary_term (workspace_id, locale, lower(term));

-- The latest translation of each value, kept also when its record is deleted
CREATE TABLE translation_memory (
  id                INTEGER PRIMARY KEY,
  workspace_id      TEXT NOT NULL REFERENCES workspace (id) ON DELETE CASCADE,
  entity_id         TEXT NOT NULL,
  attribute_id      TEXT NOT NULL,
  locale            TEXT NOT NULL,
  channel           TEXT NOT NULL,
  source_locale     TEXT NOT NULL,
  source_text       TEXT NOT NULL,
  source_normalized TEXT NOT NULL,
  source_length     INTEGER NOT NULL,
  target_text       TEXT NOT NULL,
  origin            TEXT NOT NULL,
  updated_at        TEXT NOT NULL,
  UNIQUE (workspace_id, entity_id, attribute_id, locale, channel)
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

-- Workspaces whose translations from before the memory are still to be added to it
CREATE TABLE translation_memory_backfill (
  workspace_id TEXT PRIMARY KEY REFERENCES workspace (id) ON DELETE CASCADE
);

INSERT INTO translation_memory_backfill (workspace_id) SELECT id FROM workspace;
