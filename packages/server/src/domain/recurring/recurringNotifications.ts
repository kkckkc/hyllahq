import type { DatabaseAdapter } from '../../db/database';
import type { NotificationParams } from '../notifications/notificationParams';
import { tell, tellable } from '../notifications/tell';
import type { RecurringDefinitionDb, RecurringRunDb } from './db/recurringDatabase';

/**
 * Tells the owner how a run ended. When it was paused as its owner lost access, the administrators
 * of the workspace are told as well.
 */
export const notifyRun = async (
  db: DatabaseAdapter,
  { workspace_id: workspace, owner_id, publication_id }: RecurringDefinitionDb,
  run: RecurringRunDb
) => {
  const paused = run.reason === 'owner_access';
  const name = (await db.workspacePublications.getPublication(publication_id))?.name ?? '';
  const params: Extract<NotificationParams, { type: 'recurring.failed' | 'recurring.finished' }> =
    run.outcome === 'failed'
      ? { type: 'recurring.failed', name, reason: run.reason ?? 'error', paused }
      : {
          type: 'recurring.finished',
          name,
          outcome: run.outcome,
          reason: run.reason,
          sent: run.sent ?? 0
        };
  for (const user of await tellable(db, workspace, [owner_id], { administrators: paused })) {
    await tell(db, { workspace, user, params, key: `recurring:${run.job_run_id}` });
  }
};
