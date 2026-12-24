-- The name of the uploaded file (#531). Files from before get the name they were downloaded as.
ALTER TABLE asset_locale_file ADD COLUMN name TEXT NOT NULL DEFAULT '';

UPDATE asset_locale_file SET name =
  (SELECT asset.name FROM asset WHERE asset.id = asset_locale_file.asset_id)
  || '.' || locale || CASE purpose WHEN 'caption' THEN '.vtt' ELSE '.pdf' END;
