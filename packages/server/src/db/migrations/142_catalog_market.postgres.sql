-- The market of a catalog (#688): its channels follow its locales and currencies unless they have their own.
ALTER TABLE catalog ADD COLUMN country TEXT;
ALTER TABLE catalog ADD COLUMN size_system TEXT;

CREATE TABLE catalog_locale (
  workspace_id TEXT NOT NULL,
  catalog_code TEXT NOT NULL,
  locale_code  TEXT NOT NULL,
  PRIMARY KEY (workspace_id, catalog_code, locale_code),
  FOREIGN KEY (workspace_id, catalog_code) REFERENCES catalog (workspace_id, code) ON DELETE CASCADE,
  FOREIGN KEY (workspace_id, locale_code) REFERENCES locale (workspace_id, code)
);

CREATE TABLE catalog_currency (
  workspace_id  TEXT NOT NULL,
  catalog_code  TEXT NOT NULL,
  currency_code TEXT NOT NULL CHECK (currency_code ~ '^[A-Z]{3}$'),
  PRIMARY KEY (workspace_id, catalog_code, currency_code),
  FOREIGN KEY (workspace_id, catalog_code) REFERENCES catalog (workspace_id, code) ON DELETE CASCADE
);

-- Channels that exist keep what they have, also when that is nothing.
ALTER TABLE channel ADD COLUMN locales_from_catalog BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE channel ADD COLUMN currencies_from_catalog BOOLEAN NOT NULL DEFAULT FALSE;
