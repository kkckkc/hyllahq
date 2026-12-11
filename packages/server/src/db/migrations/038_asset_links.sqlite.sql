-- Assets linked to records in a role (#163). A role is configurable per workspace: kinds says
-- which kinds of asset may have it (JSON), single that a level has at most one link in it (the main
-- image), and demote_to the role a displaced link of a single role moves to.
CREATE TABLE asset_role (
  workspace_id TEXT NOT NULL REFERENCES workspace (id) ON DELETE CASCADE,
  code         TEXT NOT NULL CHECK (length(code) > 0),
  label        TEXT NOT NULL,
  kinds        TEXT NOT NULL DEFAULT '[]',
  single       INTEGER NOT NULL DEFAULT 0 CHECK (single IN (0, 1)),
  demote_to    TEXT,
  sort_order   INTEGER NOT NULL DEFAULT 0,
  created_at   TEXT NOT NULL,
  PRIMARY KEY (workspace_id, code)
);

-- A link says which asset a record has, in which role and in which place. The links of a record
-- are inherited by the records below it; nothing is copied. An asset that is linked cannot be
-- deleted: the reference has no ON DELETE action, so deleting it is refused.
CREATE TABLE asset_link (
  workspace_id TEXT NOT NULL,
  id           TEXT NOT NULL,
  entity_id    TEXT NOT NULL,
  asset_id     TEXT NOT NULL REFERENCES asset (id),
  role_code    TEXT NOT NULL,
  sort_order   INTEGER NOT NULL DEFAULT 0,
  created_by   TEXT REFERENCES app_user (id) ON DELETE SET NULL,
  created_at   TEXT NOT NULL,
  PRIMARY KEY (workspace_id, id),
  UNIQUE (workspace_id, entity_id, asset_id, role_code),
  FOREIGN KEY (workspace_id, entity_id) REFERENCES entity (workspace_id, id),
  FOREIGN KEY (workspace_id, role_code) REFERENCES asset_role (workspace_id, code)
);

CREATE INDEX asset_link_entity ON asset_link (workspace_id, entity_id);
CREATE INDEX asset_link_asset ON asset_link (asset_id);

-- A record hides an inherited link for itself and the records below it
CREATE TABLE asset_link_hidden (
  workspace_id TEXT NOT NULL,
  entity_id    TEXT NOT NULL,
  link_id      TEXT NOT NULL,
  created_at   TEXT NOT NULL,
  PRIMARY KEY (workspace_id, entity_id, link_id),
  FOREIGN KEY (workspace_id, entity_id) REFERENCES entity (workspace_id, id),
  FOREIGN KEY (workspace_id, link_id) REFERENCES asset_link (workspace_id, id) ON DELETE CASCADE
);

CREATE INDEX asset_link_hidden_link ON asset_link_hidden (workspace_id, link_id);

-- The roles every workspace starts with
INSERT INTO asset_role (workspace_id, code, label, kinds, single, demote_to, sort_order, created_at)
SELECT w.id, v.column1, v.column2, v.column3, v.column4, v.column5, v.column6, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
FROM workspace w CROSS JOIN (VALUES
  ('main', 'Main image', '["image"]', 1, 'gallery', 0),
  ('gallery', 'Gallery', '["image"]', 0, NULL, 1),
  ('detail', 'Detail', '["image"]', 0, NULL, 2),
  ('lifestyle', 'Lifestyle', '["image"]', 0, NULL, 3),
  ('swatch', 'Swatch', '["image"]', 0, NULL, 4),
  ('spin_360', '360° spin', '["video"]', 0, NULL, 5),
  ('product_video', 'Product video', '["video"]', 0, NULL, 6),
  ('size_chart', 'Size chart', '["document","image"]', 0, NULL, 7),
  ('care_instructions', 'Care instructions', '["document"]', 0, NULL, 8),
  ('certificate', 'Certificate', '["document"]', 0, NULL, 9),
  ('test_report', 'Test report', '["document"]', 0, NULL, 10),
  ('safety_information', 'Safety information', '["document"]', 0, NULL, 11)
) v;
