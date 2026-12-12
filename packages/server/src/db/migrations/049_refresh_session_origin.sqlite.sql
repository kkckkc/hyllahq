ALTER TABLE auth_refresh_session
  ADD COLUMN origin TEXT NOT NULL DEFAULT 'login' CHECK (origin IN ('login', 'dev-switcher'));

CREATE INDEX auth_refresh_session_active_dev_switcher ON auth_refresh_session (id)
  WHERE origin = 'dev-switcher' AND revoked_at IS NULL;
