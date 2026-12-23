import { z } from 'zod';
import type { DatabaseAdapter } from '../../db/database';
import { createLogger } from '../../utils/logger';
import type { AnyJobDefinition } from '../jobs/jobDefinition';
import type { SystemSchedule } from '../jobs/scheduling';
import { reconcileWorkspace } from './smartCategories';

const logger = createLogger('smart-categories');

export const SMART_CATEGORY_JOB_TYPE = 'categories.reconcile-smart';

export const smartCategorySchedule: SystemSchedule = {
  name: 'reconcile-smart-categories',
  jobType: SMART_CATEGORY_JOB_TYPE,
  recurrence: { type: 'interval', minutes: 5 }
};

/** Brings the records of every smart category in line with its criteria. */
export const createSmartCategoryJob = (db: DatabaseAdapter): AnyJobDefinition => ({
  type: SMART_CATEGORY_JOB_TYPE,
  payloadSchema: z.object({}),
  handler: async ({ signal }) => {
    let changed = 0;
    let failed = 0;
    for (const workspace of await db.categories.listSmartWorkspaceIds()) {
      signal.throwIfAborted();
      try {
        changed += await reconcileWorkspace(db, workspace);
      } catch (error) {
        // One workspace that cannot be reconciled must not keep the others from it
        failed += 1;
        logger.error(`Could not reconcile the smart categories of ${workspace}`, error);
      }
    }
    return { changed, failed };
  }
});
