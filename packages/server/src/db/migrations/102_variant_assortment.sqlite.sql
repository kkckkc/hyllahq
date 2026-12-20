-- Explicit include/exclude settings; a missing row inherits from the nearest ancestor.
ALTER TABLE catalog_entity ADD COLUMN included BOOLEAN NOT NULL DEFAULT TRUE;

-- Expand positive settings through descendants until an exclusion, then roll up
-- from the included leaves. An explicit inclusion below an exclusion starts a new branch.
CREATE VIEW effective_catalog_entity AS
WITH RECURSIVE inherited(workspace_id, catalog_code, entity_id) AS (
  SELECT workspace_id, catalog_code, entity_id FROM catalog_entity WHERE included
  UNION
  SELECT i.workspace_id, i.catalog_code, c.id
  FROM inherited i JOIN entity c ON c.workspace_id = i.workspace_id AND c.parent_id = i.entity_id
  WHERE NOT EXISTS (
    SELECT 1 FROM catalog_entity o
    WHERE o.workspace_id = i.workspace_id AND o.catalog_code = i.catalog_code
      AND o.entity_id = c.id AND NOT o.included
  )
), effective(workspace_id, catalog_code, entity_id) AS (
  SELECT i.workspace_id, i.catalog_code, i.entity_id FROM inherited i
  WHERE NOT EXISTS (
    SELECT 1 FROM entity c WHERE c.workspace_id = i.workspace_id AND c.parent_id = i.entity_id
  )
  UNION
  SELECT m.workspace_id, m.catalog_code, e.parent_id
  FROM effective m JOIN entity e ON e.workspace_id = m.workspace_id AND e.id = m.entity_id
  WHERE e.parent_id IS NOT NULL
)
SELECT workspace_id, catalog_code, entity_id FROM effective;
