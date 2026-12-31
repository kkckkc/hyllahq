-- A live delivery is how one target is kept up to date, no longer something of its own that several
-- targets belong to. Each target of one with several gets a copy, with the same schedule and criteria.
-- The first target keeps the original and its runs. A copy has the id of its target.
INSERT INTO live_delivery (id, workspace_id, name, selection, when_unmatched, run_unchanged, owner_id,
  pause_reason, created_at, updated_at)
SELECT m.target_id, d.workspace_id, d.name, d.selection, d.when_unmatched, d.run_unchanged, d.owner_id,
  d.pause_reason, d.created_at, d.updated_at
FROM live_delivery_target m
JOIN live_delivery d ON d.id = m.live_delivery_id
WHERE m.target_id <> (
  SELECT MIN(o.target_id) FROM live_delivery_target o WHERE o.live_delivery_id = m.live_delivery_id);

INSERT INTO job_schedule (id, name, job_type, payload, priority, max_attempts, recurrence, enabled,
  next_occurrence_at, created_at, updated_at)
SELECT m.target_id, 'live-delivery:' || m.target_id, s.job_type, jsonb_build_object('live_delivery_id', m.target_id), s.priority, s.max_attempts,
  s.recurrence, s.enabled, s.next_occurrence_at, s.created_at, s.updated_at
FROM live_delivery_target m
JOIN live_delivery d ON d.id = m.target_id
JOIN job_schedule s ON s.name = 'live-delivery:' || m.live_delivery_id;

UPDATE live_delivery_target SET live_delivery_id = target_id
WHERE target_id IN (SELECT id FROM live_delivery);

-- Those without a target had nothing left to do
DELETE FROM job_schedule WHERE name IN (
  SELECT 'live-delivery:' || id FROM live_delivery
  WHERE id NOT IN (SELECT live_delivery_id FROM live_delivery_target));
DELETE FROM live_delivery WHERE id NOT IN (SELECT live_delivery_id FROM live_delivery_target);

UPDATE live_delivery SET name = (
  SELECT t.name FROM delivery_target t JOIN live_delivery_target m ON m.target_id = t.id
  WHERE m.live_delivery_id = live_delivery.id);

-- Turning a target off pauses its schedule too
UPDATE job_schedule SET enabled = FALSE WHERE name IN (
  SELECT 'live-delivery:' || m.live_delivery_id FROM live_delivery_target m
  JOIN delivery_target t ON t.id = m.target_id WHERE NOT t.enabled);

DROP INDEX live_delivery_target_delivery;
CREATE UNIQUE INDEX live_delivery_target_delivery ON live_delivery_target (live_delivery_id);
