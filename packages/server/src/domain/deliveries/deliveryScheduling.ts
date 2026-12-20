import { DELIVERY_JOB_TYPE, GDSN_RESPONSE_JOB_TYPE } from '@hyllahq/api-types/deliveriesContract';
import { AMAZON_STATUS_JOB_TYPE } from '@hyllahq/api-types/amazon';
import type { DatabaseAdapter } from '../../db/database';
import { ensureSystemSchedules, setScheduleEnabled } from '../jobs/scheduling';
import type { DeliveryTargetDb } from './db/deliveriesDatabase';

const scheduleName = (targetId: string) => `delivery:${targetId}`;

/**
 * Makes the job schedule of a target match it: one while the target has a recurrence, enabled as
 * the target is, and none otherwise. Returns the id of the schedule, or null. Call it outside a
 * transaction, once the target is saved.
 */
export const syncDeliverySchedule = async (
  db: DatabaseAdapter,
  target: Pick<DeliveryTargetDb, 'id' | 'recurrence' | 'enabled'>
): Promise<string | null> => {
  const name = scheduleName(target.id);
  if (target.recurrence === null) {
    const existing = await db.jobs.getScheduleByName(name);
    if (existing !== null) await db.jobs.deleteSchedule(existing.id);
    return null;
  }
  await ensureSystemSchedules(db, [
    {
      name,
      jobType: DELIVERY_JOB_TYPE,
      recurrence: target.recurrence,
      payload: { target_id: target.id }
    }
  ]);
  const schedule = await setScheduleEnabled(
    db,
    (await db.jobs.getScheduleByName(name))!.id,
    target.enabled
  );
  return schedule?.id ?? null;
};

/** How often the responses of a data pool are fetched. */
const RESPONSE_MINUTES = 15;

export const gdsnResponseScheduleName = (targetId: string) => `gdsn-responses:${targetId}`;

/**
 * Makes the schedule that fetches responses match the target: one while it is a GDSN target with a
 * response directory, and none otherwise. Disabling a target stops what it sends, not what is
 * answered about it. Call it outside a transaction.
 */
export const syncGdsnResponseSchedule = async (
  db: DatabaseAdapter,
  target: Pick<DeliveryTargetDb, 'id' | 'format' | 'gdsn'>
) => {
  const name = gdsnResponseScheduleName(target.id);
  if (target.format !== 'gdsn_xml' || !target.gdsn?.response_path) {
    const existing = await db.jobs.getScheduleByName(name);
    if (existing !== null) await db.jobs.deleteSchedule(existing.id);
    return;
  }
  await ensureSystemSchedules(db, [
    {
      name,
      jobType: GDSN_RESPONSE_JOB_TYPE,
      recurrence: { type: 'interval', minutes: RESPONSE_MINUTES },
      payload: { target_id: target.id }
    }
  ]);
};

/** How often Amazon is asked how the listings stand. */
const AMAZON_STATUS_MINUTES = 15;

export const amazonStatusScheduleName = (targetId: string) => `amazon-status:${targetId}`;

/**
 * Makes the schedule that asks Amazon about the listings of a target: one while it lists on
 * Amazon, and none otherwise. Call it outside a transaction.
 */
export const syncAmazonStatusSchedule = async (
  db: DatabaseAdapter,
  target: Pick<DeliveryTargetDb, 'id' | 'format'>
) => {
  const name = amazonStatusScheduleName(target.id);
  if (target.format !== 'amazon_listings') {
    const existing = await db.jobs.getScheduleByName(name);
    if (existing !== null) await db.jobs.deleteSchedule(existing.id);
    return;
  }
  await ensureSystemSchedules(db, [
    {
      name,
      jobType: AMAZON_STATUS_JOB_TYPE,
      recurrence: { type: 'interval', minutes: AMAZON_STATUS_MINUTES },
      payload: { target_id: target.id }
    }
  ]);
};
