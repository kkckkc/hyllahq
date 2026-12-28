-- Assortment rules (#687): what fills a catalog, as conditions per record type, kept as JSON.
ALTER TABLE catalog ADD COLUMN criteria JSONB;

-- Set by the conditions rather than by hand; what is set by hand always wins.
ALTER TABLE catalog_entity ADD COLUMN by_rule BOOLEAN NOT NULL DEFAULT FALSE;
