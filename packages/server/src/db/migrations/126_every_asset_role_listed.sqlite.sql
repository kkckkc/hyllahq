-- A type that accepted every asset role now lists the roles there are
UPDATE entity_type
SET asset_roles = (
  SELECT COALESCE(json_group_array(json_object('role', asset_role.code, 'kinds', NULL)), '[]')
  FROM asset_role
  WHERE asset_role.workspace_id = entity_type.workspace_id
)
WHERE asset_roles IS NULL;
