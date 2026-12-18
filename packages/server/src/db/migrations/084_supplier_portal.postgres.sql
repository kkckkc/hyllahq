-- Supplier portal (#194). A supplier is an outside party whose people sign in to a limited view of
-- their own products. The team asks for data in a data request; what the supplier sends goes in as
-- change requests, so nothing is applied before someone has reviewed it.
CREATE TABLE supplier (
  id           TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspace (id) ON DELETE CASCADE,
  -- The source of what the supplier sends is `supplier:<code>`
  code         TEXT NOT NULL,
  name         TEXT NOT NULL,
  created_at   TIMESTAMPTZ NOT NULL,
  updated_at   TIMESTAMPTZ NOT NULL,
  UNIQUE (workspace_id, code)
);

CREATE TABLE supplier_user (
  supplier_id TEXT NOT NULL REFERENCES supplier (id) ON DELETE CASCADE,
  user_id     TEXT NOT NULL REFERENCES app_user (id) ON DELETE CASCADE,
  created_at  TIMESTAMPTZ NOT NULL,
  PRIMARY KEY (supplier_id, user_id)
);

CREATE INDEX supplier_user_user ON supplier_user (user_id);

-- The records a supplier is responsible for
CREATE TABLE supplier_product (
  supplier_id TEXT NOT NULL REFERENCES supplier (id) ON DELETE CASCADE,
  entity_id   TEXT NOT NULL REFERENCES entity (id) ON DELETE CASCADE,
  PRIMARY KEY (supplier_id, entity_id)
);

CREATE INDEX supplier_product_entity ON supplier_product (entity_id);

CREATE TABLE data_request (
  id            TEXT PRIMARY KEY,
  workspace_id  TEXT NOT NULL REFERENCES workspace (id) ON DELETE CASCADE,
  supplier_id   TEXT NOT NULL REFERENCES supplier (id) ON DELETE CASCADE,
  name          TEXT NOT NULL,
  instructions  TEXT NOT NULL,
  -- YYYY-MM-DD; NULL when there is no due date
  due_date      TEXT,
  -- JSON: the ids of the attributes asked for, and the locales of those that have one
  attribute_ids TEXT NOT NULL,
  locales       TEXT NOT NULL,
  status        TEXT NOT NULL CHECK (status IN ('open', 'closed')),
  created_by    TEXT REFERENCES app_user (id) ON DELETE SET NULL,
  created_at    TIMESTAMPTZ NOT NULL,
  updated_at    TIMESTAMPTZ NOT NULL
);

CREATE INDEX data_request_supplier ON data_request (supplier_id);

-- A record asked for, and the change request holding what the supplier sent for it
CREATE TABLE data_request_entity (
  request_id        TEXT NOT NULL REFERENCES data_request (id) ON DELETE CASCADE,
  entity_id         TEXT NOT NULL REFERENCES entity (id) ON DELETE CASCADE,
  change_request_id TEXT REFERENCES change_request (id) ON DELETE SET NULL,
  PRIMARY KEY (request_id, entity_id)
);

-- An invite to a supplier gives no role in the workspace; accepting makes the user one of its people
ALTER TABLE auth_invite ADD COLUMN supplier_id TEXT REFERENCES supplier (id) ON DELETE CASCADE;
