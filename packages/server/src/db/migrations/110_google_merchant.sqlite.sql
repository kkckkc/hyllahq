-- migrate: foreign keys off
-- Google Merchant API delivery (#391): a delivery target can push products to Merchant Center.
-- SQLite cannot change a check, so the table is rebuilt.
CREATE TABLE delivery_target_new (
  id               TEXT PRIMARY KEY,
  workspace_id     TEXT NOT NULL,
  channel_code     TEXT NOT NULL,
  name             TEXT NOT NULL CHECK (length(name) > 0),
  method           TEXT NOT NULL CHECK (method IN ('file', 'http', 's3', 'sftp', 'amazon', 'google_merchant')),
  format           TEXT NOT NULL CHECK (format IN ('json', 'csv', 'google_xml', 'openai_jsonl', 'bmecat_xml', 'gdsn_xml', 'amazon_listings', 'google_merchant')),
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
  gdsn             TEXT,
  amazon           TEXT,
  fast_path        TEXT,
  merchant         TEXT,
  FOREIGN KEY (workspace_id, channel_code) REFERENCES channel (workspace_id, code)
    ON DELETE CASCADE
);

INSERT INTO delivery_target_new (id, workspace_id, channel_code, name, method, format, locale,
  config, secret_encrypted, enabled, recurrence, owner_user_id, reach, schedule_id, created_at,
  updated_at, validation_rules, output_template, gdsn, amazon, fast_path)
SELECT id, workspace_id, channel_code, name, method, format, locale, config, secret_encrypted,
  enabled, recurrence, owner_user_id, reach, schedule_id, created_at, updated_at, validation_rules,
  output_template, gdsn, amazon, fast_path
FROM delivery_target;

DROP TABLE delivery_target;
ALTER TABLE delivery_target_new RENAME TO delivery_target;

CREATE UNIQUE INDEX delivery_target_name ON delivery_target (workspace_id, channel_code, name);
