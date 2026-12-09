-- One row per audited change, under a change set that carries the sequence, actor and time. Like
-- value_change it has no foreign keys to what it describes, so the log outlives deleted rows. The
-- label is what the target was called at the time. schema_version counts the events of one schema
-- target, so a definition can be followed version by version.
CREATE TABLE audit_event (
  change_set_id  TEXT NOT NULL REFERENCES change_set (id),
  ordinal        INTEGER NOT NULL,
  workspace_id   TEXT NOT NULL,
  target_kind    TEXT NOT NULL,
  target_id      TEXT NOT NULL,
  target_label   TEXT,
  action         TEXT NOT NULL,
  schema_version INTEGER,
  entity_id      TEXT,
  old_value      JSONB,
  new_value      JSONB,
  PRIMARY KEY (change_set_id, ordinal)
);

CREATE INDEX audit_event_target_idx ON audit_event (workspace_id, target_kind, target_id);
CREATE INDEX audit_event_entity_idx ON audit_event (workspace_id, entity_id);

-- Earlier value changes join the log
INSERT INTO audit_event (change_set_id, ordinal, workspace_id, target_kind, target_id,
  target_label, action, schema_version, entity_id, old_value, new_value)
SELECT vc.change_set_id, vc.ordinal, cs.workspace_id, 'value', vc.attribute_id, vc.attribute_id,
  CASE WHEN vc.old_state IS NULL THEN 'create' WHEN vc.new_state IS NULL THEN 'delete'
       ELSE 'update' END,
  NULL, vc.entity_id,
  CASE WHEN vc.old_state IS NULL THEN NULL ELSE jsonb_build_object('locale', vc.locale,
    'channel', vc.channel, 'source', vc.source, 'state', vc.old_state,
    'value', vc.old_value) END,
  CASE WHEN vc.new_state IS NULL THEN NULL ELSE jsonb_build_object('locale', vc.locale,
    'channel', vc.channel, 'source', vc.source, 'state', vc.new_state,
    'value', vc.new_value) END
FROM value_change vc JOIN change_set cs ON cs.id = vc.change_set_id;
