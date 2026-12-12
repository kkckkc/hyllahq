ALTER TABLE change_request ADD COLUMN decision_token TEXT;

ALTER TABLE auth_security_event ADD COLUMN actor_user_id TEXT;
ALTER TABLE auth_security_event ADD COLUMN target_token_id TEXT;
