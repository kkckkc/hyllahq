-- What an entity type's records are scored on. `channel` is '' for every channel; `config` is JSON.
CREATE TABLE quality_criterion (
  id             TEXT PRIMARY KEY,
  workspace_id   TEXT NOT NULL REFERENCES workspace (id) ON DELETE CASCADE,
  entity_type_id TEXT NOT NULL,
  kind           TEXT NOT NULL,
  channel        TEXT NOT NULL,
  weight         INTEGER NOT NULL,
  config         TEXT NOT NULL,
  created_at     TIMESTAMPTZ NOT NULL
);

CREATE INDEX quality_criterion_type_idx ON quality_criterion (workspace_id, entity_type_id);

-- Derived by the job server: one row per entity, channel and locale. `score` is null when no
-- criterion could be judged; `results` is JSON.
CREATE TABLE quality_score (
  workspace_id TEXT NOT NULL,
  entity_id    TEXT NOT NULL,
  channel      TEXT NOT NULL,
  locale       TEXT NOT NULL,
  score        INTEGER,
  results      TEXT NOT NULL,
  PRIMARY KEY (workspace_id, entity_id, channel, locale),
  FOREIGN KEY (workspace_id, entity_id) REFERENCES entity (workspace_id, id) ON DELETE CASCADE
);

CREATE INDEX quality_score_channel_idx ON quality_score (workspace_id, channel, locale, score);

-- Entities waiting to be scored. `token` changes each time one is marked, so that a change made
-- while it is being scored is not lost.
CREATE TABLE quality_stale (
  workspace_id    TEXT NOT NULL,
  entity_id       TEXT NOT NULL,
  token           TEXT NOT NULL,
  attempts        INTEGER NOT NULL,
  next_attempt_at TIMESTAMPTZ NOT NULL,
  PRIMARY KEY (workspace_id, entity_id),
  FOREIGN KEY (workspace_id, entity_id) REFERENCES entity (workspace_id, id) ON DELETE CASCADE
);

CREATE INDEX quality_stale_due_idx ON quality_stale (next_attempt_at);

-- What a spell checker said about a text, so that unchanged texts are not sent again
CREATE TABLE spell_result (
  workspace_id TEXT NOT NULL REFERENCES workspace (id) ON DELETE CASCADE,
  checker      TEXT NOT NULL,
  locale       TEXT NOT NULL,
  text_hash    TEXT NOT NULL,
  issues       TEXT NOT NULL,
  created_at   TIMESTAMPTZ NOT NULL,
  PRIMARY KEY (workspace_id, checker, locale, text_hash)
);

-- Words that are not reported as misspelled. `locale` is '' for every locale.
CREATE TABLE quality_ignored_word (
  id           TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspace (id) ON DELETE CASCADE,
  locale       TEXT NOT NULL,
  word         TEXT NOT NULL,
  created_at   TIMESTAMPTZ NOT NULL
);

CREATE UNIQUE INDEX quality_ignored_word_idx
  ON quality_ignored_word (workspace_id, locale, lower(word));
