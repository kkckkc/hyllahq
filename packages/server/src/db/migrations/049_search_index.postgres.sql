-- Faceted search (#25): the values records are filtered, counted and searched by. Derived from the
-- values like entity_resolved: one row per winning value a record holds itself, so nothing
-- inherited or fallen back to is here. A list value has one row per entry.
CREATE EXTENSION IF NOT EXISTS pg_trgm;

CREATE TABLE search_value (
  id           BIGSERIAL PRIMARY KEY,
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
  number       DOUBLE PRECISION
);

CREATE INDEX search_value_key ON search_value
  (workspace_id, attribute_id, value_key, root_id, entity_id, locale, channel);
CREATE INDEX search_value_number ON search_value (workspace_id, attribute_id, number, root_id)
  WHERE number IS NOT NULL;
CREATE INDEX search_value_entity ON search_value
  (workspace_id, entity_id, attribute_id, locale, channel);
CREATE INDEX search_value_text ON search_value USING gin (text gin_trgm_ops);

-- Backfill: the active candidates whose value is what the record shows at their address
CREATE TEMPORARY TABLE tmp_winner ON COMMIT DROP AS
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
WHERE v.state = 'active'
  AND r.resolved -> v.attribute_id -> (v.locale || '|' || v.channel) = v.value;

INSERT INTO search_value
  (workspace_id, entity_id, root_id, attribute_id, locale, channel, value_key, text, number)
SELECT workspace_id, entity_id, root_id, attribute_id, locale, channel,
  CASE jsonb_typeof(value)
    WHEN 'boolean' THEN value #>> '{}'
    WHEN 'string' THEN CASE WHEN length(value #>> '{}') <= 256 THEN value #>> '{}' END
  END,
  CASE WHEN jsonb_typeof(value) = 'string' THEN value #>> '{}' END,
  number
FROM tmp_winner
WHERE jsonb_typeof(value) IN ('boolean', 'string') OR number IS NOT NULL;

INSERT INTO search_value
  (workspace_id, entity_id, root_id, attribute_id, locale, channel, value_key)
SELECT w.workspace_id, w.entity_id, w.root_id, w.attribute_id, w.locale, w.channel,
  item #>> '{}'
FROM tmp_winner w
CROSS JOIN LATERAL jsonb_array_elements(
  CASE WHEN jsonb_typeof(w.value) = 'array' THEN w.value ELSE '[]'::jsonb END
) AS item
WHERE jsonb_typeof(item) = 'string';
