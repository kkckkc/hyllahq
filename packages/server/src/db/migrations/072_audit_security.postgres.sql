-- Security events shown in a workspace's audit log (#196). They stay out of audit_event, so that
-- they never reach the change feed.
CREATE TABLE security_event_workspace (
  event_id     TEXT NOT NULL REFERENCES auth_security_event (id) ON DELETE CASCADE,
  workspace_id TEXT NOT NULL REFERENCES workspace (id) ON DELETE CASCADE,
  PRIMARY KEY (workspace_id, event_id)
);

CREATE INDEX security_event_workspace_event ON security_event_workspace (event_id);

-- The addresses each API token has been used from, to tell when one is new
CREATE TABLE api_token_ip (
  token_id      TEXT NOT NULL REFERENCES api_token (id) ON DELETE CASCADE,
  ip            TEXT NOT NULL,
  first_seen_at TIMESTAMPTZ NOT NULL,
  PRIMARY KEY (token_id, ip)
);

INSERT INTO api_token_ip (token_id, ip, first_seen_at)
SELECT id, last_used_ip, COALESCE(last_used_at, created_at) FROM api_token
WHERE last_used_ip IS NOT NULL;
