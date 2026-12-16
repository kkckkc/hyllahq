import { randomUUID } from 'node:crypto';
import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { WebhookConfig } from '../../config';
import type { DatabaseAdapter } from '../../db/database';
import { guardedLookup, isPrivateAddress } from '../../utils/safeFetch';
import { createTestDatabase } from '../../db/contract-tests/createTestDatabase';
import { recordAudit } from '../audit/auditService';
import { recordChanges } from '../history/historyService';
import type { WebhookDb } from './db/webhooksDatabase';
import { retryDelayMs } from './webhookDelivery';
import { createWebhookDispatcher } from './webhookDispatcher';
import {
  DELIVERY_HEADER,
  SIGNATURE_HEADER,
  sendWebhook,
  signWebhook,
  webhookUrlProblem
} from './webhookSender';

type Received = {
  headers: IncomingMessage['headers'];
  body: string;
  json: Record<string, unknown>;
};

let db: DatabaseAdapter;
let server: Server;
let url: string;
let received: Received[];
/** The status the receiver answers with next; 200 when empty. */
let answers: number[];
let clock: Date;
let ownerId: string;

const config: WebhookConfig = {
  allowPrivateNetworks: true,
  requireHttps: false,
  timeoutMs: 2_000,
  pollIntervalMs: 10,
  disableAfterMs: 3_600_000,
  deliveryRetentionDays: 30
};

