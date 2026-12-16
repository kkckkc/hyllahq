-- A shopping feed (#45): the images of a channel can be given public links, and a delivery target
-- can produce a Google Shopping feed.
ALTER TABLE channel_asset_delivery ADD COLUMN public_images BOOLEAN NOT NULL DEFAULT FALSE;

CREATE INDEX asset_rendition_file ON asset_rendition (workspace_id, file_key);

ALTER TABLE delivery_target DROP CONSTRAINT delivery_target_format_check;
ALTER TABLE delivery_target
  ADD CONSTRAINT delivery_target_format_check CHECK (format IN ('json', 'csv', 'google_xml'));
