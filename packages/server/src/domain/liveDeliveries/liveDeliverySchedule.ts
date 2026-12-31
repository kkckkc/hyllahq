import { LIVE_DELIVERY_JOB_TYPE } from '@hyllahq/api-types/liveDelivery';
import type { RecurringRecurrence } from '@hyllahq/api-types/recurringContract';
import type { DatabaseAdapter } from '../../db/database';
import { found } from '../../utils/orpcHelpers';
import { ensureSystemSchedules, setScheduleEnabled } from '../jobs/scheduling';

export const liveScheduleName = (id: string) => `live-delivery:${id}`;

/** The schedule on which a target that is sent only changes is sent everything as well. */
export const fullScheduleName = (id: string) => `live-delivery-full:${id}`;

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

/** Null when it has no full deliveries of their own. */
export const fullSchedule = (db: DatabaseAdapter, id: string) =>
  db.jobs.getScheduleByName(fullScheduleName(id));

/** Pauses or resumes both schedules of a live delivery. */
export const setLiveEnabled = async (tx: DatabaseAdapter, id: string, enabled: boolean) => {
  for (const name of [liveScheduleName(id), fullScheduleName(id)]) {
    const schedule = await tx.jobs.getScheduleByName(name);
    if (schedule !== null) await setScheduleEnabled(tx, schedule.id, enabled);
  }
};

const deleteSchedule = async (tx: DatabaseAdapter, name: string) => {
  const schedule = await tx.jobs.getScheduleByName(name);
  if (schedule !== null) await tx.jobs.deleteSchedule(schedule.id);
};

/** Saves when everything is sent as well, or that it never is. It is paused along with the other. */
export const saveFullSchedule = async (
  tx: DatabaseAdapter,
  id: string,
  recurrence: RecurringRecurrence | null
) => {
  const name = fullScheduleName(id);
  if (recurrence === null) return deleteSchedule(tx, name);
  await ensureSystemSchedules(tx, [
    {
      name,
      jobType: LIVE_DELIVERY_JOB_TYPE,
      recurrence,
      payload: { live_delivery_id: id, full: true }
    }
  ]);
  await setLiveEnabled(tx, id, (await liveSchedule(tx, id)).enabled);
};

/** The database does not tie the job schedules to the live delivery. */
export const deleteLiveSchedule = async (tx: DatabaseAdapter, id: string) => {
  await deleteSchedule(tx, liveScheduleName(id));
  await deleteSchedule(tx, fullScheduleName(id));
};
