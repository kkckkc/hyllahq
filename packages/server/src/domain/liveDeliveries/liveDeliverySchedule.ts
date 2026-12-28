import { LIVE_DELIVERY_JOB_TYPE } from '@hyllahq/api-types/liveDeliveriesContract';
import type { RecurringRecurrence } from '@hyllahq/api-types/recurringContract';
import type { DatabaseAdapter } from '../../db/database';
import { found } from '../../utils/orpcHelpers';
import { ensureSystemSchedules } from '../jobs/scheduling';

export const liveScheduleName = (id: string) => `live-delivery:${id}`;

/** Creates the job schedule of a live delivery, or changes when it runs. */
export const saveLiveSchedule = (
  tx: DatabaseAdapter,
  id: string,
  recurrence: RecurringRecurrence
) =>
  ensureSystemSchedules(tx, [
    {
      name: liveScheduleName(id),
      jobType: LIVE_DELIVERY_JOB_TYPE,
      recurrence,
      payload: { live_delivery_id: id }
    }
  ]);

export const liveSchedule = async (db: DatabaseAdapter, id: string) =>
  found(await db.jobs.getScheduleByName(liveScheduleName(id)), 'Schedule not found');

/** The database does not tie the job schedule to the live delivery. */
export const deleteLiveSchedule = async (tx: DatabaseAdapter, id: string) => {
  const schedule = await tx.jobs.getScheduleByName(liveScheduleName(id));
  if (schedule !== null) await tx.jobs.deleteSchedule(schedule.id);
};
