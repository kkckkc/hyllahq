-- Categories and families AI providers propose for a record, held until a person accepts them
-- (#52). A row is kept after the decision, as the record of the model and input it came from.
CREATE TABLE ai_classification (
  id           TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL,
  entity_id    TEXT NOT NULL,
  kind         TEXT NOT NULL CHECK (kind IN ('category', 'family')),
  -- The tree of a proposed category; '' for a family
  tree_code    TEXT NOT NULL,
  category_id  TEXT,
  family_id    TEXT,
  confidence   DOUBLE PRECISION NOT NULL CHECK (confidence >= 0 AND confidence <= 1),
  reason       TEXT,
  provider     TEXT NOT NULL,
  model        TEXT NOT NULL,
  input        JSONB NOT NULL,
  -- The family of the record when a family was asked for; null for a category
  base_family  TEXT,
  status       TEXT NOT NULL CHECK (status IN ('proposed', 'accepted', 'rejected', 'replaced')),
  requested_by TEXT REFERENCES app_user (id) ON DELETE SET NULL,
  created_at   TIMESTAMPTZ NOT NULL,
  decided_by   TEXT REFERENCES app_user (id) ON DELETE SET NULL,
  decided_at   TIMESTAMPTZ,
  CHECK ((kind = 'category') = (category_id IS NOT NULL AND family_id IS NULL AND tree_code <> '')),
  CHECK ((kind = 'family') = (family_id IS NOT NULL AND category_id IS NULL AND tree_code = '')),
  FOREIGN KEY (workspace_id, entity_id) REFERENCES entity (workspace_id, id) ON DELETE CASCADE,
  FOREIGN KEY (workspace_id, tree_code, category_id)
    REFERENCES category (workspace_id, tree_code, id) ON DELETE CASCADE,
  FOREIGN KEY (workspace_id, family_id) REFERENCES family (workspace_id, id) ON DELETE CASCADE
);

-- One provider proposes a category or family at most once at a time
CREATE UNIQUE INDEX ai_classification_open
  ON ai_classification (workspace_id, entity_id, kind, tree_code, provider,
    coalesce(category_id, family_id))
  WHERE status = 'proposed';
CREATE INDEX ai_classification_status
  ON ai_classification (workspace_id, status, created_at, id);
CREATE INDEX ai_classification_entity ON ai_classification (workspace_id, entity_id);
