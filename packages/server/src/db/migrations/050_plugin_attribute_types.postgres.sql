-- Plugins add attribute types as `<plugin>.<code>`, so the set of types is no longer closed. The
-- API accepts only installed types.
ALTER TABLE attribute DROP CONSTRAINT attribute_type_check;
