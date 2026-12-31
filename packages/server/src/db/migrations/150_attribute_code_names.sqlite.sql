-- JSON and CSV files without a layout of their own name attributes by their code, and no longer by
-- their id. Targets that were sent ids are to be sent those records again. Others hold the same.
UPDATE channel_listing SET layout = NULL
WHERE layout IS NOT NULL
  AND target_id IN (
    SELECT id FROM delivery_target
    WHERE format IN ('json', 'csv') AND COALESCE(output_template, 'null') = 'null'
  )
  AND EXISTS (
    SELECT 1 FROM json_each(channel_listing.sent_row, '$.values') field
    JOIN attribute a ON a.id = field.key AND a.workspace_id = channel_listing.workspace_id
  );

-- Their price and stock updates wait for a full delivery, when these have fields under an id
DELETE FROM delivery_baseline WHERE target_id IN (
  SELECT t.id FROM delivery_target t
  WHERE t.format IN ('json', 'csv') AND COALESCE(t.output_template, 'null') = 'null'
    AND t.fast_path IS NOT NULL
    AND EXISTS (
      SELECT 1 FROM attribute a
      WHERE a.workspace_id = t.workspace_id
        AND (
          a.id IN (SELECT value FROM json_each(t.fast_path, '$.fields'))
          OR a.id IN (SELECT value FROM json_each(t.fast_path, '$.key_fields'))
        )
    )
);
