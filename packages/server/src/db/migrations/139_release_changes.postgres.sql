-- What a release changes on each of its targets (#697), compared with what the target held when the
-- release was last checked or frozen. Kept, as channel_listing then moves on.
CREATE TABLE release_change (
  release_id TEXT NOT NULL REFERENCES channel_release (id) ON DELETE CASCADE,
  -- Not a key, as a target can be deleted after it was sent the release
  target_id  TEXT NOT NULL,
  entity_id  TEXT NOT NULL,
  product_id TEXT NOT NULL,
  kind       TEXT NOT NULL CHECK (kind IN ('added', 'changed', 'removed')),
  -- What differs in a changed record, as JSON text
  fields     TEXT NOT NULL,
  PRIMARY KEY (release_id, target_id, entity_id)
);
CREATE INDEX release_change_product ON release_change (release_id, product_id);
