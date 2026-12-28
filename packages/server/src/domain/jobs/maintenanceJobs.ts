import { z } from 'zod';
import type { DatabaseAdapter } from '../../db/database';
import { purgeExpiredLoginData } from '../auth/loginProtection';
import type { AnyJobDefinition } from './jobDefinition';
import type { SystemSchedule } from './scheduling';

type Retention = {
  securityEventRetentionDays: number;
  jobRunRetentionDays: number;
  signalRetentionDays: number;
  auditRetentionDays?: number | undefined;
  webhooks: { deliveryRetentionDays: number };
};

const noPayload = z.object({});

const UNCLAIMED_FILE_RETENTION_MS = 86_400_000;
// Texts unchanged for longer are checked again when their record is next scored
const SPELL_RESULT_RETENTION_MS = 30 * 86_400_000;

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
    type: 'audit.purge',
    payloadSchema: noPayload,
    handler: async () => {
      const days = retention.auditRetentionDays;
      if (days === undefined) return { deleted: 0 };
      return { deleted: await db.audit.deleteBefore(new Date(Date.now() - days * 86_400_000)) };
    }
  },
  {
    type: 'jobs.purge-history',
    payloadSchema: noPayload,
    handler: async () => {
      const before = new Date(Date.now() - retention.jobRunRetentionDays * 86_400_000);
      // Their record errors and files go with them
      const deleted = await db.core.transaction(tx => tx.jobs.deleteFinishedRunsBefore(before));
      // Delivery runs are kept as long as the files of their job runs
      const deletedRecurring = await db.recurring.deleteRunsBefore(before);
      const deletedLive = await db.liveDeliveries.deleteRunsBefore(before);
      const deletedDeliveries = await db.deliveries.deleteRunsBefore(before);
      // Uploads no import was started from
      const unclaimedBefore = new Date(Date.now() - UNCLAIMED_FILE_RETENTION_MS);
      const deletedFiles = await db.core.transaction(tx =>
        tx.jobFiles.deleteUnclaimedBefore(unclaimedBefore)
      );
      return { deleted, deletedFiles, deletedDeliveries, deletedRecurring, deletedLive };
    }
  },
  {
    type: 'quality.purge-spell-results',
    payloadSchema: noPayload,
    handler: async () => {
      const before = new Date(Date.now() - SPELL_RESULT_RETENTION_MS);
      return { deleted: await db.quality.deleteSpellResultsBefore(before) };
    }
  },
  {
    type: 'signals.purge',
    payloadSchema: noPayload,
    handler: async () => {
      // By the date the signal is about, not when it arrived
      const before = new Date(Date.now() - retention.signalRetentionDays * 86_400_000);
      return { deleted: await db.signals.deleteSignalsBefore(before.toISOString().slice(0, 10)) };
    }
  },
  {
    type: 'webhooks.purge-deliveries',
    payloadSchema: noPayload,
    handler: async () => {
      const before = new Date(Date.now() - retention.webhooks.deliveryRetentionDays * 86_400_000);
      return { deleted: await db.webhooks.deleteDeliveriesBefore(before) };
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
    name: 'purge-audit-log',
    jobType: 'audit.purge',
    recurrence: { type: 'daily', timeUtc: '03:15' }
  },
  {
    name: 'purge-job-history',
    jobType: 'jobs.purge-history',
    recurrence: { type: 'daily', timeUtc: '03:00' }
  },
  {
    name: 'purge-spell-results',
    jobType: 'quality.purge-spell-results',
    recurrence: { type: 'daily', timeUtc: '03:45' }
  },
  {
    name: 'purge-signals',
    jobType: 'signals.purge',
    recurrence: { type: 'daily', timeUtc: '04:00' }
  },
  {
    name: 'purge-webhook-deliveries',
    jobType: 'webhooks.purge-deliveries',
    recurrence: { type: 'daily', timeUtc: '03:30' }
  }
];
