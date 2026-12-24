-- Retire lot tracking, per-item passports and EU registry integration.
DROP TABLE passport_registration;
DROP TABLE passport_registry_submission;
DROP TABLE passport_registry;

DROP TABLE lot_identifier;
DROP TABLE lot_value;
DROP TABLE lot_kind_group;
DROP TABLE lot;

ALTER TABLE channel_passport DROP COLUMN serial_items;

-- The passport data about one battery (Annex XIII, point 4) and the reader who acted for the
-- purchaser are gone. Their codes and field mappings would no longer be valid.
DELETE FROM passport_access_grant WHERE audience = 'purchaser_agent';
DELETE FROM channel_attribute_mapping
  WHERE transform LIKE '%"passport_access":"individual_battery"%';
