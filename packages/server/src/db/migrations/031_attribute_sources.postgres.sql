-- The sources that may write an attribute, highest precedence first; the first owns it (#10).
-- The default lets everyone write with hand edits first, as values resolved before.
ALTER TABLE attribute ADD COLUMN sources JSONB NOT NULL DEFAULT '["ui","rule:*","*"]';
