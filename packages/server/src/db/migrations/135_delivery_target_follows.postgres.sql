-- What decides the content of a delivery target: live data or releases (#694). Null is a target from
-- before this was chosen that takes both, until an administrator chooses.
ALTER TABLE delivery_target ADD COLUMN follows TEXT CHECK (follows IN ('live', 'releases'));

-- These formats cannot be sent releases
UPDATE delivery_target SET follows = 'live'
WHERE format IN ('gdsn_xml', 'amazon_listings', 'google_merchant');

-- The others follow the only one they have had. Targets that have had both, or neither, stay as they
-- are. Runs are deleted after a while, so what a target holds and what is planned for it count too.
WITH evidence AS (
  SELECT target.id,
    (target.recurrence IS NOT NULL
      OR EXISTS (SELECT 1 FROM delivery_run run
        WHERE run.target_id = target.id AND run.release_id IS NULL
          AND NOT run.delist AND NOT run.fast_path)
      -- An update of the fast path clears the release of a listing, and leaves its position
      OR EXISTS (SELECT 1 FROM channel_listing listing
        WHERE listing.target_id = target.id AND listing.release_id IS NULL
          AND (listing.history_sequence IS NOT NULL OR target.fast_path IS NULL))) AS live,
    (EXISTS (SELECT 1 FROM delivery_run run
        WHERE run.target_id = target.id AND run.release_id IS NOT NULL)
      OR EXISTS (SELECT 1 FROM release_delivery_receipt receipt WHERE receipt.target_id = target.id)
      OR EXISTS (SELECT 1 FROM channel_listing listing
        WHERE listing.target_id = target.id AND listing.release_id IS NOT NULL)
      OR EXISTS (SELECT 1 FROM channel_release r CROSS JOIN jsonb_array_elements_text(r.publication::jsonb #> '{options,targets}') AS t(value)
        WHERE r.workspace_id = target.workspace_id AND r.channel_code = target.channel_code
          AND r.publication IS NOT NULL AND r.publication::jsonb ->> 'state' <> 'cancelled'
          AND t.value = target.id)
      OR EXISTS (SELECT 1 FROM recurring_definition d CROSS JOIN jsonb_array_elements_text(d.targets::jsonb) AS t(value)
        WHERE d.workspace_id = target.workspace_id AND d.channel_code = target.channel_code
          AND t.value = target.id)) AS released
  FROM delivery_target target
)
UPDATE delivery_target
SET follows = (SELECT CASE WHEN live THEN 'live' ELSE 'releases' END FROM evidence
  WHERE evidence.id = delivery_target.id)
WHERE follows IS NULL AND id IN (SELECT id FROM evidence WHERE live <> released);
