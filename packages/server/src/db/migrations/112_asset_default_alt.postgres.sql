-- The default alt text of an image per locale, which its links use where they have none (#483).
CREATE TABLE asset_alt (
  workspace_id TEXT NOT NULL,
  asset_id     TEXT NOT NULL REFERENCES asset (id) ON DELETE CASCADE,
  locale       TEXT NOT NULL,
  text         TEXT NOT NULL CHECK (length(text) > 0),
  updated_by   TEXT REFERENCES app_user (id) ON DELETE SET NULL,
  updated_at   TIMESTAMPTZ NOT NULL,
  PRIMARY KEY (workspace_id, asset_id, locale),
  FOREIGN KEY (workspace_id, locale) REFERENCES locale (workspace_id, code) ON DELETE NO ACTION
);

CREATE INDEX asset_alt_asset ON asset_alt (asset_id);
CREATE INDEX asset_alt_locale ON asset_alt (workspace_id, locale);
