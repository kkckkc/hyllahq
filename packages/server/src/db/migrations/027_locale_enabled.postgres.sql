-- A locale can be switched off without deleting it: editors and new channel links no longer offer
-- it, while its values, fallbacks and existing channel links stay as they are.
ALTER TABLE locale ADD COLUMN enabled BOOLEAN NOT NULL DEFAULT TRUE;
