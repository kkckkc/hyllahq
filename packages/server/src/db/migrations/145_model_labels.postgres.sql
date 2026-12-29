-- Names of the data model by locale (#631). `label` is in the model language of the workspace, and
-- `labels` holds the other ones: a JSON object of locale code to text.
ALTER TABLE entity_type ADD COLUMN labels JSONB NOT NULL DEFAULT '{}';
ALTER TABLE family ADD COLUMN labels JSONB NOT NULL DEFAULT '{}';
ALTER TABLE attribute_group ADD COLUMN labels JSONB NOT NULL DEFAULT '{}';
ALTER TABLE attribute ADD COLUMN labels JSONB NOT NULL DEFAULT '{}';

ALTER TABLE locale ADD COLUMN is_model_language BOOLEAN NOT NULL DEFAULT FALSE;

-- What the names are written in is not known, so it is guessed; it can be changed afterwards.
UPDATE locale SET is_model_language = TRUE
WHERE code = (
  SELECT other.code FROM locale other WHERE other.workspace_id = locale.workspace_id
  ORDER BY (other.enabled AND other.code = 'en') DESC,
    (other.enabled AND other.fallback_code IS NULL) DESC, other.enabled DESC,
    other.created_at, other.code
  LIMIT 1
);

CREATE UNIQUE INDEX locale_model_language ON locale (workspace_id) WHERE is_model_language;
