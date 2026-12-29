-- Channels that send part of their catalog (#690): conditions per record type, kept as JSON.
ALTER TABLE channel ADD COLUMN criteria JSONB;

-- The products that meet them. One of a type with conditions that is not here is not sent.
CREATE TABLE channel_product (
  workspace_id TEXT NOT NULL,
  channel_code TEXT NOT NULL,
  entity_id    TEXT NOT NULL,
  PRIMARY KEY (workspace_id, channel_code, entity_id),
  FOREIGN KEY (workspace_id, channel_code) REFERENCES channel (workspace_id, code) ON DELETE CASCADE,
  FOREIGN KEY (workspace_id, entity_id) REFERENCES entity (workspace_id, id) ON DELETE CASCADE
);

CREATE INDEX channel_product_entity_idx ON channel_product (workspace_id, entity_id);
