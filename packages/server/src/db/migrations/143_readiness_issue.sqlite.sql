-- What the job server found when it last evaluated a product for a channel (#691): a row for each
-- issue and each record the channel is sent that has it. Records with the same issue_key share the
-- issue. Goes with readiness_status, and is replaced together with it.
CREATE TABLE readiness_issue (
  workspace_id    TEXT NOT NULL,
  channel         TEXT NOT NULL,
  -- The product: the root of the record
  root_id         TEXT NOT NULL,
  issue_key       TEXT NOT NULL,
  entity_id       TEXT NOT NULL,
  severity        TEXT NOT NULL CHECK (severity IN ('blocking', 'warning')),
  code            TEXT NOT NULL,
  attribute_id    TEXT,
  -- Null when it applies to every locale of the channel
  locale          TEXT,
  fallback_locale TEXT,
  -- An issue goes at once when the rejection it tells of does
  rejection_id    TEXT REFERENCES channel_rejection (id) ON DELETE CASCADE,
  -- [attribute id, locale] of each value a user has to be able to read to be told; '' for none
  reads           TEXT NOT NULL,
  issue           TEXT NOT NULL,
  PRIMARY KEY (workspace_id, channel, root_id, issue_key, entity_id),
  FOREIGN KEY (workspace_id, channel) REFERENCES channel (workspace_id, code) ON DELETE CASCADE,
  FOREIGN KEY (workspace_id, root_id) REFERENCES entity (workspace_id, id) ON DELETE CASCADE,
  FOREIGN KEY (workspace_id, entity_id) REFERENCES entity (workspace_id, id) ON DELETE CASCADE
);

CREATE INDEX readiness_issue_root_idx ON readiness_issue (workspace_id, root_id);
CREATE INDEX readiness_issue_entity_idx ON readiness_issue (workspace_id, entity_id);
CREATE INDEX readiness_issue_rejection_idx ON readiness_issue (rejection_id)
  WHERE rejection_id IS NOT NULL;

-- Every product is evaluated again to fill the table
INSERT INTO readiness_stale (workspace_id, entity_id, token, attempts, priority, next_attempt_at)
SELECT workspace_id, id, 'migration-143', 0, 1, strftime('%Y-%m-%dT%H:%M:%fZ', 'now') FROM entity WHERE parent_id IS NULL
ON CONFLICT (workspace_id, entity_id) DO UPDATE SET
  token = excluded.token, attempts = 0, next_attempt_at = excluded.next_attempt_at;
