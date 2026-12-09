-- Roles become data. The standard roles are global and fixed; a workspace can add its own.
-- A role is a set of capabilities (the capability names live in code).
CREATE TABLE role (
  id           TEXT PRIMARY KEY,
  workspace_id TEXT REFERENCES workspace (id) ON DELETE CASCADE,
  label        TEXT NOT NULL CHECK (length(label) > 0),
  description  TEXT NOT NULL DEFAULT '',
  is_system    INTEGER NOT NULL CHECK (is_system IN (0, 1)),
  created_at   TEXT NOT NULL,
  -- Standard roles belong to no workspace, custom roles to exactly one
  CHECK ((is_system = 1 AND workspace_id IS NULL) OR (is_system = 0 AND workspace_id IS NOT NULL))
);

CREATE UNIQUE INDEX role_label ON role (workspace_id, lower(label)) WHERE workspace_id IS NOT NULL;

CREATE TABLE role_capability (
  role_id    TEXT NOT NULL REFERENCES role (id) ON DELETE CASCADE,
  capability TEXT NOT NULL,
  PRIMARY KEY (role_id, capability)
);

-- A grant gives a user a role in a workspace. Without rows in the scope tables it covers the whole
-- workspace; with rows it is limited to them (dimensions combine with AND).
CREATE TABLE member_grant (
  id           TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspace (id) ON DELETE CASCADE,
  user_id      TEXT NOT NULL REFERENCES app_user (id) ON DELETE CASCADE,
  role_id      TEXT NOT NULL REFERENCES role (id),
  created_at   TEXT NOT NULL,
  UNIQUE (workspace_id, user_id, role_id)
);

CREATE INDEX member_grant_user ON member_grant (user_id);
CREATE INDEX member_grant_role ON member_grant (role_id);

CREATE TABLE member_grant_catalog (
  grant_id     TEXT NOT NULL REFERENCES member_grant (id) ON DELETE CASCADE,
  workspace_id TEXT NOT NULL,
  catalog_code TEXT NOT NULL,
  PRIMARY KEY (grant_id, catalog_code),
  FOREIGN KEY (workspace_id, catalog_code) REFERENCES catalog (workspace_id, code)
);

CREATE INDEX member_grant_catalog_catalog ON member_grant_catalog (workspace_id, catalog_code);

INSERT INTO role (id, workspace_id, label, description, is_system, created_at) VALUES
  ('workspace_admin', NULL, 'Workspace admin',
   'Manages the schema, the data and who has access to the workspace.', 1,
   strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('editor', NULL, 'Editor',
   'Creates and edits entities, values, relations and classification.', 1,
   strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('viewer', NULL, 'Viewer', 'Reads everything in the workspace.', 1,
   strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));

INSERT INTO role_capability (role_id, capability) VALUES
  ('workspace_admin', 'workspace.view'), ('workspace_admin', 'data.view'),
  ('workspace_admin', 'data.edit'), ('workspace_admin', 'schema.edit'),
  ('workspace_admin', 'members.manage'), ('workspace_admin', 'audit.view'),
  ('editor', 'workspace.view'), ('editor', 'data.view'), ('editor', 'data.edit'),
  ('viewer', 'workspace.view'), ('viewer', 'data.view');

-- Existing members keep exactly what they had. Unknown role names granted nothing before.
INSERT INTO member_grant (id, workspace_id, user_id, role_id, created_at)
SELECT lower(hex(randomblob(16))), workspace_id, user_id, role, created_at
FROM workspace_member_role
WHERE role IN ('workspace_admin', 'editor', 'viewer');

DROP TABLE workspace_member_role;
