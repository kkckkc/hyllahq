-- The table and entity_reference attribute types
ALTER TABLE attribute DROP CONSTRAINT attribute_type_check;
ALTER TABLE attribute ADD CONSTRAINT attribute_type_check CHECK (type IN (
  'text', 'rich_text', 'number', 'measurement', 'select', 'multi_select',
  'boolean', 'date', 'price', 'asset_reference', 'table', 'entity_reference'));
