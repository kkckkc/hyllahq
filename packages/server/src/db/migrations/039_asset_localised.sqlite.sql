-- Localised asset metadata (#164). Alt text belongs to a link, so the same image can describe
-- itself differently on two records; it goes with the link, and with the locale.
CREATE TABLE asset_link_alt (
  workspace_id TEXT NOT NULL,
  link_id      TEXT NOT NULL,
  locale       TEXT NOT NULL,
  text         TEXT NOT NULL CHECK (length(text) > 0),
  updated_by   TEXT REFERENCES app_user (id) ON DELETE SET NULL,
  updated_at   TEXT NOT NULL,
  PRIMARY KEY (workspace_id, link_id, locale),
  FOREIGN KEY (workspace_id, link_id) REFERENCES asset_link (workspace_id, id) ON DELETE CASCADE,
  FOREIGN KEY (workspace_id, locale) REFERENCES locale (workspace_id, code) ON DELETE CASCADE
);

-- A file of an asset in one locale: the caption (WebVTT) of a video, or the language version of
-- a document. The bytes are in file storage under scope 'asset-locale-files' as file_key.
CREATE TABLE asset_locale_file (
  workspace_id TEXT NOT NULL,
  id           TEXT NOT NULL,
  asset_id     TEXT NOT NULL REFERENCES asset (id) ON DELETE CASCADE,
  purpose      TEXT NOT NULL CHECK (purpose IN ('caption', 'version')),
  locale       TEXT NOT NULL,
  file_key     TEXT NOT NULL,
  content_type TEXT NOT NULL,
  size         INTEGER NOT NULL,
  sha256       TEXT NOT NULL,
  created_by   TEXT REFERENCES app_user (id) ON DELETE SET NULL,
  created_at   TEXT NOT NULL,
  PRIMARY KEY (workspace_id, id),
  UNIQUE (workspace_id, asset_id, purpose, locale),
  FOREIGN KEY (workspace_id, locale) REFERENCES locale (workspace_id, code) ON DELETE CASCADE
);

CREATE INDEX asset_locale_file_asset ON asset_locale_file (asset_id);

-- A role can require alt text, in every locale of the channels, to count towards completeness
ALTER TABLE asset_role ADD COLUMN alt_required INTEGER NOT NULL DEFAULT 0 CHECK (alt_required IN (0, 1));
