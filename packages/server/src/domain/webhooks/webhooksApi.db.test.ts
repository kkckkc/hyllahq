import { randomUUID } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { CreatedWebhook, Webhook, WebhookDelivery } from '@hyllahq/api-types/webhooksContract';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../app';
import { argon2PasswordHasher } from '../../auth/argon2PasswordHasher';
import { createAuthProvider } from '../../auth/authProviderRegistry';
import { createJwtTokenService } from '../../auth/jwtTokenService';
import { loadServerConfig } from '../../config';
import type { DatabaseAdapter } from '../../db/database';
import { createDatabase } from '../../db/factory';
import { createAdminUser } from '../auth/createAdminUser';

const config = loadServerConfig({ JWT_SECRET: 'x'.repeat(32) });
const password = 'correct horse';
const now = new Date();

let db: DatabaseAdapter;
let app: ReturnType<typeof createApp>;
let admin: string;
let editor: string;
let viewer: string;
let receiver: Server;
let receiverUrl: string;
let pings: string[];

const login = async (username: string) => {
  const response = await app.request('/api/auth/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ username, password })
  });
  expect(response.status).toBe(200);
  return response.headers
    .getSetCookie()
    .map(cookie => cookie.split(';')[0])
    .join('; ');
};

const userWith = async (username: string, roles: { role: string; catalogs?: string[] }[]) => {
  const user = await db.auth.createUser({
    id: randomUUID(),
    username,
    email: null,
    display_name: username,
    auth_provider: 'local',
    password_hash: await argon2PasswordHasher.hash(password),
    is_active: true,
    is_admin: false,
    created_at: now,
    updated_at: now
  });
  await db.workspaces.setMemberGrants(
    'default',
    user.id,
    roles.map(grant => ({
      role_id: grant.role,
      catalogs: grant.catalogs ?? [],
      locales: [],
      attribute_groups: []
    })),
    now
  );
  return login(username);
};

const call = (method: string, path: string, body?: unknown, cookie = admin) =>
  app.request(`/api${path}`, {
    method,
    headers: { 'content-type': 'application/json', cookie },
    body: body === undefined ? undefined : JSON.stringify(body)
  });

const hooks = '/workspaces/default/webhooks';

const create = async (body: Record<string, unknown> = {}, cookie = editor) => {
  const response = await call(
    'POST',
    hooks,
    { name: 'Shop', url: receiverUrl, topics: ['records', 'values'], ...body },
    cookie
  );
  return { response, created: (await response.json()) as CreatedWebhook };
};

beforeEach(async () => {
  db = await createDatabase({ driver: 'sqlite', path: ':memory:' });
  await createAdminUser(db, argon2PasswordHasher, {
    username: 'admin',
    password
  });
  app = createApp({
    passwordHasher: argon2PasswordHasher,
    db,
    config,
    authProvider: createAuthProvider('local', {
      db,
      passwordHasher: argon2PasswordHasher
    }),
    tokenService: createJwtTokenService(config.jwt)
  });
  admin = await login('admin');
  for (const code of ['sweden', 'norway']) {
    expect(
      (
        await call('POST', '/workspaces/default/catalogs', {
          code,
          label: code
        })
      ).status
    ).toBe(201);
  }
  editor = await userWith('editor', [{ role: 'editor', catalogs: ['sweden'] }]);
  viewer = await userWith('viewer', [{ role: 'viewer' }]);
  pings = [];
  receiver = createServer((request, response) => {
    let body = '';
    request.on('data', chunk => {
      body += chunk;
    });
    request.on('end', () => {
      pings.push(body);
      response.end();
    });
  });
  await new Promise<void>(resolve => receiver.listen(0, '127.0.0.1', resolve));
  receiverUrl = `http://127.0.0.1:${(receiver.address() as AddressInfo).port}/hook`;
});

afterEach(async () => {
  await new Promise(resolve => receiver.close(resolve));
  await db.core.close();
});

