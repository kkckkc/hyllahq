-- What each user wants to hear about, and where (#182). Only choices they made are stored.
CREATE TABLE notification_preference (
  workspace_id TEXT NOT NULL REFERENCES workspace (id) ON DELETE CASCADE,
  user_id      TEXT NOT NULL REFERENCES app_user (id) ON DELETE CASCADE,
  event        TEXT NOT NULL,
  channel      TEXT NOT NULL,
  enabled      BOOLEAN NOT NULL,
  PRIMARY KEY (workspace_id, user_id, event, channel)
);

-- False for one that is only delivered elsewhere; it is still kept, so that it is made once.
ALTER TABLE notification ADD COLUMN in_app BOOLEAN NOT NULL DEFAULT TRUE;
