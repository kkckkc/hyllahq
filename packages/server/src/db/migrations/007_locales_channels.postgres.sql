-- Attributes declare whether their values vary by locale and by channel. Existing attributes
-- vary by neither.
ALTER TABLE attribute ADD COLUMN localizable BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE attribute ADD COLUMN scopable BOOLEAN NOT NULL DEFAULT FALSE;

-- A locale falls back to one other locale (sv-FI to sv-SE to en).
CREATE TABLE locale (
  workspace_id  TEXT NOT NULL REFERENCES workspace (id),
  code          TEXT NOT NULL,
  label         TEXT NOT NULL,
  fallback_code TEXT,
  created_at    TIMESTAMPTZ NOT NULL,
  PRIMARY KEY (workspace_id, code),
  FOREIGN KEY (workspace_id, fallback_code) REFERENCES locale (workspace_id, code)
);

CREATE TABLE channel (
  workspace_id TEXT NOT NULL REFERENCES workspace (id),
  code         TEXT NOT NULL,
  label        TEXT NOT NULL,
  created_at   TIMESTAMPTZ NOT NULL,
  PRIMARY KEY (workspace_id, code)
);

CREATE TABLE channel_locale (
  workspace_id TEXT NOT NULL,
  channel_code TEXT NOT NULL,
  locale_code  TEXT NOT NULL,
  PRIMARY KEY (workspace_id, channel_code, locale_code),
  FOREIGN KEY (workspace_id, channel_code) REFERENCES channel (workspace_id, code),
  FOREIGN KEY (workspace_id, locale_code) REFERENCES locale (workspace_id, code)
);
