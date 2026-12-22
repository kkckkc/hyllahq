import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../app';
import { argon2PasswordHasher } from '../../auth/argon2PasswordHasher';
import { createAuthProvider } from '../../auth/authProviderRegistry';
import { createJwtTokenService } from '../../auth/jwtTokenService';
import { loadServerConfig } from '../../config';
import type { DatabaseAdapter } from '../../db/database';
import { createTestDatabase } from '../../db/contract-tests/createTestDatabase';
import { createAdminUser } from '../auth/createAdminUser';
import { checkViewWatches } from './viewWatchJob';

const config = loadServerConfig({ JWT_SECRET: 'x'.repeat(32) });
const password = 'correct horse';
const base = '/workspaces/default';
const now = new Date();

let db: DatabaseAdapter;
let app: ReturnType<typeof createApp>;
let admin: string;
let anna: string;
let bo: string;
let boId: string;
let typeId: string;

type View = { id: string; name: string; owned: boolean; watching: boolean; owner_name: string };
type Inbox = { items: { kind: string; title: string; view_id: string | null }[] };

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

const call = (method: string, path: string, cookie: string, body?: unknown) =>
  app.request(`/api${path}`, {
    method,
    headers: { 'content-type': 'application/json', cookie },
    body: body === undefined ? undefined : JSON.stringify(body)
  });

const ok = async <T>(method: string, path: string, cookie: string, body?: unknown) => {
  const response = await call(method, path, cookie, body);
  expect([200, 201]).toContain(response.status);
  return (await response.json()) as T;
};

const member = async (username: string) => {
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
    [{ role_id: 'viewer', catalogs: [], locales: [], attribute_groups: [] }],
    now
  );
  return user.id;
};

const record = async (id: string) =>
  (
    await ok<{ results: { id: string }[] }>('POST', `${base}/records/bulk`, admin, {
      records: [
        {
          match: { identifier: { system: 'erp', id } },
          create: { entity_type_id: typeId },
          values: []
        }
      ]
    })
  ).results[0]!.id;

const setStatus = async (id: string, status: string) => {
  const entity = (await db.entities.getEntity('default', id))!;
  await db.entities.updateEntity({ ...entity, status: status as never, updated_at: new Date() });
};

const save = (cookie: string, extra: Record<string, unknown> = {}) =>
  ok<View>('POST', `${base}/saved-views`, cookie, {
    name: 'Drafts',
    entity_type_id: typeId,
    query: { status: 'draft' },
    ...extra
  });

const views = (cookie: string) => ok<View[]>('GET', `${base}/saved-views`, cookie);
const inbox = (cookie: string) => ok<Inbox>('GET', `${base}/notifications`, cookie);

beforeEach(async () => {
  db = await createTestDatabase();
  await createAdminUser(db, argon2PasswordHasher, { username: 'admin', password });
  app = createApp({
    passwordHasher: argon2PasswordHasher,
    db,
    config,
    authProvider: createAuthProvider('local', { db, passwordHasher: argon2PasswordHasher }),
    tokenService: createJwtTokenService(config.jwt)
  });
  admin = await login('admin');
  await member('anna');
  boId = await member('bo');
  anna = await login('anna');
  bo = await login('bo');
  typeId = (
    await ok<{ id: string }>('POST', `${base}/entity-types`, admin, {
      code: 'product',
      label: 'Product',
      base_group_ids: [],
      identifier_types: [
        { code: 'erp', label: 'ERP', format: 'text' },
        { code: 'gtin', label: 'GTIN', format: 'text' }
      ]
    })
  ).id;
});

afterEach(() => db.core.close());

describe('saved views', () => {
  it('are private until shared, and only their owner changes them', async () => {
    const view = await save(anna);
    const path = `${base}/saved-views/${view.id}`;
    expect(view).toMatchObject({ owned: true, watching: false, owner_name: 'anna' });
    expect(await views(bo)).toEqual([]);
    expect((await call('GET', path, bo)).status).toBe(404);
    // Administrators see no more of private views than others
    expect((await call('GET', path, admin)).status).toBe(404);

    await ok('PATCH', path, anna, { visibility: 'workspace' });
    expect(await views(bo)).toMatchObject([{ id: view.id, owned: false }]);
    expect((await call('PATCH', path, bo, { name: 'Mine now' })).status).toBe(403);
    expect((await call('PATCH', path, admin, { name: 'Mine now' })).status).toBe(403);
    expect((await call('DELETE', path, bo)).status).toBe(403);
    expect((await call('DELETE', path, admin)).status).toBe(200);
    expect(await views(anna)).toEqual([]);
  });

  it('need a record type that exists', async () => {
    const response = await call('POST', `${base}/saved-views`, anna, {
      name: 'Nothing',
      entity_type_id: 'gone',
      query: {}
    });
    expect(response.status).toBe(404);
  });

  it('cannot be used with an API token', async () => {
    const { token } = await ok<{ token: string }>('POST', '/auth/tokens', admin, {
      name: 'script',
      workspace: 'default',
      capabilities: ['workspace.view', 'data.view']
    });
    const response = await app.request(`/api${base}/saved-views`, {
      headers: { authorization: `Bearer ${token}` }
    });
    expect(response.status).toBe(403);
  });
});

describe('watching a view', () => {
  it('tells the watcher once when records enter or leave it', async () => {
    const first = await record('A');
    const view = await save(anna, { visibility: 'workspace', name: 'Open work' });
    await ok('PUT', `${base}/saved-views/${view.id}/watch`, bo);
    expect(await views(bo)).toMatchObject([{ watching: true }]);

    // What matched when watching began is not news
    expect(await checkViewWatches(db)).toEqual({ notified: 0, failed: 0 });

    await record('B');
    await record('C');
    await setStatus(first, 'active');
    expect(await checkViewWatches(db)).toEqual({ notified: 1, failed: 0 });
    expect(await checkViewWatches(db)).toEqual({ notified: 0, failed: 0 });
    expect((await inbox(bo)).items).toMatchObject([
      { kind: 'view.changed', view_id: view.id, title: '“Open work”: 2 added, 1 removed, now 2' }
    ]);
    expect((await inbox(anna)).items).toEqual([]);
  });

  it('starts over without a notification when the filters are changed', async () => {
    await record('A');
    const view = await save(anna);
    const path = `${base}/saved-views/${view.id}`;
    await ok('PUT', `${path}/watch`, anna);
    await ok('PATCH', path, anna, { query: { status: 'active' } });
    expect(await checkViewWatches(db)).toEqual({ notified: 0, failed: 0 });
    expect((await inbox(anna)).items).toEqual([]);
  });

  it('stops for others when the view is made private', async () => {
    const view = await save(anna, { visibility: 'workspace' });
    await ok('PUT', `${base}/saved-views/${view.id}/watch`, bo);
    await ok('PATCH', `${base}/saved-views/${view.id}`, anna, { visibility: 'private' });
    expect(await db.savedViews.listWatches()).toEqual([]);
  });

  it('says nothing to someone who has left the workspace', async () => {
    const view = await save(anna, { visibility: 'workspace' });
    await ok('PUT', `${base}/saved-views/${view.id}/watch`, bo);
    await db.workspaces.setMemberGrants('default', boId, [], now);
    await record('A');
    expect(await checkViewWatches(db)).toEqual({ notified: 0, failed: 0 });
  });
});
