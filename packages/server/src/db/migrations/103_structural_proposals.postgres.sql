CREATE TABLE change_request_structure (
  request_id TEXT PRIMARY KEY REFERENCES change_request (id) ON DELETE CASCADE,
  payload JSONB NOT NULL
);
