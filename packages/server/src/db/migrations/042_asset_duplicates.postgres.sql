-- Duplicate detection of assets (#166): a perceptual hash of images (a 64 bit difference hash as
-- 16 hex digits), and the asset an upload most likely duplicates until someone merges it or says
-- that it is not a duplicate.
ALTER TABLE asset ADD COLUMN phash TEXT;
ALTER TABLE asset ADD COLUMN duplicate_of TEXT REFERENCES asset (id) ON DELETE SET NULL;
ALTER TABLE asset ADD COLUMN duplicate_kind TEXT CHECK (duplicate_kind IN ('exact', 'near'));
ALTER TABLE asset ADD COLUMN duplicate_dismissed BOOLEAN NOT NULL DEFAULT FALSE;

CREATE INDEX asset_workspace_sha256 ON asset (workspace_id, sha256);
CREATE INDEX asset_workspace_duplicate_of ON asset (workspace_id, duplicate_of);
