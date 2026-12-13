-- The translations of a locale, which the outdated translation filter starts from
CREATE INDEX value_candidate_translation ON value_candidate (workspace_id, locale, entity_id)
  WHERE source_sequence IS NOT NULL;
