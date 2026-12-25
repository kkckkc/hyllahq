-- The groups of a type and of a family are shown in the order of their links (#628). Until now the
-- workspace order of the groups was used, so the links take that order over.
UPDATE entity_type_group SET sort_order = (
  SELECT ranked.position FROM (
    SELECT l.workspace_id, l.entity_type_id, l.group_id,
      ROW_NUMBER() OVER (
        PARTITION BY l.workspace_id, l.entity_type_id ORDER BY g.sort_order, g.label, g.id
      ) - 1 AS position
    FROM entity_type_group l
    JOIN attribute_group g ON g.workspace_id = l.workspace_id AND g.id = l.group_id
  ) ranked
  WHERE ranked.workspace_id = entity_type_group.workspace_id
    AND ranked.entity_type_id = entity_type_group.entity_type_id
    AND ranked.group_id = entity_type_group.group_id
);

UPDATE family_group SET sort_order = (
  SELECT ranked.position FROM (
    SELECT l.workspace_id, l.family_id, l.group_id,
      ROW_NUMBER() OVER (
        PARTITION BY l.workspace_id, l.family_id ORDER BY g.sort_order, g.label, g.id
      ) - 1 AS position
    FROM family_group l
    JOIN attribute_group g ON g.workspace_id = l.workspace_id AND g.id = l.group_id
  ) ranked
  WHERE ranked.workspace_id = family_group.workspace_id
    AND ranked.family_id = family_group.family_id
    AND ranked.group_id = family_group.group_id
);
