-- The changes that make up the versions of a record, one row per changed thing, under a change
-- set that carries the sequence, actor and time. A version is a change set: all changes made by one
-- request share it. Like audit_event it has no foreign keys, so history outlives deleted rows.
-- kind is field, value, catalog, relation, category or identifier; target_key says which one of
-- that kind, and old_value / new_value are null when it did not exist before / does not any more.
CREATE TABLE entity_change (
  change_set_id TEXT NOT NULL REFERENCES change_set (id),
  ordinal       INTEGER NOT NULL,
  workspace_id  TEXT NOT NULL,
  entity_id     TEXT NOT NULL,
  kind          TEXT NOT NULL,
  target_key    TEXT NOT NULL,
  old_value     JSONB,
  new_value     JSONB,
  PRIMARY KEY (change_set_id, ordinal)
);

CREATE INDEX entity_change_entity_idx ON entity_change (workspace_id, entity_id);

-- Earlier value changes become versions of their record
INSERT INTO entity_change (change_set_id, ordinal, workspace_id, entity_id, kind, target_key,
  old_value, new_value)
SELECT vc.change_set_id, vc.ordinal, cs.workspace_id, vc.entity_id, 'value',
  vc.attribute_id || '|' || vc.locale || '|' || vc.channel || '|' || vc.source,
  CASE WHEN vc.old_state IS NULL THEN NULL ELSE jsonb_build_object('state', vc.old_state,
    'value', vc.old_value) END,
  CASE WHEN vc.new_state IS NULL THEN NULL ELSE jsonb_build_object('state', vc.new_state,
    'value', vc.new_value) END
FROM value_change vc JOIN change_set cs ON cs.id = vc.change_set_id;
