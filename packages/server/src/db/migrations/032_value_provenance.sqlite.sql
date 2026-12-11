-- Where a value came from (#11). The API token that wrote a value candidate, and the job and token of
-- each change set, so history and the audit log show them too. Actor, job and raw reference already exist.
ALTER TABLE value_candidate ADD COLUMN token TEXT;
ALTER TABLE change_set ADD COLUMN job TEXT;
ALTER TABLE change_set ADD COLUMN token TEXT;
