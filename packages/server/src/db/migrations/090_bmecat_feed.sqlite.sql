-- migrate: foreign keys off
-- AI shopping agent feeds (#299): a delivery target can produce a BMEcat catalog.
-- SQLite cannot change a check, so the table is rebuilt.
CREATE TABLE delivery_target_new (
  id               TEXT PRIMARY KEY,
  workspace_id     TEXT NOT NULL,
  channel_code     TEXT NOT NULL,
  name             TEXT NOT NULL CHECK (length(name) > 0),
  method           TEXT NOT NULL CHECK (method IN ('file', 'http', 's3', 'sftp')),
  format           TEXT NOT NULL CHECK (format IN ('json', 'csv', 'google_xml', 'openai_jsonl', 'bmecat_xml')),
  locale           TEXT NOT NULL,
  config           TEXT NOT NULL,
  -- Encrypted with the installation's key; never returned
  secret_encrypted TEXT,
  enabled          INTEGER NOT NULL,
  recurrence       TEXT,
  owner_user_id    TEXT NOT NULL REFERENCES app_user (id),
  reach            TEXT,
  schedule_id      TEXT,
  created_at       TEXT NOT NULL,
  updated_at       TEXT NOT NULL,
  validation_rules TEXT NOT NULL DEFAULT '[]',
  output_template  TEXT,
  FOREIGN KEY (workspace_id, channel_code) REFERENCES channel (workspace_id, code)
    ON DELETE CASCADE
);

INSERT INTO delivery_target_new (id, workspace_id, channel_code, name, method, format, locale,
  config, secret_encrypted, enabled, recurrence, owner_user_id, reach, schedule_id, created_at,
  updated_at, validation_rules, output_template)
SELECT id, workspace_id, channel_code, name, method, format, locale, config, secret_encrypted,
  enabled, recurrence, owner_user_id, reach, schedule_id, created_at, updated_at,
  validation_rules, output_template
FROM delivery_target;

DROP TABLE delivery_target;
ALTER TABLE delivery_target_new RENAME TO delivery_target;

CREATE UNIQUE INDEX delivery_target_name ON delivery_target (workspace_id, channel_code, name);
