-- A translation records the locale it was translated from, and the change sequence of that source
-- at the time. It is outdated once the source has changed after that sequence.
ALTER TABLE value_candidate ADD COLUMN source_locale TEXT;
ALTER TABLE value_candidate ADD COLUMN source_sequence INTEGER;
