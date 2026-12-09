-- Overridable attributes may be given their own value on a variant below the level that owns them.
ALTER TABLE attribute ADD COLUMN overridable BOOLEAN NOT NULL DEFAULT FALSE;
