-- Smart categories (#547): a category whose entities follow search criteria, kept as JSON.
ALTER TABLE category ADD COLUMN rule JSONB;
