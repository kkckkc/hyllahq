import type { DatabaseAdapter } from '../../db/database';
import type { AnyJobDefinition } from '../jobs/jobDefinition';
import { createExportJob } from './exportJob';
import { createImportJob } from './importJob';

/** The imports and exports users start in a workspace. */
export const createTransferJobs = (db: DatabaseAdapter): AnyJobDefinition[] => [
  createImportJob(db),
  createExportJob(db)
];
