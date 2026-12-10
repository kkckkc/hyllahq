-- Derived from the requirements and values: one row per entity, channel and locale it is scored
-- for. `locale` is '' for the required attributes that are not localizable. `missing` is a JSON
-- array of attribute ids.
CREATE TABLE completeness (
  workspace_id TEXT NOT NULL,
  entity_id    TEXT NOT NULL,
  channel      TEXT NOT NULL,
  locale       TEXT NOT NULL,
  required     INTEGER NOT NULL,
  filled       INTEGER NOT NULL,
  missing      TEXT NOT NULL,
  PRIMARY KEY (workspace_id, entity_id, channel, locale),
  FOREIGN KEY (workspace_id, entity_id) REFERENCES entity (workspace_id, id)
);

CREATE INDEX completeness_channel_locale_idx ON completeness (workspace_id, channel, locale);