beforeEach(async () => {
  db = await createTestDatabase();
  clock = new Date('2026-06-01T12:00:00.000Z');
  received = [];
  answers = [];
  server = createServer((request, response) => {
    let body = '';
    request.on('data', chunk => {
      body += chunk;
    });
    request.on('end', () => {
      received.push({ headers: request.headers, body, json: JSON.parse(body) });
      response.statusCode = answers.shift() ?? 200;
      response.end();
    });
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/hook`;
  ownerId = randomUUID();
  await db.auth.createUser({
    id: ownerId,
    username: 'owner',
    email: null,
    display_name: 'Owner',
    auth_provider: 'local',
    password_hash: null,
    is_active: true,
    is_admin: false,
    created_at: clock,
    updated_at: clock
  });
  await db.workspaces.setMemberRoles('default', ownerId, ['viewer'], clock);
});

afterEach(async () => {
  await new Promise(resolve => server.close(resolve));
  await db.core.close();
});

const dispatcher = () =>
  createWebhookDispatcher({ db, config, now: () => clock, random: () => 0.5 });

const webhook = async (overrides: Partial<WebhookDb> = {}) => {
  const created: WebhookDb = {
    id: randomUUID(),
    workspace_id: 'default',
    user_id: ownerId,
    name: 'Receiver',
    url,
    secret: 'whsec_test',
    topics: ['records', 'values', 'configuration'],
    catalogs: [],
    locales: [],
    attribute_groups: [],
    status: 'active',
    status_reason: null,
    position: 0,
    failure_count: 0,
    failing_since: null,
    next_attempt_at: clock,
    last_delivery_at: null,
    last_error: null,
    created_at: clock,
    updated_at: clock,
    ...overrides
  };
  await db.webhooks.createWebhook(created);
  return created;
};

/** A change to the configuration, as one change set; returns its sequence. */
const change = (label: string) =>
  db.core.transaction(async tx => {
    await recordAudit(tx, { workspaceId: 'default', actor: ownerId }, [
      {
        kind: 'channel',
        targetId: 'web',
        label,
        action: 'update',
        old: {},
        new: { label }
      }
    ]);
    return tx.events.headSequence('default');
  });

const reload = async (id: string) => (await db.webhooks.getWebhook('default', id))!;

describe('webhook dispatcher', () => {
  it('posts the events after the position, signed, and moves the position on', async () => {
    const hook = await webhook();
    await change('Web');
    const last = await change('Webshop');

    expect(await dispatcher().tick()).toBe(1);
    expect(received).toHaveLength(1);
    const [delivery] = received;
    expect(delivery!.json).toMatchObject({
      type: 'events',
      webhook_id: hook.id,
      workspace: 'default',
      position: last
    });
    const events = delivery!.json['events'] as {
      type: string;
      subject: { label: string };
    }[];
    expect(events.map(event => `${event.type} ${event.subject.label}`)).toEqual([
      'channel.updated Web',
      'channel.updated Webshop'
    ]);

    // The signature covers the timestamp and the body
    const signature = delivery!.headers[SIGNATURE_HEADER] as string;
    const timestamp = Number(/t=(\d+)/.exec(signature)![1]);
    expect(signature).toBe(signWebhook('whsec_test', delivery!.body, timestamp));
    expect(delivery!.headers[DELIVERY_HEADER]).toBe(delivery!.json['delivery_id']);

    expect(await reload(hook.id)).toMatchObject({
      position: last,
      failure_count: 0,
      last_delivery_at: clock
    });
    const [attempt] = await db.webhooks.listDeliveries(hook.id, 10);
    expect(attempt).toMatchObject({
      succeeded: true,
      status_code: 200,
      event_count: 2,
      attempt: 1
    });

    // Nothing new, nothing sent
    await dispatcher().tick();
    expect(received).toHaveLength(1);
  });

  it('retries a failed delivery later with the same events, in order', async () => {
    const hook = await webhook();
    const first = await change('One');
    answers = [500, 503];

    await dispatcher().tick();
    let state = await reload(hook.id);
    expect(state).toMatchObject({
      position: 0,
      failure_count: 1,
      status: 'active'
    });
    expect(state.last_error).toContain('500');
    expect(state.next_attempt_at.getTime() - clock.getTime()).toBe(retryDelayMs(1, () => 0.5));

    // Not due before its retry
    await dispatcher().tick();
    expect(received).toHaveLength(1);

    const second = await change('Two');
    clock = new Date(state.next_attempt_at.getTime() + 1);
    await dispatcher().tick();
    state = await reload(hook.id);
    expect(state).toMatchObject({ position: 0, failure_count: 2 });

    clock = new Date(state.next_attempt_at.getTime() + 1);
    await dispatcher().tick();
    state = await reload(hook.id);
    expect(state).toMatchObject({
      position: second,
      failure_count: 0,
      failing_since: null
    });

    // Every attempt carried the first change first; the last one also the second
    expect(
      received.map(r => (r.json['events'] as { sequence: number }[]).map(e => e.sequence))
    ).toEqual([[first], [first, second], [first, second]]);
    expect((await db.webhooks.listDeliveries(hook.id, 10)).map(d => d.attempt)).toEqual([3, 2, 1]);
  });

  it('stops trying after failing for too long, until it is resumed', async () => {
    const hook = await webhook({
      failure_count: 7,
      failing_since: new Date(clock.getTime() - config.disableAfterMs)
    });
    await change('One');
    answers = [500];
    await dispatcher().tick();
    const state = await reload(hook.id);
    expect(state.status).toBe('failing');
    expect(state.status_reason).toContain('resume');
    clock = new Date(clock.getTime() + 86_400_000);
    await dispatcher().tick();
    expect(received).toHaveLength(1);
  });

  it('moves past events that are not for the webhook without posting', async () => {
    const hook = await webhook({ topics: ['records'] });
    const last = await change('Web');
    await dispatcher().tick();
    expect(received).toEqual([]);
    expect((await reload(hook.id)).position).toBe(last);
  });

  it('applies both the owner and webhook locale limits to alt-text events', async () => {
    const workspaceId = 'default';
    const entityId = randomUUID();
    const typeId = randomUUID();
    const familyId = randomUUID();
    await db.entities.createEntityType({
      id: typeId,
      workspace_id: workspaceId,
      code: 'product',
      label: 'Product',
      plugin: null,
      sort_order: 0,
      created_at: clock,
      updated_at: clock
    });
    await db.entities.createFamily({
      id: familyId,
      workspace_id: workspaceId,
      entity_type_id: typeId,
      code: 'default',
      label: 'Default',
      is_default: true,
      sort_order: 0,
      created_at: clock,
      updated_at: clock
    });
    await db.entities.createEntity({
      id: entityId,
      workspace_id: workspaceId,
      entity_type_id: typeId,
      family_id: familyId,
      parent_id: null,
      variant_definition_id: null,
      axis_key: null,
      status: 'draft',
      created_at: clock,
      updated_at: clock
    });
    for (const code of ['en', 'fr', 'sv-SE']) {
      await db.locales.createLocale({
        workspace_id: workspaceId,
        code,
        label: code,
        fallback_code: null,
        enabled: true,
        created_at: clock
      });
    }
    await db.workspaces.setMemberGrants(
      workspaceId,
      ownerId,
      [{ role_id: 'viewer', catalogs: [], locales: ['sv-SE', 'fr'], attribute_groups: [] }],
      clock
    );
    const hook = await webhook({ topics: ['records'], locales: ['sv-SE', 'en'] });
    const edit = (locales: string[]) =>
      db.core.transaction(tx =>
        recordChanges(
          tx,
          { workspaceId, actor: ownerId },
          locales.map(locale => ({
            entityId,
            kind: 'asset_alt',
            targetKey: `link|${locale}`,
            old: null,
            new: { locale, text: `Description in ${locale}` }
          }))
        )
      );

    await edit(['en', 'fr']);
    const first = await db.events.headSequence(workspaceId);
    await dispatcher().tick();
    expect(received).toEqual([]);
    expect((await reload(hook.id)).position).toBe(first);

    await edit(['en', 'sv-SE', 'fr']);
    const second = await db.events.headSequence(workspaceId);
    await dispatcher().tick();
    expect(received.map(delivery => delivery.json)).toMatchObject([
      {
        position: second,
        events: [
          {
            topic: 'records',
            type: 'record.updated',
            changes: [{ kind: 'asset_alt', target_key: 'link|sv-SE' }]
          }
        ]
      }
    ]);
    expect((await reload(hook.id)).position).toBe(second);
  });

  it('pauses a webhook whose owner can no longer see the workspace', async () => {
    const hook = await webhook();
    await change('Web');
    await db.workspaces.setMemberRoles('default', ownerId, [], clock);
    await dispatcher().tick();
    expect(received).toEqual([]);
    expect(await reload(hook.id)).toMatchObject({
      status: 'paused',
      status_reason: expect.stringContaining('no longer has access'),
      position: 0
    });
  });

  it('hands a webhook to one dispatcher at a time', async () => {
    await webhook();
    await change('Web');
    const [a, b] = await Promise.all([dispatcher().tick(), dispatcher().tick()]);
    expect(a + b).toBe(1);
    expect(received).toHaveLength(1);
  });

  it('runs until stopped', async () => {
    const hook = await webhook();
    const running = dispatcher();
    void running.start();
    const last = await change('Web');
    for (let i = 0; i < 100 && (await reload(hook.id)).position !== last; i++) {
      await new Promise(resolve => setTimeout(resolve, 10));
    }
    await running.stop();
    expect((await reload(hook.id)).position).toBe(last);
  });
});

describe('webhook sender', () => {
  const strict = {
    allowPrivateNetworks: false,
    requireHttps: true,
    timeoutMs: 1_000
  };

  it('refuses URLs that are not https, carry credentials or point to a private network', () => {
    expect(webhookUrlProblem('http://example.com/hook', strict)).toBe('The URL must use https');
    expect(webhookUrlProblem('ftp://example.com/hook', config)).toBe('The URL must use https');
    expect(webhookUrlProblem('https://user:pw@example.com/', strict)).toContain('password');
    for (const host of ['127.0.0.1', '10.1.2.3', '[::1]', 'localhost', '169.254.169.254']) {
      expect(webhookUrlProblem(`https://${host}/hook`, strict)).toBe(
        'The URL points to a private network'
      );
    }
    expect(webhookUrlProblem('https://example.com/hook', strict)).toBeNull();
    expect(webhookUrlProblem('http://127.0.0.1/hook', config)).toBeNull();
  });

  it('tells private addresses from public ones', () => {
    expect(isPrivateAddress('192.168.1.1')).toBe(true);
    expect(isPrivateAddress('::ffff:127.0.0.1')).toBe(true);
    expect(isPrivateAddress('fd00::1')).toBe(true);
    expect(isPrivateAddress('93.184.216.34')).toBe(false);
    expect(isPrivateAddress('2606:2800:220:1::1')).toBe(false);
  });

  it('refuses a name that resolves to a private address when connecting', async () => {
    const error = await new Promise<Error | null>(resolve =>
      guardedLookup('localhost', {}, error => resolve(error))
    );
    expect(error?.message).toContain('private network');
  });

  it('does not connect to a private address, and reports a failure instead of throwing', async () => {
    const result = await sendWebhook(
      { url, secret: 's', deliveryId: 'd', body: '{}' },
      { ...strict, requireHttps: false }
    );
    expect(result).toMatchObject({ succeeded: false, statusCode: null });
    expect(received).toEqual([]);

    const refused = await sendWebhook(
      {
        url: 'http://127.0.0.1:1/hook',
        secret: 's',
        deliveryId: 'd',
        body: '{}'
      },
      config
    );
    expect(refused).toMatchObject({ succeeded: false, statusCode: null });
    expect(refused.error).not.toBeNull();
  });
});
