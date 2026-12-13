-- The translations whose source has changed since they were written or confirmed, which the outdated
-- translation filter reads. Derived from the values like search_value.
CREATE TABLE outdated_translation (
  workspace_id TEXT NOT NULL,
  entity_id    TEXT NOT NULL,
  -- The root of the record's variant tree, which is what a search lists
  root_id      TEXT NOT NULL,
  attribute_id TEXT NOT NULL,
  locale       TEXT NOT NULL,
  channel      TEXT NOT NULL
);

CREATE INDEX outdated_translation_locale ON outdated_translation (workspace_id, locale, root_id);
CREATE INDEX outdated_translation_entity ON outdated_translation (workspace_id, entity_id);
