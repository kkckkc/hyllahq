-- GS1 Digital Link (#302): which attributes of the record hold the GTIN, batch and serial of the
-- link, and where the link resolves to (a URL template; the passport page when empty).
ALTER TABLE channel_passport ADD COLUMN gtin_attribute TEXT;
ALTER TABLE channel_passport ADD COLUMN batch_attribute TEXT;
ALTER TABLE channel_passport ADD COLUMN serial_attribute TEXT;
ALTER TABLE channel_passport ADD COLUMN target_template TEXT;
