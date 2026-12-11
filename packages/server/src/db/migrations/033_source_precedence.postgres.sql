-- Source precedence per attribute group (#12). A group may give the attributes in it a policy:
-- the sources that may write them, highest precedence first. NULL when it gives none.
ALTER TABLE attribute_group ADD COLUMN sources JSONB;

-- An attribute whose policy is the JSON literal null inherits its group's policy, or the default.
-- Until now every attribute held a policy, and the default one meant that none was chosen, so
-- those attributes inherit from now on. Nothing resolves differently until a group sets a policy.
UPDATE attribute SET sources = 'null'::jsonb WHERE sources = '["ui","rule:*","*"]'::jsonb;
