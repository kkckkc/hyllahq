-- GS1 GDSN exchange (#300): a delivery target can send to a GDSN data pool.
ALTER TABLE delivery_target DROP CONSTRAINT delivery_target_format_check;
ALTER TABLE delivery_target
  ADD CONSTRAINT delivery_target_format_check
  CHECK (format IN ('json', 'csv', 'google_xml', 'openai_jsonl', 'bmecat_xml', 'gdsn_xml'));
ALTER TABLE delivery_target ADD COLUMN gdsn JSONB;

-- What each gdsn_xml target has sent of each record. No key to the record, so that one that is
-- merged away can still be discontinued.
CREATE TABLE gdsn_item (
  target_id      TEXT NOT NULL REFERENCES delivery_target (id) ON DELETE CASCADE,
  entity_id      TEXT NOT NULL,
  workspace_id   TEXT NOT NULL REFERENCES workspace (id) ON DELETE CASCADE,
  gtin           TEXT NOT NULL,
  data           JSONB NOT NULL,
  content_hash   TEXT NOT NULL,
  message_id     TEXT NOT NULL,
  transaction_id TEXT NOT NULL,
  command        TEXT NOT NULL CHECK (command IN ('ADD', 'CHANGE_BY_REFRESH')),
  status         TEXT NOT NULL CHECK (status IN
                   ('sent', 'received', 'review', 'accepted', 'synchronised', 'rejected')),
  accepted       BOOLEAN NOT NULL,
  rejection_ids  JSONB NOT NULL,
  sent_at        TIMESTAMPTZ NOT NULL,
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
  messages      JSONB NOT NULL,
  received_at   TIMESTAMPTZ NOT NULL,
  PRIMARY KEY (target_id, entity_id, recipient_gln),
  FOREIGN KEY (target_id, entity_id) REFERENCES gdsn_item (target_id, entity_id) ON DELETE CASCADE
);
