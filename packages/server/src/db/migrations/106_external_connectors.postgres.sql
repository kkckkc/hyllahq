-- Pull connectors supplied by a workspace as JavaScript bundles, run in a sandbox. A bundle is
-- immutable and pinned by the hash of its source, so a retry runs the code it started with. An
-- installation says which bundle a workspace uses, which hosts it may request, its settings and
-- its credential, which is encrypted and never returned.
CREATE TABLE external_connector_bundle (
  id           TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspace (id) ON DELETE CASCADE,
  code         TEXT NOT NULL,
  version      TEXT NOT NULL,
  content_hash TEXT NOT NULL,
  manifest     JSONB NOT NULL,
  source       TEXT NOT NULL,
  created_at   TIMESTAMPTZ NOT NULL,
  UNIQUE (workspace_id, code, content_hash),
  -- Lets an installation point at a bundle of its own workspace only
  UNIQUE (workspace_id, id)
);

CREATE TABLE external_connector_installation (
  id                   TEXT PRIMARY KEY,
  workspace_id         TEXT NOT NULL REFERENCES workspace (id) ON DELETE CASCADE,
  code                 TEXT NOT NULL,
  bundle_id            TEXT NOT NULL,
  enabled              BOOLEAN NOT NULL,
  approved_hosts       JSONB NOT NULL,
  config               JSONB NOT NULL,
  credential_encrypted TEXT,
  created_at           TIMESTAMPTZ NOT NULL,
  updated_at           TIMESTAMPTZ NOT NULL,
  UNIQUE (workspace_id, code),
  FOREIGN KEY (workspace_id, bundle_id) REFERENCES external_connector_bundle (workspace_id, id)
);
