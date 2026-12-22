-- Deleting a locale must never discard localized asset metadata (#465).
ALTER TABLE asset_link_alt
  DROP CONSTRAINT asset_link_alt_workspace_id_locale_fkey,
  ADD FOREIGN KEY (workspace_id, locale) REFERENCES locale (workspace_id, code) ON DELETE NO ACTION;

ALTER TABLE asset_locale_file
  DROP CONSTRAINT asset_locale_file_workspace_id_locale_fkey,
  ADD FOREIGN KEY (workspace_id, locale) REFERENCES locale (workspace_id, code) ON DELETE NO ACTION;

CREATE INDEX asset_link_alt_locale ON asset_link_alt (workspace_id, locale);
CREATE INDEX asset_locale_file_locale ON asset_locale_file (workspace_id, locale);
