-- migrate: foreign keys off
-- GS1 GDSN exchange (#300): a delivery target can send to a GDSN data pool.
-- SQLite cannot change a check, so the table is rebuilt.
CREATE TABLE delivery_target_new (
  id               TEXT PRIMARY KEY,
  workspace_id     TEXT NOT NULL,
  channel_code     TEXT NOT NULL,
  name             TEXT NOT NULL CHECK (length(name) > 0),
  method           TEXT NOT NULL CHECK (method IN ('file', 'http', 's3', 'sftp')),
  format           TEXT NOT NULL CHECK (format IN ('json', 'csv', 'google_xml', 'openai_jsonl', 'bmecat_xml', 'gdsn_xml')),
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

-- What each gdsn_xml target has sent of each record. No key to the record, so that one that is
-- merged away can still be discontinued.
CREATE TABLE gdsn_item (
  target_id      TEXT NOT NULL REFERENCES delivery_target (id) ON DELETE CASCADE,
  entity_id      TEXT NOT NULL,
  workspace_id   TEXT NOT NULL REFERENCES workspace (id) ON DELETE CASCADE,
  gtin           TEXT NOT NULL,
  data           TEXT NOT NULL,
  content_hash   TEXT NOT NULL,
  message_id     TEXT NOT NULL,
  transaction_id TEXT NOT NULL,
  command        TEXT NOT NULL CHECK (command IN ('ADD', 'CHANGE_BY_REFRESH')),
  status         TEXT NOT NULL CHECK (status IN
                   ('sent', 'received', 'review', 'accepted', 'synchronised', 'rejected')),
  accepted       INTEGER NOT NULL CHECK (accepted IN (0, 1)),
  rejection_ids  TEXT NOT NULL,
  sent_at        TEXT NOT NULL,
  PRIMARY KEY (target_id, entity_id)
);
CREATE INDEX gdsn_item_entity ON gdsn_item (workspace_id, entity_id);

-- The latest answer about an item from each recipient; '' is the data pool itself.
CREATE TABLE gdsn_response (
  target_id     TEXT NOT NULL,
  entity_id     TEXT NOT NULL,
  recipient_gln TEXT NOT NULL,
  status        TEXT NOT NULL CHECK (status IN
                  ('received', 'review', 'accepted', 'synchronised', 'rejected')),
  messages      TEXT NOT NULL,
  received_at   TEXT NOT NULL,
  PRIMARY KEY (target_id, entity_id, recipient_gln),
  FOREIGN KEY (target_id, entity_id) REFERENCES gdsn_item (target_id, entity_id) ON DELETE CASCADE
);
