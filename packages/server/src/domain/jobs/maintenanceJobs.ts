import { z } from 'zod';
import type { DatabaseAdapter } from '../../db/database';
import { purgeExpiredLoginData } from '../auth/loginProtection';
import type { AnyJobDefinition } from './jobDefinition';
import type { SystemSchedule } from './scheduling';

type Retention = { securityEventRetentionDays: number; jobRunRetentionDays: number };

const noPayload = z.object({});

export const createMaintenanceJobs = (
  db: DatabaseAdapter,
  retention: Retention
): AnyJobDefinition[] => [
  {
    type: 'auth.purge-login-data',
    payloadSchema: noPayload,
    handler: async () => {
      await purgeExpiredLoginData(db, retention.securityEventRetentionDays);
      return null;
    }
  },
  {
    type: 'jobs.purge-history',
    payloadSchema: noPayload,
    handler: async () => {
      const before = new Date(Date.now() - retention.jobRunRetentionDays * 86_400_000);
      const deleted = await db.core.transaction(tx => tx.jobs.deleteFinishedRunsBefore(before));
      return { deleted };
    }
  }
];

export const maintenanceSchedules: SystemSchedule[] = [
  {
    name: 'purge-login-data',
    jobType: 'auth.purge-login-data',
    recurrence: { type: 'interval', minutes: 60 },
    runOnCreate: true
  },
  {
    name: 'purge-job-history',
    jobType: 'jobs.purge-history',
    recurrence: { type: 'daily', timeUtc: '03:00' }
  }
];
