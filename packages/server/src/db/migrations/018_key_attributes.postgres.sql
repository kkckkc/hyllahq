-- Key attributes are shown as columns in the list of records, and name a record in it.
ALTER TABLE attribute ADD COLUMN key_attribute BOOLEAN NOT NULL DEFAULT FALSE;
