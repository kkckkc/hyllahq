-- Rich text is found by what is read, not by its markup (#672). That is worked out in code: a row
-- without text is one that the server still has to index when it starts, see `backfillRichTextSearch`.
-- Rows are replaced, as the text index follows only what is inserted and deleted.
CREATE TEMP TABLE tmp_rich_text AS
SELECT s.id FROM search_value s
JOIN attribute a ON a.workspace_id = s.workspace_id AND a.id = s.attribute_id
WHERE a.type = 'rich_text' AND s.text IS NOT NULL;

INSERT INTO search_value
  (workspace_id, entity_id, root_id, attribute_id, locale, catalog, channel, value_key)
SELECT workspace_id, entity_id, root_id, attribute_id, locale, catalog, channel, value_key
FROM search_value WHERE id IN (SELECT id FROM tmp_rich_text);

DELETE FROM search_value WHERE id IN (SELECT id FROM tmp_rich_text);

DROP TABLE tmp_rich_text;
