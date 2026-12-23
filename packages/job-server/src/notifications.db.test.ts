import { randomUUID } from 'node:crypto';
import type { DatabaseAdapter } from '@hyllahq/server/db/database';
import { createTestDatabase } from '@hyllahq/server/db/contract-tests/createTestDatabase';
import { enqueueJob } from '@hyllahq/server/domain/jobs/enqueueJob';
import type { JobDefinition } from '@hyllahq/server/domain/jobs/jobDefinition';
import { PermanentJobError } from '@hyllahq/server/domain/jobs/jobRetry';
import { setEmailAvailable } from '@hyllahq/server/domain/notifications/channels';
import type { NotificationDb } from '@hyllahq/server/domain/notifications/db/notificationsDatabase';
import { createNotificationDeliveryJob } from '@hyllahq/server/domain/notifications/deliveryJob';
import { createNotificationDigestJob } from '@hyllahq/server/domain/notifications/digestJob';
import { notificationDigestJob } from '@hyllahq/server/domain/notifications/deliveryPayload';
import { notify } from '@hyllahq/server/domain/notifications/notify';
import { notifyRejections } from '@hyllahq/server/domain/readiness/rejectionNotifications';
import {
  fixtureCalls,
  fixtureExtensionsPlugin
} from '@hyllahq/server/plugins/fixtureExtensionsPlugin';
import { installPlugins } from '@hyllahq/server/plugins/serverPlugin';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { createJobServer } from './worker';

installPlugins([fixtureExtensionsPlugin]);

const now = new Date();
let db: DatabaseAdapter;
let anna: string;
let emails: { to: string; subject: string; text: string }[];

const failing: JobDefinition<Record<string, unknown>> = {
  type: 'export.csv-values',
  payloadSchema: z.record(z.string(), z.unknown()),
  handler: async () => {
    throw new PermanentJobError('no');
  }
};

const sender = {
  publicAppUrl: 'https://pim.example',
  send: async (
    _context: unknown,
    to: string,
    content: { subject: string; text: string; html: string }
  ) => {
    emails.push({ to, ...content });
  }
};

const runJobs = async () => {
  const server = createJobServer({
    db,
    definitions: [
      failing,
      createNotificationDeliveryJob(db, sender),
      createNotificationDigestJob(db, sender)
    ],
    id: 'worker',
    name: 'Worker',
    maxConcurrency: 5,
    pollIntervalMs: 5,
    leaseDurationMs: 60_000,
    heartbeatIntervalMs: 1_000,
    pingIntervalMs: 60_000,
    jobTimeoutMs: 60_000,
    shutdownTimeoutMs: 1_000
  });
  // Twice, for what the first pass queues
  for (let pass = 0; pass < 2; pass += 1) {
    await server.poll();
    await server.idle();
  }
};

const note = (overrides: Partial<NotificationDb> = {}): NotificationDb => ({
  id: randomUUID(),
  workspace_id: 'default',
  user_id: anna,
  kind: 'change.submitted',
  asset_id: null,
  change_request_id: null,
  view_id: null,
  job_run_id: null,
  params: { type: 'change.submitted', user: 'Bo', record: 'Jacket', request: 'New copy' },
  title: '',
  body: '',
  dedupe_key: randomUUID(),
  read_at: null,
  created_at: now,
  ...overrides
});

const inbox = () =>
  db.notifications.listNotifications('default', anna, {
    unreadOnly: false,
    limit: 10,
    offset: 0
  });

beforeEach(async () => {
  db = await createTestDatabase();
  setEmailAvailable(true);
  fixtureCalls.reset();
  emails = [];
  anna = (
    await db.auth.createUser({
      id: randomUUID(),
      username: 'anna',
      email: 'anna@example.com',
      display_name: 'Anna',
      auth_provider: 'local',
      password_hash: null,
      is_active: true,
      is_admin: false,
      created_at: now,
      updated_at: now
    })
  ).id;
  await db.workspaces.setMemberGrants(
    'default',
    anna,
    [{ role_id: 'editor', catalogs: [], locales: [], attribute_groups: [] }],
    now
  );
});

afterEach(async () => {
  setEmailAvailable(false);
  await db.core.close();
});

