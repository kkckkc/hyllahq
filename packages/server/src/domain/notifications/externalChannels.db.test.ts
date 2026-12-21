import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { loadExternalConnectorConfig } from '../../config';
import { createTestDatabase } from '../../db/contract-tests/createTestDatabase';
import type { DatabaseAdapter } from '../../db/database';
import {
  type ExternalConnectorEnv,
  listExternalChannels
} from '../externalConnectors/externalConnector';
import { SandboxError } from '../externalConnectors/sandbox/protocol';
import type { SandboxRun } from '../externalConnectors/sandbox/sandboxRunner';
import { PermanentJobError } from '../jobs/jobRetry';
import { availableChannels } from './channels';
import type { NotificationMessage } from '../../plugins/notificationChannels';
import type { NotificationDb } from './db/notificationsDatabase';
import { createNotificationDeliveryJob } from './deliveryJob';
import { notify } from './notify';

const now = new Date();
const channel = 'sandbox.chat.team';

let db: DatabaseAdapter;
let anna: string;
let runs: SandboxRun[];
let outcome: () => unknown;

const env = (): ExternalConnectorEnv => ({
  config: loadExternalConnectorConfig({}),
  run: async run => {
    runs.push(run);
    return { page: outcome(), logs: [] } as never;
  }
});

const install = async (overrides: { directions?: string[]; enabled?: boolean } = {}) => {
  const bundleId = randomUUID();
  await db.externalConnectors.insertBundle({
    id: bundleId,
    workspace_id: 'default',
    code: 'chat',
    version: '1',
    content_hash: randomUUID(),
    manifest: {
      manifest_version: 1,
      code: 'chat',
      label: 'Chat',
      version: '1',
      directions: (overrides.directions ?? ['notify']) as never,
      channels: [{ code: 'team', label: 'Team chat' }],
      allowed_hosts: [],
      config_fields: []
    },
    source: 'globalThis.notify = async () => ({});',
    created_at: now
  });
  await db.externalConnectors.saveInstallation({
    id: randomUUID(),
    workspace_id: 'default',
    code: 'chat',
    bundle_id: bundleId,
    enabled: overrides.enabled ?? true,
    approved_hosts: [],
    config: { url: 'https://hooks.example.com' },
    credential_encrypted: null,
    created_at: now,
    updated_at: now
  });
};

const note = (): NotificationDb => ({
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
  created_at: now
});

const deliver = (notificationId: string) => {
  const job = createNotificationDeliveryJob(db, undefined, env());
  return job.handler({
    payload: { notificationId, channel },
    signal: new AbortController().signal
  } as never);
};

beforeEach(async () => {
  db = await createTestDatabase();
  runs = [];
  outcome = () => ({ delivered: true });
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

afterEach(() => db.core.close());

describe('notification channels of sandboxed bundles', () => {
  it('lists channels of enabled notify bundles only', async () => {
    expect(await listExternalChannels(db, 'default')).toEqual([]);
    await install({ enabled: false });
    expect(await listExternalChannels(db, 'default')).toEqual([]);
    await install();
    expect(await listExternalChannels(db, 'default')).toEqual([
      { code: channel, label: 'Team chat' }
    ]);
    expect((await availableChannels(db, 'default')).map(c => c.code)).toContain(channel);
    expect(await listExternalChannels(db, 'other')).toEqual([]);
  });

  it('does not list a bundle without the notify direction', async () => {
    await install({ directions: ['pull'] });
    expect(await listExternalChannels(db, 'default')).toEqual([]);
  });

  it('queues a delivery for a user who turned the channel on, not for others', async () => {
    await install();
    await db.notifications.setPreferences('default', anna, [
      { event: 'review_assigned', channel, enabled: true }
    ]);
    const first = note();
    expect(await notify(db, first)).toBe(true);
    const { items } = await db.jobs.listRuns({
      jobType: 'notification.deliver',
      limit: 10,
      offset: 0
    });
    expect(items.map(run => JSON.stringify(run.payload))).toEqual([
      expect.stringContaining(channel)
    ]);
  });

  it('delivers the message with the same idempotency key on every attempt', async () => {
    await install();
    const saved = note();
    await db.notifications.createNotification(saved);
    expect(await deliver(saved.id)).toEqual({ sent: true });
    await deliver(saved.id);
    expect(runs).toHaveLength(2);
    expect(runs[0]).toMatchObject({ entry: 'notify', lane: 'background' });
    const inputs = runs.map(run => run.input as { channel: string; message: NotificationMessage });
    expect(inputs[0]!.channel).toBe('team');
    expect(inputs[0]!.message.idempotency_key).toBe(`${saved.id}:${channel}`);
    expect(inputs[1]!.message.idempotency_key).toBe(inputs[0]!.message.idempotency_key);
    expect(inputs[0]!.message.recipient).toMatchObject({ user_id: anna, name: 'Anna' });
  });

  it('retries a crash and fails limits and guest errors for good', async () => {
    await install();
    const saved = note();
    await db.notifications.createNotification(saved);
    outcome = () => {
      throw new SandboxError('crashed', 'The executor stopped');
    };
    const crash = await deliver(saved.id).catch(error => error);
    expect(crash).toBeInstanceOf(SandboxError);
    expect(crash).not.toBeInstanceOf(PermanentJobError);

    for (const kind of ['limit', 'guest'] as const) {
      outcome = () => {
        throw new SandboxError(kind, 'no');
      };
      await expect(deliver(saved.id)).rejects.toBeInstanceOf(PermanentJobError);
    }
  });

  it('fails for good when the installation is gone or disabled', async () => {
    const saved = note();
    await db.notifications.createNotification(saved);
    await expect(deliver(saved.id)).rejects.toBeInstanceOf(PermanentJobError);
    await install({ enabled: false });
    await expect(deliver(saved.id)).rejects.toBeInstanceOf(PermanentJobError);
  });
});
