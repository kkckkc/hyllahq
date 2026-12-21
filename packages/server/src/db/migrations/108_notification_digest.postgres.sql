-- True for a notification that waits to be emailed in the daily digest of its user (#356).
ALTER TABLE notification ADD COLUMN digest_pending BOOLEAN NOT NULL DEFAULT FALSE;
CREATE INDEX notification_digest_pending ON notification (workspace_id, user_id)
  WHERE digest_pending;
