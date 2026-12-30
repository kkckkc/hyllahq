-- What fields of the channel were called before, by that name: what a target was sent and releases
-- that are captured keep the names of their time.
ALTER TABLE delivery_target ADD COLUMN renamed_fields JSONB;
