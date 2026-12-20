-- migrate: foreign keys off
-- Amazon listings connector (#192): a delivery target can list products on Amazon.
-- SQLite cannot change a check, so the table is rebuilt.
CREATE TABLE delivery_target_new (
  id               TEXT PRIMARY KEY,
  workspace_id     TEXT NOT NULL,
  channel_code     TEXT NOT NULL,
  name             TEXT NOT NULL CHECK (length(name) > 0),
  method           TEXT NOT NULL CHECK (method IN ('file', 'http', 's3', 'sftp', 'amazon')),
  format           TEXT NOT NULL CHECK (format IN ('json', 'csv', 'google_xml', 'openai_jsonl', 'bmecat_xml', 'gdsn_xml', 'amazon_listings')),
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
  FOREIGN KEY (workspace_id, channel_code) REFERENCES channel (workspace_id, code)
    ON DELETE CASCADE
);

INSERT INTO delivery_target_new (id, workspace_id, channel_code, name, method, format, locale,
  config, secret_encrypted, enabled, recurrence, owner_user_id, reach, schedule_id, created_at,
  updated_at, validation_rules, output_template, gdsn)
SELECT id, workspace_id, channel_code, name, method, format, locale, config, secret_encrypted, enabled, recurrence, owner_user_id, reach, schedule_id, created_at, updated_at, validation_rules, output_template, gdsn
FROM delivery_target;

DROP TABLE delivery_target;
ALTER TABLE delivery_target_new RENAME TO delivery_target;

CREATE UNIQUE INDEX delivery_target_name ON delivery_target (workspace_id, channel_code, name);

-- What each amazon_listings target has listed of each record. No key to the record, so that one
-- that is merged away can still be deleted at Amazon.
CREATE TABLE amazon_item (
  target_id     TEXT NOT NULL REFERENCES delivery_target (id) ON DELETE CASCADE,
  entity_id     TEXT NOT NULL,
  workspace_id  TEXT NOT NULL REFERENCES workspace (id) ON DELETE CASCADE,
  sku           TEXT NOT NULL,
  parent_sku    TEXT,
  product_type  TEXT NOT NULL,
  asin          TEXT,
  content_hash  TEXT NOT NULL,
  offer_hash    TEXT NOT NULL,
  status        TEXT NOT NULL CHECK (status IN
                  ('accepted', 'invalid', 'live', 'issues', 'deleted')),
  issues        TEXT NOT NULL,
  rejection_ids TEXT NOT NULL,
  sent_at       TEXT NOT NULL,
  checked_at    TEXT,
  PRIMARY KEY (target_id, entity_id)
);
CREATE INDEX amazon_item_entity ON amazon_item (workspace_id, entity_id);

-- The product type schemas fetched from Amazon, which differ by seller.
CREATE TABLE amazon_product_type (
  target_id    TEXT NOT NULL REFERENCES delivery_target (id) ON DELETE CASCADE,
  product_type TEXT NOT NULL,
  -- The marketplace and seller the schema is for
  scope        TEXT NOT NULL,
  schema       TEXT NOT NULL,
  fetched_at   TEXT NOT NULL,
  PRIMARY KEY (target_id, product_type)
);
