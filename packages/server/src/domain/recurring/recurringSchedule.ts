import { RECURRING_JOB_TYPE, type RecurringRecurrence } from '@hyllahq/api-types/recurringContract';
import type { DatabaseAdapter } from '../../db/database';
import { found } from '../../utils/orpcHelpers';
import { ensureSystemSchedules } from '../jobs/scheduling';

export const recurringScheduleName = (id: string) => `recurring:${id}`;

/** Creates the job schedule of a definition, or changes when it runs. */
export const saveRecurringSchedule = (
  tx: DatabaseAdapter,
  id: string,
  recurrence: RecurringRecurrence
) =>
  ensureSystemSchedules(tx, [
    {
      name: recurringScheduleName(id),
      jobType: RECURRING_JOB_TYPE,
      recurrence,
      payload: { definition_id: id }
    }
  ]);

export const recurringSchedule = async (db: DatabaseAdapter, id: string) =>
  found(await db.jobs.getScheduleByName(recurringScheduleName(id)), 'Schedule not found');

/** The database does not tie the job schedule to the definition. */
export const deleteRecurringSchedule = async (tx: DatabaseAdapter, id: string) => {
  const schedule = await tx.jobs.getScheduleByName(recurringScheduleName(id));
  if (schedule !== null) await tx.jobs.deleteSchedule(schedule.id);
};
