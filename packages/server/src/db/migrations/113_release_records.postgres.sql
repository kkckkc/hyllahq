-- Which records each release holds, and the version history position their content is from (#486).
-- sequence is null when it is not known. No key to the record: history outlives a deleted one.
CREATE TABLE release_record (
  release_id   TEXT NOT NULL REFERENCES channel_release (id) ON DELETE CASCADE,
  workspace_id TEXT NOT NULL,
  entity_id    TEXT NOT NULL,
  sequence     INTEGER,
  PRIMARY KEY (release_id, entity_id)
);
CREATE INDEX release_record_entity ON release_record (workspace_id, entity_id);

INSERT INTO release_record (release_id, workspace_id, entity_id, sequence)
SELECT DISTINCT r.id, r.workspace_id, item.value ->> 'entity_id',
  (SELECT MAX(c.sequence) FROM change_set c
   WHERE c.workspace_id = r.workspace_id AND c.created_at <= r.captured_at)
FROM channel_release r CROSS JOIN LATERAL json_array_elements(r.snapshot::json) AS item(value)
WHERE r.snapshot IS NOT NULL;

-- The release a listing was sent with; null for a delivery of live data. Kept here because
-- delivery runs are deleted after a while.
ALTER TABLE channel_listing ADD COLUMN release_id TEXT;
UPDATE channel_listing SET release_id = COALESCE(
  (SELECT release_id FROM delivery_run WHERE id = channel_listing.run_id),
  (SELECT release_id FROM release_delivery_receipt WHERE run_id = channel_listing.run_id)
);
