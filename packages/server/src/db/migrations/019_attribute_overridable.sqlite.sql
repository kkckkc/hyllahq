-- Overridable attributes may be given their own value on a variant below the level that owns them.
ALTER TABLE attribute ADD COLUMN overridable INTEGER NOT NULL DEFAULT 0;
