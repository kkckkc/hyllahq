-- Faceted search (#25): the values records are filtered, counted and searched by. Derived from the
-- values like entity_resolved: one row per winning value a record holds itself, so nothing
-- inherited or fallen back to is here. A list value has one row per entry.
CREATE TABLE search_value (
  id           INTEGER PRIMARY KEY,
  workspace_id TEXT NOT NULL,
  entity_id    TEXT NOT NULL,
  -- The root of the record's variant tree, which is what a search lists
  root_id      TEXT NOT NULL,
  attribute_id TEXT NOT NULL,
  locale       TEXT NOT NULL,
  channel      TEXT NOT NULL,
  -- What a filter or facet matches exactly; null for long texts, numbers and measurements
  value_key    TEXT,
  -- What the free text search reads; only for values that are a text
  text         TEXT,
  -- A number, or a measurement in its base unit
  number       REAL
);

CREATE INDEX search_value_key ON search_value
  (workspace_id, attribute_id, value_key, root_id, entity_id, locale, channel);
CREATE INDEX search_value_number ON search_value (workspace_id, attribute_id, number, root_id)
  WHERE number IS NOT NULL;
CREATE INDEX search_value_entity ON search_value
  (workspace_id, entity_id, attribute_id, locale, channel);

CREATE VIRTUAL TABLE search_text USING fts5(
  text, content='search_value', content_rowid='id', tokenize='trigram'
);

-- Rows are only inserted and deleted, never updated
CREATE TRIGGER search_value_text_insert AFTER INSERT ON search_value WHEN new.text IS NOT NULL
BEGIN
  INSERT INTO search_text (rowid, text) VALUES (new.id, new.text);
END;
CREATE TRIGGER search_value_text_delete AFTER DELETE ON search_value WHEN old.text IS NOT NULL
BEGIN
  INSERT INTO search_text (search_text, rowid, text) VALUES ('delete', old.id, old.text);
END;

-- Backfill: the active candidates whose value is what the record shows at their address
CREATE TEMP TABLE tmp_winner AS
WITH RECURSIVE tree(workspace_id, id, root_id) AS (
  SELECT workspace_id, id, id FROM entity WHERE parent_id IS NULL
  UNION ALL
  SELECT e.workspace_id, e.id, t.root_id FROM entity e
    JOIN tree t ON e.workspace_id = t.workspace_id AND e.parent_id = t.id
)
SELECT DISTINCT v.workspace_id, v.entity_id, t.root_id, v.attribute_id, v.locale, v.channel,
  v.value, v.number
FROM value_candidate v
JOIN tree t ON t.workspace_id = v.workspace_id AND t.id = v.entity_id
JOIN entity_resolved r ON r.workspace_id = v.workspace_id AND r.entity_id = v.entity_id
JOIN json_each(r.resolved) a ON a.key = v.attribute_id
JOIN json_each(a.value) s ON s.key = v.locale || '|' || v.channel
WHERE v.state = 'active' AND s.value IS json_extract(v.value, '$');

INSERT INTO search_value
  (workspace_id, entity_id, root_id, attribute_id, locale, channel, value_key, text, number)
SELECT workspace_id, entity_id, root_id, attribute_id, locale, channel,
  CASE json_type(value)
    WHEN 'true' THEN 'true'
    WHEN 'false' THEN 'false'
    WHEN 'text' THEN
      CASE WHEN length(json_extract(value, '$')) <= 256 THEN json_extract(value, '$') END
  END,
  CASE WHEN json_type(value) = 'text' THEN json_extract(value, '$') END,
  number
FROM tmp_winner
WHERE json_type(value) IN ('true', 'false', 'text') OR number IS NOT NULL;

INSERT INTO search_value
  (workspace_id, entity_id, root_id, attribute_id, locale, channel, value_key)
SELECT w.workspace_id, w.entity_id, w.root_id, w.attribute_id, w.locale, w.channel, item.value
FROM tmp_winner w, json_each(w.value) item
WHERE json_type(w.value) = 'array' AND item.type = 'text';

DROP TABLE tmp_winner;
