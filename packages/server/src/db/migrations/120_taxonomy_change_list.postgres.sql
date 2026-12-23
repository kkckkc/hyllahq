-- The changes as told by an uploaded change list, with the rows of it that did not match (#561).
-- Null without a list; `changes` keeps what was inferred when the version was imported.
ALTER TABLE taxonomy_update ADD COLUMN change_list JSONB;
