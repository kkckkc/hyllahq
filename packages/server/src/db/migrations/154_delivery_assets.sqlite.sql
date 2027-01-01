-- Whether the files of a JSON or CSV target list the assets of each record (#739).
ALTER TABLE delivery_target ADD COLUMN assets TEXT NOT NULL DEFAULT 'none';
