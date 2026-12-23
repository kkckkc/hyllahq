-- Whether records of the type can be placed in categories, and count in the category trees (#541).
ALTER TABLE entity_type ADD COLUMN can_be_categorized BOOLEAN NOT NULL DEFAULT FALSE;
