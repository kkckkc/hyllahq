import { createTestDatabase } from '@hyllahq/server/db/contract-tests/createTestDatabase';
import type { DatabaseAdapter } from '@hyllahq/server/db/database';
import {
  anomalyScanSchedule,
  createAnomalyScanJob
} from '@hyllahq/server/domain/anomalies/anomalyJob';
import { enqueueJob } from '@hyllahq/server/domain/jobs/enqueueJob';
import { ensureSystemSchedules, triggerSchedule } from '@hyllahq/server/domain/jobs/scheduling';
import { beforeEach, describe, expect, it } from 'vitest';
import { createJobServer } from './worker';

let db: DatabaseAdapter;

const runJobs = async () => {
  const server = createJobServer({
    db,
    definitions: [createAnomalyScanJob(db)],
    id: 'worker',
    name: 'Worker',
    maxConcurrency: 1,
    pollIntervalMs: 5,
    leaseDurationMs: 60_000,
    heartbeatIntervalMs: 1_000,
    pingIntervalMs: 60_000,
    jobTimeoutMs: 60_000,
    shutdownTimeoutMs: 1_000
  });
  await server.poll();
  await server.idle();
};

beforeEach(async () => {
  db = await createTestDatabase();
});

describe('anomaly scan job', () => {
  it('scans every workspace on schedule', async () => {
    await ensureSystemSchedules(db, [anomalyScanSchedule]);
    const schedule = await db.jobs.getScheduleByName(anomalyScanSchedule.name);
    const run = await triggerSchedule(db, schedule!.id);
    await runJobs();
    expect(await db.jobs.getRun(run!.id)).toMatchObject({ status: 'succeeded' });
    expect((await db.anomalies.getScan('default'))?.scanned_at).toBeInstanceOf(Date);
  });

  it('scans the workspace of a requested run', async () => {
    const run = await enqueueJob(db, createAnomalyScanJob(db), {}, { workspaceId: 'default' });
    await runJobs();
    expect(await db.jobs.getRun(run.id)).toMatchObject({ status: 'succeeded' });
    expect((await db.anomalies.getScan('default'))?.scanned_at).toBeInstanceOf(Date);
  });
});
