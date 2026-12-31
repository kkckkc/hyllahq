-- JSON and CSV files hold names and URLs for links to records and assets, and no longer only their
-- ids. Targets that were sent such ids are to be sent those records again. Others hold the same.
UPDATE channel_listing SET layout = NULL
WHERE layout IS NOT NULL
  AND target_id IN (SELECT id FROM delivery_target WHERE format IN ('json', 'csv'))
  AND EXISTS (
    SELECT 1 FROM delivery_target t
    JOIN attribute a ON a.workspace_id = t.workspace_id
      AND a.type IN ('entity_reference', 'asset_reference')
    LEFT JOIN channel_attribute_mapping m ON m.workspace_id = t.workspace_id
      AND m.channel_code = t.channel_code AND m.attribute_id = a.id
    WHERE t.id = channel_listing.target_id
      AND (
        jsonb_exists(channel_listing.sent_row::jsonb -> 'values', a.id)
        OR jsonb_exists(channel_listing.sent_row::jsonb -> 'values', m.target_field)
      )
  );

-- Those that are sent only changes, or links in their price and stock updates, start over
DELETE FROM delivery_baseline WHERE target_id IN (
  SELECT t.id FROM delivery_target t
  WHERE t.format IN ('json', 'csv')
    AND (
      (t.send = 'changes' AND EXISTS (
        SELECT 1 FROM channel_listing l
        WHERE l.target_id = t.id AND l.delisted_at IS NULL AND l.layout IS NULL
      ))
      OR EXISTS (
        SELECT 1 FROM attribute a
        LEFT JOIN channel_attribute_mapping m ON m.workspace_id = t.workspace_id
          AND m.channel_code = t.channel_code AND m.attribute_id = a.id
        WHERE a.workspace_id = t.workspace_id
          AND a.type IN ('entity_reference', 'asset_reference')
          AND t.fast_path IS NOT NULL
          AND (
            jsonb_exists(t.fast_path -> 'fields', a.id)
            OR jsonb_exists(t.fast_path -> 'key_fields', a.id)
            OR jsonb_exists(t.fast_path -> 'fields', m.target_field)
            OR jsonb_exists(t.fast_path -> 'key_fields', m.target_field)
          )
      )
    )
);
