-- Rules can be drafts, active or paused (#671). One that was off holds no values, as a paused one
-- does whose values have been removed.
ALTER TABLE derivation_rule ADD COLUMN status TEXT NOT NULL DEFAULT 'active'
  CHECK (status IN ('draft', 'active', 'paused'));
UPDATE derivation_rule SET status = 'paused' WHERE NOT enabled;
ALTER TABLE derivation_rule DROP COLUMN enabled;

-- All there is of a draft, which can be unfinished; the definition has what is finished in it
ALTER TABLE derivation_rule ADD COLUMN draft TEXT;

-- Who last changed the rule. Not a foreign key, as in change_set
ALTER TABLE derivation_rule ADD COLUMN updated_by TEXT;
UPDATE derivation_rule SET updated_by = (
  SELECT cs.actor FROM audit_event ae JOIN change_set cs ON cs.id = ae.change_set_id
  WHERE ae.workspace_id = derivation_rule.workspace_id AND ae.target_kind = 'rule'
    AND ae.target_id = derivation_rule.id
  ORDER BY cs.sequence DESC LIMIT 1
);

-- The last run over all records. Kept here as runs are removed after a while
ALTER TABLE derivation_rule ADD COLUMN last_run_id TEXT;
ALTER TABLE derivation_rule ADD COLUMN last_run_at TIMESTAMPTZ;
ALTER TABLE derivation_rule ADD COLUMN last_run_failed INTEGER;

-- To count and find the values of a rule
CREATE INDEX value_candidate_source_idx ON value_candidate (workspace_id, source);
