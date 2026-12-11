-- Channel delivery of assets (#167). A link can be limited to some channels; without rows it goes
-- to every channel.
CREATE TABLE asset_link_channel (
  workspace_id TEXT NOT NULL,
  link_id      TEXT NOT NULL,
  channel_code TEXT NOT NULL,
  PRIMARY KEY (workspace_id, link_id, channel_code),
  FOREIGN KEY (workspace_id, link_id) REFERENCES asset_link (workspace_id, id) ON DELETE CASCADE,
  FOREIGN KEY (workspace_id, channel_code) REFERENCES channel (workspace_id, code) ON DELETE CASCADE
);

CREATE INDEX asset_link_channel_channel ON asset_link_channel (workspace_id, channel_code);

-- How a channel takes videos and documents; a channel without a row takes them as files
CREATE TABLE channel_asset_delivery (
  workspace_id TEXT NOT NULL,
  channel_code TEXT NOT NULL,
  video        TEXT NOT NULL DEFAULT 'file' CHECK (video IN ('file', 'link')),
  document     TEXT NOT NULL DEFAULT 'file' CHECK (document IN ('file', 'link')),
  PRIMARY KEY (workspace_id, channel_code),
  FOREIGN KEY (workspace_id, channel_code) REFERENCES channel (workspace_id, code) ON DELETE CASCADE
);

-- The renditions a channel takes of every image
CREATE TABLE channel_rendition (
  workspace_id TEXT NOT NULL,
  channel_code TEXT NOT NULL,
  code         TEXT NOT NULL,
  format       TEXT NOT NULL CHECK (format IN ('webp', 'jpg', 'png')),
  max_width    INTEGER NOT NULL CHECK (max_width > 0),
  max_height   INTEGER NOT NULL CHECK (max_height > 0),
  fit          TEXT NOT NULL CHECK (fit IN ('inside', 'cover')),
  quality      INTEGER NOT NULL CHECK (quality BETWEEN 1 AND 100),
  position     INTEGER NOT NULL,
  PRIMARY KEY (workspace_id, channel_code, code),
  FOREIGN KEY (workspace_id, channel_code) REFERENCES channel (workspace_id, code) ON DELETE CASCADE
);

-- Checks of the assets a record delivers to a channel
CREATE TABLE channel_asset_rule (
  workspace_id TEXT NOT NULL,
  channel_code TEXT NOT NULL,
  id           TEXT NOT NULL,
  type         TEXT NOT NULL CHECK (type IN ('no_images', 'min_count', 'max_count', 'white_background')),
  role_code    TEXT,
  count        INTEGER,
  position     INTEGER NOT NULL,
  PRIMARY KEY (workspace_id, channel_code, id),
  FOREIGN KEY (workspace_id, channel_code) REFERENCES channel (workspace_id, code) ON DELETE CASCADE
);

-- A generated rendition of an image. The bytes are in file storage under scope 'asset-renditions'
-- as file_key. source_sha256 is the hash of the file it was made from, so it is known to be stale
-- after a replacement. No reference to channel_rendition: the files must be removed with the row.
CREATE TABLE asset_rendition (
  workspace_id   TEXT NOT NULL,
  asset_id       TEXT NOT NULL REFERENCES asset (id) ON DELETE CASCADE,
  channel_code   TEXT NOT NULL,
  rendition_code TEXT NOT NULL,
  file_key       TEXT NOT NULL,
  content_type   TEXT NOT NULL,
  width          INTEGER NOT NULL,
  height         INTEGER NOT NULL,
  size           INTEGER NOT NULL,
  source_sha256  TEXT NOT NULL,
  spec           TEXT NOT NULL,
  created_at     TEXT NOT NULL,
  PRIMARY KEY (asset_id, channel_code, rendition_code)
);

CREATE INDEX asset_rendition_channel ON asset_rendition (workspace_id, channel_code);

-- Whether the corners and edges of an image are white, found when renditions are generated;
-- null until then and for other kinds
ALTER TABLE asset ADD COLUMN white_background INTEGER CHECK (white_background IN (0, 1));
