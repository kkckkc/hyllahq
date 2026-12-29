import { randomUUID } from 'node:crypto';
import { argon2PasswordHasher } from '@hyllahq/server/auth/argon2PasswordHasher';
import { createTestDatabase } from '@hyllahq/server/db/contract-tests/createTestDatabase';
import type { DatabaseAdapter } from '@hyllahq/server/db/database';
import { createAdminUser } from '@hyllahq/server/domain/auth/createAdminUser';
import { enqueueJob } from '@hyllahq/server/domain/jobs/enqueueJob';
import {
  createChannelIssuesExportJob,
  ISSUES_EXPORT_CHUNK
} from '@hyllahq/server/domain/readiness/channelIssuesExportJob';
import { issueOf, toStoredIssue } from '@hyllahq/server/domain/readiness/readinessIssues';
import { parseCsv } from '@hyllahq/server/domain/transfers/csv';
import { readFileBytes } from '@hyllahq/server/domain/transfers/transferSupport';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createJobServer } from './worker';

const now = new Date();
const COUNT = ISSUES_EXPORT_CHUNK * 2 + 1;

let db: DatabaseAdapter;
let userId: string;

beforeEach(async () => {
  db = await createTestDatabase();
  await createAdminUser(db, argon2PasswordHasher, { username: 'admin', password: 'correct horse' });
  userId = (await db.auth.getUserByUsername('admin'))!.id;
  await db.locales.createChannel({
    workspace_id: 'default',
    code: 'web',
    label: 'Web',
    locale_codes: [],
    catalog_code: null,
    category_trees: [],
    syndication_level: 0,
    currency_codes: [],
    attribute_mappings: [],
    templates: [],
    created_at: now
  });
  const [typeId, familyId, id] = [randomUUID(), randomUUID(), randomUUID()];
  const defined = { workspace_id: 'default', sort_order: 0, created_at: now, updated_at: now };
  await db.entities.createEntityType({
    ...defined,
    id: typeId,
    code: 'product',
    label: 'Product',
    plugin: null
  });
  await db.entities.createFamily({
    ...defined,
    id: familyId,
    entity_type_id: typeId,
    code: 'default',
    label: 'Default',
    is_default: true
  });
  await db.entities.createEntity({
    id,
    workspace_id: 'default',
    entity_type_id: typeId,
    family_id: familyId,
    parent_id: null,
    variant_definition_id: null,
    axis_key: null,
    status: 'active',
    created_at: now,
    updated_at: now
  });
  const issues = Array.from({ length: COUNT }, (_, index) =>
    toStoredIssue(
      'web',
      issueOf({ severity: 'blocking', code: 'invalid', entity_id: id, message: `Rule ${index}` })
    )
  );
  await db.core.transaction(tx => tx.readiness.replaceForRoot('default', id, [], issues));
});

afterEach(() => db.core.close());

const start = () => {
  const job = createChannelIssuesExportJob(db);
  return enqueueJob(
    db,
    job,
    { channel: 'web', filter: {}, reach: [{ capabilities: ['data.view'] }] },
    { workspaceId: 'default', createdBy: userId }
  );
};

const work = async () => {
  const server = createJobServer({
    db,
    definitions: [createChannelIssuesExportJob(db)],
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

describe('validation report export job', () => {
  it('writes every line once over several chunks and tells who asked', async () => {
    const run = await start();
    await work();

    expect(await db.jobs.getRun(run.id)).toMatchObject({
      status: 'succeeded',
      progress_done: COUNT,
      progress_total: COUNT
    });
    const file = (await db.jobFiles.getRunFile(run.id, 'export'))!;
    const [header, ...rows] = parseCsv((await readFileBytes(db, file.id)).toString('utf-8'));
    const message = header!.indexOf('message');
    expect(new Set(rows.map(row => row[message])).size).toBe(COUNT);
    expect(rows).toHaveLength(COUNT);
    const { items } = await db.notifications.listNotifications('default', userId, {
      unreadOnly: false,
      limit: 10,
      offset: 0
    });
    expect(items).toMatchObject([
      { kind: 'channel.issues_export_ready', job_run_id: run.id, release_channel: 'web' }
    ]);
  });

  it('writes nothing for a user who can no longer read records', async () => {
    const run = await start();
    await db.auth.updateUser(userId, { is_admin: false }, now);
    await db.workspaces.setMemberGrants('default', userId, [], now);
    await work();
    expect(await db.jobs.getRun(run.id)).toMatchObject({ status: 'failed' });
    expect(await db.jobFiles.getRunFile(run.id, 'export')).toBeNull();
  });
});
