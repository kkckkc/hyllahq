-- The asset roles that records of the type accept, with the kinds of asset in each (JSON, #480).
-- NULL accepts every role, which existing types go on doing.
ALTER TABLE entity_type ADD COLUMN asset_roles TEXT;
