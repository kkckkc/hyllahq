-- Default alt text AI providers propose for an image in a locale (#622). Accepting one sets the
-- default alt text of the image; the proposal goes with the asset when it is deleted.
CREATE TABLE ai_default_alt_proposal (
  id           TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspace (id) ON DELETE CASCADE,
  asset_id     TEXT NOT NULL REFERENCES asset (id) ON DELETE CASCADE,
  locale       TEXT NOT NULL,
  text         TEXT NOT NULL,
  provider     TEXT NOT NULL,
  model        TEXT NOT NULL,
  input        JSONB NOT NULL,
  status       TEXT NOT NULL CHECK (status IN ('proposed', 'accepted', 'rejected', 'replaced')),
  requested_by TEXT REFERENCES app_user (id) ON DELETE SET NULL,
  created_at   TIMESTAMPTZ NOT NULL,
  decided_by   TEXT REFERENCES app_user (id) ON DELETE SET NULL,
  decided_at   TIMESTAMPTZ
);

-- One provider proposes default alt text for an image in a locale at most once at a time
CREATE UNIQUE INDEX ai_default_alt_proposal_open
  ON ai_default_alt_proposal (workspace_id, asset_id, locale, provider)
  WHERE status = 'proposed';
CREATE INDEX ai_default_alt_proposal_asset ON ai_default_alt_proposal (asset_id);
