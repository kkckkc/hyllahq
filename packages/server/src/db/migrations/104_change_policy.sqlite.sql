-- Require proposals (#386): who may not save directly in a workspace and must propose changes.
-- A user is bound when they are named, hold a named role, or write a value of a named attribute
-- group. Without rows nobody is bound.
CREATE TABLE change_policy_role (
  workspace_id TEXT NOT NULL REFERENCES workspace (id) ON DELETE CASCADE,
  role_id      TEXT NOT NULL REFERENCES role (id) ON DELETE CASCADE,
  PRIMARY KEY (workspace_id, role_id)
);

CREATE TABLE change_policy_user (
  workspace_id TEXT NOT NULL REFERENCES workspace (id) ON DELETE CASCADE,
  user_id      TEXT NOT NULL REFERENCES app_user (id) ON DELETE CASCADE,
  PRIMARY KEY (workspace_id, user_id)
);

CREATE TABLE change_policy_attribute_group (
  workspace_id TEXT NOT NULL,
  group_id     TEXT NOT NULL,
  PRIMARY KEY (workspace_id, group_id),
  FOREIGN KEY (workspace_id, group_id) REFERENCES attribute_group (workspace_id, id) ON DELETE CASCADE
);
