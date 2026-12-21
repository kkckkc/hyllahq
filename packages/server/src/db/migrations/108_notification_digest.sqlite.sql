-- True for a notification that waits to be emailed in the daily digest of its user (#356).
ALTER TABLE notification ADD COLUMN digest_pending INTEGER NOT NULL DEFAULT 0;
CREATE INDEX notification_digest_pending ON notification (workspace_id, user_id)
  WHERE digest_pending = 1;
