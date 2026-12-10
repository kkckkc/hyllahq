-- A grant can also be limited to locales: the user then sees and edits only values at those
-- locales, plus locale-independent values for reading. Without rows it covers all locales.
-- Dimensions combine with AND (see member_grant_catalog).
CREATE TABLE member_grant_locale (
  grant_id     TEXT NOT NULL REFERENCES member_grant (id) ON DELETE CASCADE,
  workspace_id TEXT NOT NULL,
  locale_code  TEXT NOT NULL,
  PRIMARY KEY (grant_id, locale_code),
  FOREIGN KEY (workspace_id, locale_code) REFERENCES locale (workspace_id, code)
);

CREATE INDEX member_grant_locale_locale ON member_grant_locale (workspace_id, locale_code);

ALTER TABLE api_token ADD COLUMN locales TEXT NOT NULL DEFAULT '[]';
