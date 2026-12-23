-- Who follows a comment thread (#490), and how much of a record's comment activity each person hears
-- about. A follower row with following = false is an unfollow that a later comment does not undo.
CREATE TABLE comment_thread_follower (
  thread_id  TEXT NOT NULL REFERENCES comment_thread (id) ON DELETE CASCADE,
  user_id    TEXT NOT NULL REFERENCES app_user (id) ON DELETE CASCADE,
  following  BOOLEAN NOT NULL,
  created_at TIMESTAMPTZ NOT NULL,
  PRIMARY KEY (thread_id, user_id)
);

CREATE TABLE comment_notification_setting (
  workspace_id TEXT NOT NULL,
  entity_id    TEXT NOT NULL,
  user_id      TEXT NOT NULL REFERENCES app_user (id) ON DELETE CASCADE,
  -- all, mentions or nothing
  level        TEXT NOT NULL,
  PRIMARY KEY (workspace_id, entity_id, user_id),
  FOREIGN KEY (workspace_id, entity_id) REFERENCES entity (workspace_id, id) ON DELETE CASCADE
);

-- Those who started a thread, wrote in it or were mentioned in it follow it
INSERT INTO comment_thread_follower (thread_id, user_id, following, created_at)
SELECT t.id, t.created_by, true, t.created_at FROM comment_thread t
WHERE t.created_by IS NOT NULL
ON CONFLICT DO NOTHING;

INSERT INTO comment_thread_follower (thread_id, user_id, following, created_at)
SELECT c.thread_id, c.author, true, c.created_at FROM comment c WHERE c.author IS NOT NULL
ON CONFLICT DO NOTHING;

INSERT INTO comment_thread_follower (thread_id, user_id, following, created_at)
SELECT c.thread_id, m.value, true, c.created_at
FROM comment c, json_array_elements_text(c.mentions::json) AS m(value)
WHERE m.value IN (SELECT id FROM app_user)
ON CONFLICT DO NOTHING;
