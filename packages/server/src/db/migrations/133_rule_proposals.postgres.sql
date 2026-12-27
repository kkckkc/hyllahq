-- Rules that propose instead of write (#666). A proposal of a rule has no author; the rule is kept by
-- code, as in the source of its values. A record has at most one open proposal of each rule.
ALTER TABLE change_request ADD COLUMN rule_code TEXT;
CREATE UNIQUE INDEX change_request_rule_pending
  ON change_request (workspace_id, rule_code, entity_id)
  WHERE rule_code IS NOT NULL AND status = 'pending';

-- What the rule had read when it proposed the value, so that one that was rejected is not proposed
-- again until that changes
ALTER TABLE change_request_item ADD COLUMN inputs_hash TEXT;

-- Records waiting for the job server to work out what rules propose for them, as in quality_stale
CREATE TABLE rule_proposal_stale (
  workspace_id    TEXT NOT NULL,
  entity_id       TEXT NOT NULL,
  token           TEXT NOT NULL,
  claim           TEXT,
  attempts        INTEGER NOT NULL,
  next_attempt_at TIMESTAMPTZ NOT NULL,
  PRIMARY KEY (workspace_id, entity_id),
  FOREIGN KEY (workspace_id, entity_id) REFERENCES entity (workspace_id, id) ON DELETE CASCADE
);

CREATE INDEX rule_proposal_stale_due_idx ON rule_proposal_stale (next_attempt_at);
