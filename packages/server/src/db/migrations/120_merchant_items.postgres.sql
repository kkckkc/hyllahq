-- What each google_merchant target has sent of each record, and what Google says of it (#564). No key
-- to the record, as for amazon_item, nor to the run, which is purged before the product is gone.
CREATE TABLE merchant_item (
  target_id        TEXT NOT NULL REFERENCES delivery_target (id) ON DELETE CASCADE,
  entity_id        TEXT NOT NULL,
  workspace_id     TEXT NOT NULL REFERENCES workspace (id) ON DELETE CASCADE,
  offer_id         TEXT NOT NULL,
  content_language TEXT NOT NULL,
  feed_label       TEXT NOT NULL,
  -- The delivery that sent it last
  run_id           TEXT NOT NULL,
  status           TEXT NOT NULL CHECK (status IN ('sent', 'accepted', 'issues', 'deleted')),
  issues           JSONB NOT NULL,
  rejection_ids    JSONB NOT NULL,
  sent_at          TIMESTAMPTZ NOT NULL,
  checked_at       TIMESTAMPTZ,
  PRIMARY KEY (target_id, entity_id)
);
CREATE INDEX merchant_item_entity ON merchant_item (workspace_id, entity_id);
