-- Jobs sent to translation services of plugins, and the values each holds (#38). A job is kept
-- after it is done, as the record of where the translations it returned came from.
CREATE TABLE translation_job (
  id            TEXT PRIMARY KEY,
  workspace_id  TEXT NOT NULL REFERENCES workspace (id) ON DELETE CASCADE,
  service       TEXT NOT NULL,
  name          TEXT NOT NULL,
  locale        TEXT NOT NULL,
  source_locale TEXT NOT NULL,
  status        TEXT NOT NULL
    CHECK (status IN ('sending', 'in_progress', 'completed', 'failed', 'cancelled')),
  external_id   TEXT,
  message       TEXT,
  created_by    TEXT REFERENCES app_user (id) ON DELETE SET NULL,
  created_at    TIMESTAMPTZ NOT NULL,
  updated_at    TIMESTAMPTZ NOT NULL,
  completed_at  TIMESTAMPTZ
);

CREATE INDEX translation_job_locale ON translation_job (workspace_id, locale, created_at, id);
CREATE INDEX translation_job_status ON translation_job (status);

CREATE TABLE translation_job_item (
  job_id            TEXT NOT NULL REFERENCES translation_job (id) ON DELETE CASCADE,
  key               TEXT NOT NULL,
  workspace_id      TEXT NOT NULL,
  entity_id         TEXT NOT NULL,
  attribute_id      TEXT NOT NULL,
  -- The locale of the job, kept here to find the values a locale has at a service
  locale            TEXT NOT NULL,
  channel           TEXT NOT NULL,
  source_value      JSONB NOT NULL,
  source_sequence   INTEGER NOT NULL,
  status            TEXT NOT NULL
    CHECK (status IN ('sent', 'applied', 'submitted', 'failed', 'cancelled')),
  value             JSONB,
  details           JSONB,
  change_request_id TEXT REFERENCES change_request (id) ON DELETE SET NULL,
  error             TEXT,
  returned_at       TIMESTAMPTZ,
  PRIMARY KEY (job_id, key),
  FOREIGN KEY (workspace_id, entity_id) REFERENCES entity (workspace_id, id) ON DELETE CASCADE,
  FOREIGN KEY (workspace_id, attribute_id) REFERENCES attribute (workspace_id, id) ON DELETE CASCADE
);

CREATE INDEX translation_job_item_value
  ON translation_job_item (workspace_id, entity_id, attribute_id, locale, channel, status);
CREATE INDEX translation_job_item_request ON translation_job_item (change_request_id);
