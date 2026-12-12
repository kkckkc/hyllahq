-- Currencies a channel takes, and the field name the channel uses for an attribute (#40).
CREATE TABLE channel_currency (
  workspace_id  TEXT NOT NULL,
  channel_code  TEXT NOT NULL,
  currency_code TEXT NOT NULL CHECK (currency_code ~ '^[A-Z]{3}$'),
  PRIMARY KEY (workspace_id, channel_code, currency_code),
  FOREIGN KEY (workspace_id, channel_code) REFERENCES channel (workspace_id, code) ON DELETE CASCADE
);

CREATE TABLE channel_attribute_mapping (
  workspace_id TEXT NOT NULL,
  channel_code TEXT NOT NULL,
  attribute_id TEXT NOT NULL,
  target_field TEXT NOT NULL CHECK (length(target_field) > 0),
  PRIMARY KEY (workspace_id, channel_code, attribute_id),
  UNIQUE (workspace_id, channel_code, target_field),
  FOREIGN KEY (workspace_id, channel_code) REFERENCES channel (workspace_id, code) ON DELETE CASCADE,
  FOREIGN KEY (workspace_id, attribute_id) REFERENCES attribute (workspace_id, id)
);

CREATE INDEX channel_attribute_mapping_attribute ON channel_attribute_mapping (workspace_id, attribute_id);
