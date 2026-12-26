-- Conditions on emptiness (#650): every winning value has a row in the search index. One that is not
-- searched, such as a price or a table, gets a row with nothing in it, and an empty one the key ''.
WITH RECURSIVE tree(workspace_id, id, root_id) AS (
  SELECT workspace_id, id, id FROM entity WHERE parent_id IS NULL
  UNION ALL
  SELECT e.workspace_id, e.id, t.root_id FROM entity e
    JOIN tree t ON e.workspace_id = t.workspace_id AND e.parent_id = t.id
)
INSERT INTO search_value
  (workspace_id, entity_id, root_id, attribute_id, locale, catalog, channel, value_key)
SELECT DISTINCT v.workspace_id, v.entity_id, t.root_id, v.attribute_id, v.locale, v.catalog,
  v.channel, CASE WHEN v.value IN ('null', '""', '[]') THEN '' END
FROM value_candidate v
JOIN tree t ON t.workspace_id = v.workspace_id AND t.id = v.entity_id
JOIN entity_resolved r ON r.workspace_id = v.workspace_id AND r.entity_id = v.entity_id
JOIN json_each(r.resolved) a ON a.key = v.attribute_id
JOIN json_each(a.value) s ON s.key = v.locale || '|' || v.catalog || '|' || v.channel
WHERE v.state = 'active' AND s.value IS json_extract(v.value, '$')
  AND NOT EXISTS (SELECT 1 FROM search_value o
    WHERE o.workspace_id = v.workspace_id AND o.entity_id = v.entity_id
      AND o.attribute_id = v.attribute_id AND o.locale = v.locale AND o.catalog = v.catalog
      AND o.channel = v.channel);
