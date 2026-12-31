-- A delivery target can be sent only what changed since it was last sent something (#724).
ALTER TABLE delivery_target ADD COLUMN send TEXT NOT NULL DEFAULT 'everything'
  CHECK (send IN ('everything', 'changes'));

-- Whether a delivery to such a target was full or held changes; null for other deliveries
ALTER TABLE delivery_run ADD COLUMN content TEXT CHECK (content IN ('full', 'changes'));
ALTER TABLE delivery_run ADD COLUMN removed_records INTEGER NOT NULL DEFAULT 0;

-- The products that matched the criteria when the target was last compared, as JSON; null for all
ALTER TABLE delivery_baseline ADD COLUMN matched JSONB;
-- The records of files that may or may not have arrived, as JSON
ALTER TABLE delivery_baseline ADD COLUMN unconfirmed JSONB NOT NULL DEFAULT '[]';
-- A fingerprint of what the owner of the target could see
ALTER TABLE delivery_baseline ADD COLUMN access TEXT;
