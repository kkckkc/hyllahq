import {
  DELIVERY_JOB_TYPE,
  FAST_PATH_JOB_TYPE,
  FAST_PATH_MINUTES,
  GDSN_RESPONSE_JOB_TYPE
} from '@hyllahq/api-types/deliveriesContract';
import { AMAZON_STATUS_JOB_TYPE } from '@hyllahq/api-types/amazon';
import { MERCHANT_STATUS_JOB_TYPE } from '@hyllahq/api-types/googleMerchant';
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

export const fastPathScheduleName = (targetId: string) => `delivery-fast:${targetId}`;

/** Before imports and other work, which can take long. */
const FAST_PATH_PRIORITY = 3;

/**
 * Makes the schedule of the fast path match the target: one while it has a fast path, enabled as
 * the target is, and none otherwise. Call it outside a transaction.
 */
export const syncFastPathSchedule = async (
  db: DatabaseAdapter,
  target: Pick<DeliveryTargetDb, 'id' | 'fast_path' | 'enabled'>
) => {
  const name = fastPathScheduleName(target.id);
  if (target.fast_path === null) {
    const existing = await db.jobs.getScheduleByName(name);
    if (existing !== null) await db.jobs.deleteSchedule(existing.id);
    return;
  }
  await ensureSystemSchedules(db, [
    {
      name,
      jobType: FAST_PATH_JOB_TYPE,
      recurrence: { type: 'interval', minutes: FAST_PATH_MINUTES },
      payload: { target_id: target.id },
      priority: FAST_PATH_PRIORITY,
      // What fails is found again by the next run; waiting to retry would hold up full deliveries
      maxAttempts: 1
    }
  ]);
  await setScheduleEnabled(db, (await db.jobs.getScheduleByName(name))!.id, target.enabled);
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

/** How often Google is asked how the products stand. */
const MERCHANT_STATUS_MINUTES = 15;

export const merchantStatusScheduleName = (targetId: string) => `merchant-status:${targetId}`;

/**
 * Makes the schedule that asks Google about the products of a target: one while it puts them in
 * Merchant Center, and none otherwise. Call it outside a transaction.
 */
export const syncMerchantStatusSchedule = async (
  db: DatabaseAdapter,
  target: Pick<DeliveryTargetDb, 'id' | 'format'>
) => {
  const name = merchantStatusScheduleName(target.id);
  if (target.format !== 'google_merchant') {
    const existing = await db.jobs.getScheduleByName(name);
    if (existing !== null) await db.jobs.deleteSchedule(existing.id);
    return;
  }
  await ensureSystemSchedules(db, [
    {
      name,
      jobType: MERCHANT_STATUS_JOB_TYPE,
      recurrence: { type: 'interval', minutes: MERCHANT_STATUS_MINUTES },
      payload: { target_id: target.id }
    }
  ]);
};
