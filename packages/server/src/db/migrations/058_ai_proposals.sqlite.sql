-- Values AI providers propose, held until a person accepts them (#50). A row is kept after the
-- decision, as the record of the model and input a value came from.
CREATE TABLE ai_proposal (
  id           TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL,
  entity_id    TEXT NOT NULL,
  attribute_id TEXT NOT NULL,
  locale       TEXT NOT NULL,
  channel      TEXT NOT NULL,
  provider     TEXT NOT NULL,
  model        TEXT NOT NULL,
  value        TEXT NOT NULL,
  input        TEXT NOT NULL,
  base_value   TEXT NOT NULL,
  status       TEXT NOT NULL CHECK (status IN ('proposed', 'accepted', 'rejected', 'replaced')),
  requested_by TEXT REFERENCES app_user (id) ON DELETE SET NULL,
  created_at   TEXT NOT NULL,
  decided_by   TEXT REFERENCES app_user (id) ON DELETE SET NULL,
  decided_at   TEXT,
  FOREIGN KEY (workspace_id, entity_id) REFERENCES entity (workspace_id, id) ON DELETE CASCADE,
  FOREIGN KEY (workspace_id, attribute_id) REFERENCES attribute (workspace_id, id) ON DELETE CASCADE
);

-- One provider has at most one open proposal for a value
CREATE UNIQUE INDEX ai_proposal_open
  ON ai_proposal (workspace_id, entity_id, attribute_id, locale, channel, provider)
  WHERE status = 'proposed';
CREATE INDEX ai_proposal_status ON ai_proposal (workspace_id, status, created_at, id);
CREATE INDEX ai_proposal_entity ON ai_proposal (workspace_id, entity_id);

-- Proposals made before this table move here
INSERT INTO ai_proposal (id, workspace_id, entity_id, attribute_id, locale, channel, provider,
  model, value, input, base_value, status, requested_by, created_at)
SELECT lower(hex(randomblob(16))), workspace_id, entity_id, attribute_id, locale, channel,
  substr(source, 4), coalesce(raw_ref, ''), value, 'null', 'null', 'proposed',
  (SELECT id FROM app_user WHERE app_user.id = value_candidate.actor), updated_at
FROM value_candidate WHERE state = 'proposed' AND source LIKE 'ai:%';
DELETE FROM value_candidate WHERE state = 'proposed' AND source LIKE 'ai:%';

CREATE TABLE workspace_ai_config (
  workspace_id  TEXT PRIMARY KEY REFERENCES workspace (id) ON DELETE CASCADE,
  enabled       INTEGER NOT NULL,
  provider      TEXT NOT NULL CHECK (provider IN ('openai', 'openrouter')),
  api_key_enc   TEXT,
  base_url      TEXT,
  model         TEXT,
  temperature   REAL,
  system_prompt TEXT,
  updated_at    TEXT NOT NULL
);
