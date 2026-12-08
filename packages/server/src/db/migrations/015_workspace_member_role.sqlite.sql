-- A user is a member of a workspace when they hold at least one role in it.
CREATE TABLE workspace_member_role (
  workspace_id TEXT NOT NULL REFERENCES workspace (id) ON DELETE CASCADE,
  user_id      TEXT NOT NULL REFERENCES app_user (id) ON DELETE CASCADE,
  role         TEXT NOT NULL,
  created_at   TEXT NOT NULL,
  PRIMARY KEY (workspace_id, user_id, role)
);

CREATE INDEX workspace_member_role_user ON workspace_member_role (user_id);

-- Until now every user could read every workspace
INSERT INTO workspace_member_role (workspace_id, user_id, role, created_at)
SELECT w.id, u.id, 'viewer', strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
FROM workspace w CROSS JOIN app_user u
WHERE u.is_admin = 0;
