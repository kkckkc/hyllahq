-- How a channel reshapes values: the settings of a mapped attribute, and templated fields (#41).
ALTER TABLE channel_attribute_mapping ADD COLUMN transform TEXT;

CREATE TABLE channel_template (
  workspace_id     TEXT NOT NULL,
  channel_code     TEXT NOT NULL,
  target_field     TEXT NOT NULL CHECK (length(target_field) > 0),
  template         TEXT NOT NULL,
  locale_templates TEXT NOT NULL,
  PRIMARY KEY (workspace_id, channel_code, target_field),
  FOREIGN KEY (workspace_id, channel_code) REFERENCES channel (workspace_id, code) ON DELETE CASCADE
);
