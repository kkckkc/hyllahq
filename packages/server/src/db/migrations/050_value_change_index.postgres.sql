-- Finding when a value of a record last changed, as the outdated translation filter does for every
-- translation, otherwise reads all of the history
CREATE INDEX value_change_value ON value_change (entity_id, attribute_id, locale, channel);
