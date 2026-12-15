ALTER TABLE delivery_target ADD COLUMN validation_rules TEXT NOT NULL DEFAULT '[]';
ALTER TABLE delivery_run ADD COLUMN rejected_records INTEGER NOT NULL DEFAULT 0;
ALTER TABLE delivery_run ADD COLUMN validation_reach TEXT;

CREATE TABLE delivery_rejection (
  run_id   TEXT NOT NULL REFERENCES delivery_run (id) ON DELETE CASCADE,
  position INTEGER NOT NULL,
  details  TEXT NOT NULL,
  PRIMARY KEY (run_id, position)
);
