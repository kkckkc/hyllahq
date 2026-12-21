-- Record lists filter on several families and categories (#377): saved views hold lists of them
-- where they held one.
UPDATE saved_view
SET query = json_remove(
  json_set(query, '$.family_ids', json_array(json_extract(query, '$.family_id'))),
  '$.family_id')
WHERE json_type(query, '$.family_id') = 'text';

UPDATE saved_view
SET query = json_remove(
  json_set(query, '$.category_ids', json_array(json_extract(query, '$.category_id'))),
  '$.category_id')
WHERE json_type(query, '$.category_id') = 'text';
