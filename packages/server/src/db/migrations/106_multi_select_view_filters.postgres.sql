-- Record lists filter on several families and categories (#377): saved views hold lists of them
-- where they held one.
UPDATE saved_view
SET query = (query - 'family_id')
  || jsonb_build_object('family_ids', jsonb_build_array(query -> 'family_id'))
WHERE jsonb_typeof(query -> 'family_id') = 'string';

UPDATE saved_view
SET query = (query - 'category_id')
  || jsonb_build_object('category_ids', jsonb_build_array(query -> 'category_id'))
WHERE jsonb_typeof(query -> 'category_id') = 'string';
