-- A grant can also be limited to attribute groups: the user then sees and edits only the values of
-- attributes in those groups (any one group is enough), plus attributes in no group for reading.
-- Without rows it covers all attributes. Dimensions combine with AND (see member_grant_catalog).
CREATE TABLE member_grant_attribute_group (
  grant_id     TEXT NOT NULL REFERENCES member_grant (id) ON DELETE CASCADE,
  workspace_id TEXT NOT NULL,
  group_id     TEXT NOT NULL,
  PRIMARY KEY (grant_id, group_id),
  FOREIGN KEY (workspace_id, group_id) REFERENCES attribute_group (workspace_id, id)
);

CREATE INDEX member_grant_attribute_group_group ON member_grant_attribute_group (workspace_id, group_id);

ALTER TABLE api_token ADD COLUMN attribute_groups TEXT NOT NULL DEFAULT '[]';
