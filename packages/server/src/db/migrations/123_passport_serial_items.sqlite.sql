-- Passports of individual items (#589): with serial_items on, every active serial item (lot) of a
-- record has a passport of its own, which adds its values to those of the record.
ALTER TABLE channel_passport ADD COLUMN serial_items INTEGER NOT NULL DEFAULT 0
  CHECK (serial_items IN (0, 1));

-- Paging through the serial items of one record in id order, however many there are
CREATE INDEX lot_entity_page_idx ON lot (workspace_id, entity_id, kind, status, id);
