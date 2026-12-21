-- What calls of external AI providers used, as the provider reported it (#425). A call that
-- reported nothing is kept with no tokens, so that it is still counted.
CREATE TABLE ai_usage (
  id            TEXT PRIMARY KEY,
  workspace_id  TEXT NOT NULL REFERENCES workspace (id) ON DELETE CASCADE,
  provider      TEXT NOT NULL,
  operation     TEXT NOT NULL,
  model         TEXT NOT NULL,
  input_tokens  BIGINT,
  output_tokens BIGINT,
  cost_micros   BIGINT,
  currency      TEXT,
  created_at    TIMESTAMPTZ NOT NULL
);

CREATE INDEX ai_usage_workspace ON ai_usage (workspace_id, created_at);
