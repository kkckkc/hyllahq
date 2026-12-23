-- The value a thread on a field was started about (#488), and the version of the workspace it was
-- read at, to tell whether the value changed since. JSON: the value, its source and the record
-- that holds it. Null for a thread on a record, on a field without a value, and from before this.
ALTER TABLE comment_thread ADD COLUMN value_snapshot TEXT;
ALTER TABLE comment_thread ADD COLUMN value_version INTEGER;
