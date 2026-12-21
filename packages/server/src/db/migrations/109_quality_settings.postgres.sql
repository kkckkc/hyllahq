-- The spell checker a workspace chose; null uses the one the server is set up with (#447).
CREATE TABLE quality_setting (
  workspace_id  TEXT PRIMARY KEY REFERENCES workspace (id) ON DELETE CASCADE,
  spell_checker TEXT
);
