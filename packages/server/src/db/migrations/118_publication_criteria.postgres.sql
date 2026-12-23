-- Publishing what matches search criteria to another workspace (#538).

-- Whether records that stop matching are withdrawn. Publications from before this did so.
ALTER TABLE workspace_publication ADD COLUMN withdraw_unmatched BOOLEAN NOT NULL DEFAULT FALSE;
UPDATE workspace_publication SET withdraw_unmatched = TRUE;

-- The records that stopped matching and stay as they were last received, as JSON.
ALTER TABLE workspace_publication_version ADD COLUMN kept_ids TEXT NOT NULL DEFAULT '[]';
