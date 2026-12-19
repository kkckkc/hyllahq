-- Catalog-specific content (#292). A value is shared, for one catalog or for one channel, never for
-- both, so at most one of catalog and channel is other than ''. Values written before this are not
-- kept: no workspace is in use yet, and a development database is reset.
DELETE FROM value_candidate;
ALTER TABLE value_candidate
  ADD COLUMN catalog TEXT NOT NULL DEFAULT '',
  DROP CONSTRAINT value_candidate_pkey,
  ADD PRIMARY KEY (workspace_id, entity_id, attribute_id, locale, catalog, channel, source),
  ADD CHECK (catalog = '' OR channel = '');

DELETE FROM change_request_item;
ALTER TABLE change_request_item
  ADD COLUMN catalog TEXT NOT NULL,
  DROP CONSTRAINT change_request_item_pkey,
  ADD PRIMARY KEY (request_id, attribute_id, locale, catalog, channel),
  ADD CHECK (catalog = '' OR channel = '');

DELETE FROM translation_memory;
ALTER TABLE translation_memory
  ADD COLUMN catalog TEXT NOT NULL,
  DROP CONSTRAINT translation_memory_pkey,
  ADD PRIMARY KEY (workspace_id, entity_id, attribute_id, locale, catalog, channel);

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
