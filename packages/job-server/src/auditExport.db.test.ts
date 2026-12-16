import type { DatabaseAdapter } from '@hyllahq/server/db/database';
import { createTestDatabase } from '@hyllahq/server/db/contract-tests/createTestDatabase';
import { argon2PasswordHasher } from '@hyllahq/server/auth/argon2PasswordHasher';
import {
  AUDIT_EXPORT_CHUNK,
  createAuditExportJob
} from '@hyllahq/server/domain/audit/auditExportJob';
import { createAdminUser } from '@hyllahq/server/domain/auth/createAdminUser';
import { enqueueJob } from '@hyllahq/server/domain/jobs/enqueueJob';
import { parseCsv } from '@hyllahq/server/domain/transfers/csv';
import { readFileBytes } from '@hyllahq/server/domain/transfers/transferSupport';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createJobServer } from './worker';

let db: DatabaseAdapter;
let userId: string;

beforeEach(async () => {
  db = await createTestDatabase();
  await createAdminUser(db, argon2PasswordHasher, { username: 'admin', password: 'correct horse' });
  userId = (await db.auth.getUserByUsername('admin'))!.id;
});

afterEach(() => db.core.close());

describe('audit log export job', () => {
  it('writes every entry once over several chunks and tells who asked', async () => {
    const count = AUDIT_EXPORT_CHUNK * 2 + 1;
    for (let index = 0; index < count; index++) {
      const id = `event-${String(index).padStart(5, '0')}`;
      // Many at the same time, so that the chunks are split between equals
      await db.auth.createSecurityEvent({
        id,
        occurred_at: new Date('2026-01-01T12:00:00.000Z'),
        type: 'login_failed',
        username: 'admin',
        user_id: userId,
        client_ip: null
      });
      await db.auth.linkSecurityEvent(id, { workspaceId: 'default', userId });
    }
    const job = createAuditExportJob(db);
    const run = await enqueueJob(
      db,
      job,
      { format: 'csv', filter: {} },
      { workspaceId: 'default', createdBy: userId }
    );

    const server = createJobServer({
      db,
      definitions: [job],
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

    expect(await db.jobs.getRun(run.id)).toMatchObject({
      job_type: 'audit.export',
      status: 'succeeded',
      progress_done: count,
      progress_total: count
    });
    const file = (await db.jobFiles.getRunFile(run.id, 'export'))!;
    const [, ...rows] = parseCsv((await readFileBytes(db, file.id)).toString('utf-8'));
    expect(rows).toHaveLength(count);
    expect(new Set(rows.map(row => row[1])).size).toBe(count);
    const { items } = await db.notifications.listNotifications('default', userId, {
      unreadOnly: false,
      limit: 10,
      offset: 0
    });
    expect(items.map(item => item.kind)).toEqual(['audit.export_ready']);
  });
});