describe('webhooks API', () => {
  it('creates a webhook that starts at the latest position and shows its secret once', async () => {
    expect(
      (
        await call('PATCH', '/workspaces/default/catalogs/sweden', {
          label: 'S'
        })
      ).status
    ).toBe(200);
    const head = await db.events.headSequence('default');
    const { response, created } = await create({ catalogs: ['sweden'] });
    expect(response.status).toBe(201);
    expect(created).toMatchObject({
      name: 'Shop',
      url: receiverUrl,
      topics: ['records', 'values'],
      catalogs: ['sweden'],
      status: 'active',
      position: head,
      failure_count: 0
    });
    expect(created.secret).toMatch(/^whsec_/);

    const listed = (await (await call('GET', hooks, undefined, editor)).json()) as Webhook[];
    expect(listed).toHaveLength(1);
    expect(listed[0]).not.toHaveProperty('secret');

    const fromStart = await create({ start: 'beginning' });
    expect(fromStart.created.position).toBe(0);

    const events = await db.auth.listSecurityEvents();
    expect(events.map(event => event.type)).toContain('webhook_created');
  });

  it('refuses bad URLs, unknown limits and limits beyond what the owner may see', async () => {
    expect((await create({ url: 'ftp://example.com' })).response.status).toBe(400);
    expect((await create({ url: 'https://user:pw@example.com/' })).response.status).toBe(400);
    expect((await create({ topics: [] })).response.status).toBe(400);
    expect((await create({ catalogs: ['nowhere'] })).response.status).toBe(400);
    expect((await create({ catalogs: ['norway'] })).response.status).toBe(403);
    // Without limits it sees what its owner sees, so that is fine
    expect((await create()).response.status).toBe(201);
  });

  it('lets only the owner change a webhook; workspace admins see, pause and delete any', async () => {
    const { created } = await create();
    const path = `${hooks}/${created.id}`;

    // Another member does not know it exists
    expect((await call('GET', path, undefined, viewer)).status).toBe(404);
    expect((await call('GET', hooks, undefined, viewer)).status).toBe(200);
    expect(await (await call('GET', hooks, undefined, viewer)).json()).toEqual([]);

    expect((await call('GET', hooks)).status).toBe(200);
    expect(((await (await call('GET', hooks)).json()) as Webhook[]).map(w => w.id)).toEqual([
      created.id
    ]);
    expect((await call('PATCH', path, { name: 'Mine now' })).status).toBe(403);
    expect((await call('POST', `${path}/rotate-secret`)).status).toBe(403);

    const paused = await call('PATCH', path, { status: 'paused' });
    expect(paused.status).toBe(200);
    expect(await paused.json()).toMatchObject({
      status: 'paused',
      status_reason: 'Paused by admin',
      next_attempt_at: null
    });

    const renamed = await call('PATCH', path, { name: 'Store', status: 'active' }, editor);
    expect(await renamed.json()).toMatchObject({
      name: 'Store',
      status: 'active'
    });

    expect((await call('DELETE', path)).status).toBe(200);
    expect((await call('GET', path, undefined, editor)).status).toBe(404);
  });

  it('rotates the secret, rewinds the position and sends a test ping', async () => {
    const { created } = await create({ start: 'beginning' });
    const path = `${hooks}/${created.id}`;

    const rotated = (await (
      await call('POST', `${path}/rotate-secret`, undefined, editor)
    ).json()) as {
      secret: string;
    };
    expect(rotated.secret).toMatch(/^whsec_/);
    expect(rotated.secret).not.toBe(created.secret);
    expect((await db.webhooks.getWebhook('default', created.id))!.secret).toBe(rotated.secret);

    expect(
      (
        await call('PATCH', '/workspaces/default/catalogs/sweden', {
          label: 'S'
        })
      ).status
    ).toBe(200);
    const head = await db.events.headSequence('default');
    const skip = await call('POST', `${path}/position`, { position: 'head' }, editor);
    expect(await skip.json()).toMatchObject({ position: head });
    const rewind = await call('POST', `${path}/position`, { position: 0 }, editor);
    expect(await rewind.json()).toMatchObject({ position: 0 });
    expect((await call('POST', `${path}/position`, { position: head + 1 }, editor)).status).toBe(
      400
    );

    const ping = await call('POST', `${path}/test`, undefined, editor);
    expect(ping.status).toBe(200);
    expect(await ping.json()).toMatchObject({
      kind: 'ping',
      succeeded: true,
      status_code: 200
    });
    expect(JSON.parse(pings[0]!)).toMatchObject({
      type: 'ping',
      webhook_id: created.id
    });

    const deliveries = (await (
      await call('GET', `${path}/deliveries`, undefined, editor)
    ).json()) as WebhookDelivery[];
    expect(deliveries.map(delivery => delivery.kind)).toEqual(['ping']);
  });

  it('cannot be managed with an API token', async () => {
    const response = await call(
      'POST',
      '/auth/tokens',
      {
        name: 'ci',
        workspace: 'default',
        capabilities: ['workspace.view', 'data.view'],
        catalogs: ['sweden']
      },
      editor
    );
    expect(response.status).toBe(201);
    const { token } = (await response.json()) as { token: string };
    const withToken = (method: string, path: string, body?: unknown) =>
      app.request(`/api${path}`, {
        method,
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${token}`
        },
        body: body === undefined ? undefined : JSON.stringify(body)
      });
    expect((await withToken('GET', hooks)).status).toBe(403);
    expect(
      (
        await withToken('POST', hooks, {
          name: 'x',
          url: receiverUrl,
          topics: ['records']
        })
      ).status
    ).toBe(403);
    // The change feed itself is for systems, so a token reads it
    expect((await withToken('GET', '/workspaces/default/events')).status).toBe(200);
  });
});
