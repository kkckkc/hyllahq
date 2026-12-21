-- Alt text AI providers propose for an image link in a locale (#382). Accepting one sets the alt
-- text of the link; the proposal goes with the link when it is unlinked.
CREATE TABLE ai_alt_proposal (
  id           TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspace (id) ON DELETE CASCADE,
  link_id      TEXT NOT NULL,
  locale       TEXT NOT NULL,
  text         TEXT NOT NULL,
  provider     TEXT NOT NULL,
  model        TEXT NOT NULL,
  input        JSONB NOT NULL,
  status       TEXT NOT NULL CHECK (status IN ('proposed', 'accepted', 'rejected', 'replaced')),
  requested_by TEXT REFERENCES app_user (id) ON DELETE SET NULL,
  created_at   TIMESTAMPTZ NOT NULL,
  decided_by   TEXT REFERENCES app_user (id) ON DELETE SET NULL,
  decided_at   TIMESTAMPTZ,
  FOREIGN KEY (workspace_id, link_id) REFERENCES asset_link (workspace_id, id) ON DELETE CASCADE
);

-- One provider proposes alt text for a link in a locale at most once at a time
CREATE UNIQUE INDEX ai_alt_proposal_open
  ON ai_alt_proposal (workspace_id, link_id, locale, provider)
  WHERE status = 'proposed';
CREATE INDEX ai_alt_proposal_link ON ai_alt_proposal (workspace_id, link_id);
