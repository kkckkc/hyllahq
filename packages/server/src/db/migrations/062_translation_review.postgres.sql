-- A locale can require review of translations: those saved in the translation queue are submitted
-- as change requests instead of being applied (#187).
ALTER TABLE locale ADD COLUMN review_translations BOOLEAN NOT NULL DEFAULT FALSE;
