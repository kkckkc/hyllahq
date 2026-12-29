-- Rich text is found by what is read, not by its markup (#672). That is worked out in code: a row
-- without text is one that the server still has to index when it starts, see `backfillRichTextSearch`.
UPDATE search_value s SET text = NULL
FROM attribute a
WHERE a.workspace_id = s.workspace_id AND a.id = s.attribute_id
  AND a.type = 'rich_text' AND s.text IS NOT NULL;
