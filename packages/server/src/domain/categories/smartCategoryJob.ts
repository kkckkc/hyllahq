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

/** Brings the records of every smart category, and catalog and channel with conditions, in line with these. */
export const createSmartCategoryJob = (db: DatabaseAdapter): AnyJobDefinition => ({
  type: SMART_CATEGORY_JOB_TYPE,
  payloadSchema: z.object({}),
  handler: async ({ signal }) => {
    let changed = 0;
    let failed = 0;
    const workspaces = new Set([
      ...(await db.categories.listSmartWorkspaceIds()),
      ...(await db.catalogs.listRuleWorkspaceIds()),
      ...(await db.channels.listNarrowedWorkspaceIds())
    ]);
    for (const workspace of workspaces) {
      signal.throwIfAborted();
      try {
        changed += await reconcileWorkspace(db, workspace);
      } catch (error) {
        // One workspace that cannot be reconciled must not keep the others from it
        failed += 1;
        logger.error(
          `Could not reconcile the smart categories, catalogs and channels of ${workspace}`,
          error
        );
      }
    }
    return { changed, failed };
  }
});
