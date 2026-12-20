-- Fast path for price and stock (#48): a delivery target can be sent what changed of a few fields
-- between its full deliveries.
ALTER TABLE delivery_target ADD COLUMN fast_path TEXT;
ALTER TABLE delivery_run ADD COLUMN fast_path INTEGER NOT NULL DEFAULT 0 CHECK (fast_path IN (0, 1));

-- What the fast path compares with: the rows of channel_listing, as they were sent in a layout.
CREATE TABLE delivery_baseline (
  target_id TEXT PRIMARY KEY REFERENCES delivery_target (id) ON DELETE CASCADE,
  -- A fingerprint of the destination and the form of what was sent
  layout    TEXT NOT NULL,
  -- The last change set compared; null when every record is to be compared
  position  INTEGER
);
