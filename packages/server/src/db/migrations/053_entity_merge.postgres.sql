-- Records merged away into another (#195), so that the old id keeps leading to the survivor. No
-- foreign key to the merged record, which no longer exists; deleting the survivor forgets the rows.
CREATE TABLE entity_merge (
  workspace_id TEXT NOT NULL,
  merged_id    TEXT NOT NULL,
  into_id      TEXT NOT NULL,
  -- What the merged record was called when it was merged
  label        TEXT NOT NULL,
  -- The change set of the merge
  sequence     INTEGER NOT NULL,
  merged_by    TEXT REFERENCES app_user (id) ON DELETE SET NULL,
  merged_at    TIMESTAMPTZ NOT NULL,
  PRIMARY KEY (workspace_id, merged_id),
  FOREIGN KEY (workspace_id, into_id) REFERENCES entity (workspace_id, id) ON DELETE CASCADE
);

CREATE INDEX entity_merge_into ON entity_merge (workspace_id, into_id);
