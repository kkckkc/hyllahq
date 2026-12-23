import type { DatabaseAdapter } from '../../db/database';
import type { AnyJobDefinition } from '../jobs/jobDefinition';
import { createDecideRunJob } from '../changeRequests/decideRunJob';
import { createBulkApplyJob } from './bulkApplyJob';
import { createBulkUndoJob } from './bulkUndoJob';

/** The bulk actions users start in a workspace, the undo of one and the approval of one. */
export const createBulkActionJobs = (db: DatabaseAdapter): AnyJobDefinition[] => [
  createBulkApplyJob(db),
  createBulkUndoJob(db),
  createDecideRunJob(db)
];