describe('notification delivery', () => {
  it('emails what is on by default, once', async () => {
    const first = note({ dedupe_key: 'k' });
    expect(await notify(db, first)).toBe(true);
    expect(await notify(db, note({ dedupe_key: 'k' }))).toBe(false);
    await runJobs();

    expect(emails).toHaveLength(1);
    expect(emails[0]).toMatchObject({
      to: 'anna@example.com',
      subject: 'Bo proposed changes to Jacket'
    });
    expect(emails[0]!.text).toContain(`https://pim.example/default/inbox?n=${first.id}`);
    expect(fixtureCalls.notifications).toEqual([]);
  });

  it('follows what the user chose', async () => {
    await db.notifications.setPreferences('default', anna, [
      { event: 'review_assigned', channel: 'email', enabled: false },
      { event: 'review_assigned', channel: 'in_app', enabled: false },
      { event: 'review_assigned', channel: 'ext.memory', enabled: true }
    ]);
    await notify(db, note());
    await runJobs();

    expect(emails).toEqual([]);
    expect(fixtureCalls.notifications).toMatchObject([
      { recipient: { user_id: anna }, title: 'Bo proposed changes to Jacket', body: 'New copy' }
    ]);
    expect(await inbox()).toMatchObject({ total: 0, unread: 0, items: [] });
  });

  it('sends nothing to someone who has lost access', async () => {
    await notify(db, note());
    await db.workspaces.setMemberGrants('default', anna, [], now);
    await runJobs();
    expect(emails).toEqual([]);
  });

  it('does not quote a comment the reader cannot see', async () => {
    await notify(
      db,
      note({
        kind: 'comment.mention',
        params: { type: 'comment.mention', user: 'Bo', record: 'Jacket', excerpt: 'Secret' }
      })
    );
    await runJobs();
    expect(emails).toEqual([]);
  });

  it('tells whoever started a job that it failed', async () => {
    await enqueueJob(db, failing, {}, { workspaceId: 'default', createdBy: anna });
    await enqueueJob(db, failing, {}, { workspaceId: 'default' });
    await runJobs();

    expect((await inbox()).items).toMatchObject([{ kind: 'job.failed' }]);
    expect(emails.map(email => email.subject)).toEqual(['Export failed']);
  });

  it('tells the watchers of a channel once for a report of rejections', async () => {
    await db.locales.createChannel({
      workspace_id: 'default',
      code: 'web',
      label: 'Web shop',
      locale_codes: [],
      catalog_code: null,
      category_trees: [],
      syndication_level: null,
      currency_codes: [],
      attribute_mappings: [],
      created_at: now,
      templates: []
    });
    await db.releases.setWatch('default', 'web', anna, true);
    const rejection = (entity: string) => ({
      id: randomUUID(),
      workspace_id: 'default',
      channel_code: 'web',
      entity_id: entity,
      locale: '',
      field: null,
      code: null,
      reason: 'No',
      created_at: now
    });
    const reported = [rejection('a'), rejection('a'), rejection('b')];
    await notifyRejections(db, 'default', 'web', reported, []);
    // Sent again as it is, with new ids
    await notifyRejections(db, 'default', 'web', [rejection('a'), rejection('b')], reported);
    await runJobs();

    expect(emails.map(email => email.subject)).toEqual(['Web shop rejected 2 records']);
  });
});

describe('a new taxonomy version', () => {
  it('is emailed only to those who can still import it', async () => {
    await db.notifications.setPreferences('default', anna, [
      { event: 'taxonomy_updates', channel: 'email', enabled: true }
    ]);
    const send = (role: string) =>
      db.workspaces
        .setMemberRoles('default', anna, [role], now)
        .then(() =>
          notify(
            db,
            note({
              kind: 'taxonomy.new_version',
              params: {
                type: 'taxonomy.new_version',
                tree: 'google',
                tree_label: 'Google',
                version: '2026-12-01',
                current: '2021-09-21'
              }
            })
          )
        )
        .then(runJobs);

    await send('viewer');
    expect(emails).toEqual([]);
    await send('workspace_admin');
    expect(emails.map(email => email.subject)).toEqual([
      'Google has published a new taxonomy version, 2026-12-01'
    ]);
  });
});

describe('daily digest', () => {
  const digestOn = () =>
    db.notifications.setPreferences('default', anna, [
      { event: 'review_assigned', channel: 'email', enabled: false },
      { event: 'review_assigned', channel: 'email_digest', enabled: true }
    ]);
  const digest = () => enqueueJob(db, notificationDigestJob, {}).then(() => runJobs());

  it('bundles what a user chose into one email instead of one each', async () => {
    await digestOn();
    await notify(
      db,
      note({ params: { type: 'change.submitted', user: 'Bo', record: 'Jacket', request: '' } })
    );
    await notify(
      db,
      note({ params: { type: 'change.submitted', user: 'Bo', record: 'Hat', request: '' } })
    );
    // Chosen as it happens: not in the digest
    await notify(db, note({ kind: 'job.failed', params: null, title: 'Export failed' }));
    await runJobs();
    expect(emails.map(email => email.subject)).toEqual(['Export failed']);

    await digest();
    expect(emails).toHaveLength(2);
    expect(emails[1]).toMatchObject({
      to: 'anna@example.com',
      subject: 'Your daily digest: 2 notifications in Default'
    });
    expect(emails[1]!.text).toContain('Bo proposed changes to Jacket');
    expect(emails[1]!.text).toContain('Bo proposed changes to Hat');
    expect(emails[1]!.text).toContain('https://pim.example/default/inbox');
    expect(emails[1]!.text).not.toContain('Export failed');

    // Sent once
    await digest();
    expect(emails).toHaveLength(2);
    expect(await db.notifications.listDigestRecipients()).toEqual([]);
  });

  it('still shows it in the inbox', async () => {
    await digestOn();
    await notify(db, note());
    expect((await inbox()).items).toHaveLength(1);
  });

  it('drops what the reader can no longer see', async () => {
    await digestOn();
    await notify(db, note());
    await db.workspaces.setMemberGrants('default', anna, [], now);
    await digest();
    expect(emails).toEqual([]);
    expect(await db.notifications.listDigestRecipients()).toEqual([]);
  });

  it('keeps what waits while email is not set up', async () => {
    await digestOn();
    await notify(db, note());
    const server = createJobServer({
      db,
      definitions: [createNotificationDigestJob(db, undefined)],
      id: 'worker',
      name: 'Worker',
      maxConcurrency: 5,
      pollIntervalMs: 5,
      leaseDurationMs: 60_000,
      heartbeatIntervalMs: 1_000,
      pingIntervalMs: 60_000,
      jobTimeoutMs: 60_000,
      shutdownTimeoutMs: 1_000
    });
    await enqueueJob(db, notificationDigestJob, {});
    await server.poll();
    await server.idle();
    expect(await db.notifications.listDigestRecipients()).toHaveLength(1);
  });
});
