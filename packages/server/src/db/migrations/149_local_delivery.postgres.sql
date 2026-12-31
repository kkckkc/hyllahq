-- A development installation can have a target write to a folder of its own disk (#730).
ALTER TABLE delivery_target DROP CONSTRAINT delivery_target_method_check;
ALTER TABLE delivery_target
  ADD CONSTRAINT delivery_target_method_check
  CHECK (method IN ('file', 'http', 's3', 'sftp', 'local', 'amazon', 'google_merchant'));

-- Where the files of a delivery were written on the disk of the server
ALTER TABLE delivery_run ADD COLUMN written_path TEXT;
