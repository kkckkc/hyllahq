ALTER TABLE delivery_target ADD COLUMN validation_rules JSONB NOT NULL DEFAULT '[]';
ALTER TABLE delivery_run ADD COLUMN rejected_records INTEGER NOT NULL DEFAULT 0;
ALTER TABLE delivery_run ADD COLUMN validation_reach JSONB;

CREATE TABLE delivery_rejection (
  run_id   TEXT NOT NULL REFERENCES delivery_run (id) ON DELETE CASCADE,
  position INTEGER NOT NULL,
  details  JSONB NOT NULL,
  PRIMARY KEY (run_id, position)
);
