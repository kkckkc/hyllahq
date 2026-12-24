-- Someone confirmed that a variant's own value over an inherited one is meant (#576): who, when, and
-- the value it replaced then, as JSON; null when nothing was inherited. The mark counts only while
-- what the value replaces is still the same.
ALTER TABLE value_candidate ADD COLUMN reviewed_by TEXT;
ALTER TABLE value_candidate ADD COLUMN reviewed_at TIMESTAMPTZ;
ALTER TABLE value_candidate ADD COLUMN reviewed_over JSONB;
