-- Deleting a locale must never discard localized asset metadata (#465).
CREATE TABLE asset_link_alt_new (
  workspace_id TEXT NOT NULL,
  link_id      TEXT NOT NULL,
  locale       TEXT NOT NULL,
  text         TEXT NOT NULL CHECK (length(text) > 0),
  updated_by   TEXT REFERENCES app_user (id) ON DELETE SET NULL,
  updated_at   TEXT NOT NULL,
  PRIMARY KEY (workspace_id, link_id, locale),
  FOREIGN KEY (workspace_id, link_id) REFERENCES asset_link (workspace_id, id) ON DELETE CASCADE,
  FOREIGN KEY (workspace_id, locale) REFERENCES locale (workspace_id, code) ON DELETE NO ACTION
);

INSERT INTO asset_link_alt_new (workspace_id, link_id, locale, text, updated_by, updated_at)
SELECT workspace_id, link_id, locale, text, updated_by, updated_at FROM asset_link_alt;
DROP TABLE asset_link_alt;
ALTER TABLE asset_link_alt_new RENAME TO asset_link_alt;

CREATE TABLE asset_locale_file_new (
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
  FOREIGN KEY (workspace_id, locale) REFERENCES locale (workspace_id, code) ON DELETE NO ACTION
);

INSERT INTO asset_locale_file_new (
  workspace_id, id, asset_id, purpose, locale, file_key, content_type, size, sha256, created_by, created_at
)
SELECT workspace_id, id, asset_id, purpose, locale, file_key, content_type, size, sha256, created_by, created_at
FROM asset_locale_file;
DROP TABLE asset_locale_file;
ALTER TABLE asset_locale_file_new RENAME TO asset_locale_file;

CREATE INDEX asset_locale_file_asset ON asset_locale_file (asset_id);
CREATE INDEX asset_link_alt_locale ON asset_link_alt (workspace_id, locale);
CREATE INDEX asset_locale_file_locale ON asset_locale_file (workspace_id, locale);
