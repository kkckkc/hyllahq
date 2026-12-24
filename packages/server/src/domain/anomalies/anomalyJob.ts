import { ANOMALY_SCAN_JOB_TYPE } from '@hyllahq/api-types/anomaliesContract';
import { z } from 'zod';
import type { DatabaseAdapter } from '../../db/database';
import type { AiDependencies } from '../ai/aiProviders';
import type { AnyJobDefinition } from '../jobs/jobDefinition';
import type { SystemSchedule } from '../jobs/scheduling';
import { enqueueAiCheck } from './anomalyAiJob';
import { scanWorkspace } from './scanWorkspace';

export const anomalyScanSchedule: SystemSchedule = {
  name: 'scan-anomalies',
  jobType: ANOMALY_SCAN_JOB_TYPE,
  recurrence: { type: 'daily', timeUtc: '04:30' }
};

export const anomalyScanPayloadSchema = z.object({});

/**
 * Scans the workspace of the run, or every workspace for the nightly run. The AI check of those
 * that want one follows in a run of its own, so that slow models do not hold up the others.
 */
export const createAnomalyScanJob = (
  db: DatabaseAdapter,
  dependencies: AiDependencies
): AnyJobDefinition => ({
  type: ANOMALY_SCAN_JOB_TYPE,
  payloadSchema: anomalyScanPayloadSchema,
  handler: async ({ workspaceId, createdBy, signal }) => {
    const ids =
      workspaceId === null
        ? (await db.workspaces.listWorkspaces()).map(workspace => workspace.id)
        : [workspaceId];
    let found = 0;
    for (const id of ids) {
      signal.throwIfAborted();
      found += await scanWorkspace(db, id, signal);
      await enqueueAiCheck(db, id, dependencies, createdBy);
    }
    return { found };
  }
});
