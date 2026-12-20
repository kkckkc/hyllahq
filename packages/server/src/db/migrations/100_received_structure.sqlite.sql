-- Remember the structure actually received (#408), including records received before this migration.
ALTER TABLE received_record ADD COLUMN received_family_id TEXT;
ALTER TABLE received_record ADD COLUMN received_parent_id TEXT;

-- The creation change set records the family and, for a variant, the parent in this workspace.
-- A mapping moved to a locally created record has no such creation history.
WITH origin AS (
  SELECT r.workspace_id, r.source_workspace_id, r.source_id,
    json_extract(f.new_value, '$') AS family_id, json_extract(p.new_value, '$') AS parent_id
  FROM received_record r
  JOIN entity_change f ON f.workspace_id = r.workspace_id AND f.entity_id = r.entity_id
    AND f.kind = 'field' AND f.target_key = 'family_id' AND f.old_value IS NULL
  JOIN change_set c ON c.id = f.change_set_id AND c.source = 'upstream:' || r.source_workspace_id
    AND c.job IS NOT NULL AND c.message LIKE 'Received from %'
  LEFT JOIN entity_change p ON p.change_set_id = f.change_set_id AND p.entity_id = f.entity_id
    AND p.kind = 'field' AND p.target_key = 'parent_id'
  WHERE NOT r.detached
)
UPDATE received_record AS r
SET received_family_id = origin.family_id, received_parent_id = origin.parent_id
FROM origin
WHERE r.workspace_id = origin.workspace_id AND r.source_workspace_id = origin.source_workspace_id
  AND r.source_id = origin.source_id;
