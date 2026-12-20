-- Amazon listings connector (#192): a delivery target can list products on Amazon.
ALTER TABLE delivery_target DROP CONSTRAINT delivery_target_method_check;
ALTER TABLE delivery_target
  ADD CONSTRAINT delivery_target_method_check
  CHECK (method IN ('file', 'http', 's3', 'sftp', 'amazon'));
ALTER TABLE delivery_target DROP CONSTRAINT delivery_target_format_check;
ALTER TABLE delivery_target
  ADD CONSTRAINT delivery_target_format_check
  CHECK (format IN
    ('json', 'csv', 'google_xml', 'openai_jsonl', 'bmecat_xml', 'gdsn_xml', 'amazon_listings'));
ALTER TABLE delivery_target ADD COLUMN amazon JSONB;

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
  issues        JSONB NOT NULL,
  rejection_ids JSONB NOT NULL,
  sent_at       TIMESTAMPTZ NOT NULL,
  checked_at    TIMESTAMPTZ,
  PRIMARY KEY (target_id, entity_id)
);
CREATE INDEX amazon_item_entity ON amazon_item (workspace_id, entity_id);

-- The product type schemas fetched from Amazon, which differ by seller.
CREATE TABLE amazon_product_type (
  target_id    TEXT NOT NULL REFERENCES delivery_target (id) ON DELETE CASCADE,
  product_type TEXT NOT NULL,
  -- The marketplace and seller the schema is for
  scope        TEXT NOT NULL,
  schema       JSONB NOT NULL,
  fetched_at   TIMESTAMPTZ NOT NULL,
  PRIMARY KEY (target_id, product_type)
);
