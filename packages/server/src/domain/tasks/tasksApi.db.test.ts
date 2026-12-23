import { randomUUID } from 'node:crypto';
import type { TaskAssignee, TaskDetail, TaskSummary } from '@hyllahq/api-types/tasksContract';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../app';
import { argon2PasswordHasher } from '../../auth/argon2PasswordHasher';
import { createAuthProvider } from '../../auth/authProviderRegistry';
import { createJwtTokenService } from '../../auth/jwtTokenService';
import { loadServerConfig } from '../../config';
import { createTestDatabase } from '../../db/contract-tests/createTestDatabase';
import type { DatabaseAdapter } from '../../db/database';
import { createAdminUser } from '../auth/createAdminUser';

const config = loadServerConfig({ JWT_SECRET: 'x'.repeat(32) });
const base = '/workspaces/default';
const tasks = `${base}/tasks`;
const password = 'correct horse';
const now = new Date();
type User = { id: string; cookie: string };
let db: DatabaseAdapter;
let app: ReturnType<typeof createApp>;
let admin: string;
let anna: User;
let bo: User;
let viewer: User;
let typeId: string;
let first: string;
let second: string;

const call = (method: string, path: string, body?: unknown, cookie = admin) =>
  app.request(`/api${path}`, {
    method,
    headers: { 'content-type': 'application/json', cookie },
    body: body === undefined ? undefined : JSON.stringify(body)
  });

const read = async <T>(response: Response) => {
  const body = await response.text();
  expect(response.ok, body).toBe(true);
  return JSON.parse(body) as T;
};

const login = async (username: string) => {
  const response = await call('POST', '/auth/login', { username, password }, '');
  expect(response.ok).toBe(true);
  return response.headers
    .getSetCookie()
    .map(cookie => cookie.split(';')[0])
    .join('; ');
};

const member = async (username: string, role: string): Promise<User> => {
  const user = await db.auth.createUser({
    id: randomUUID(),
    username,
    display_name: username,
    email: null,
    auth_provider: 'local',
    password_hash: await argon2PasswordHasher.hash(password),
    is_active: true,
    is_admin: false,
    created_at: now,
    updated_at: now
  });
  await db.workspaces.setMemberRoles('default', user.id, [role], now);
  return { id: user.id, cookie: await login(username) };
};

const newProduct = async () =>
  (await read<{ id: string }>(await call('POST', `${base}/entities`, { entity_type_id: typeId })))
    .id;

const selection = (ids = [first, second]) => ({ entity_type_id: typeId, ids });
const user = (user: User): TaskAssignee => ({ kind: 'user', id: user.id });
const role = (id: string): TaskAssignee => ({ kind: 'role', id });
const create = (assignee: TaskAssignee, cookie = admin, selected: object = selection()) =>
  call('POST', tasks, { selection: selected, assignee, title: 'Enrich descriptions' }, cookie);
const get = (id: string, cookie = admin) => call('GET', `${tasks}/${id}`, undefined, cookie);
const mark = (id: string, product: string, done: boolean, actor: User) =>
  call('PUT', `${tasks}/${id}/products/${product}`, { done }, actor.cookie);
const find = async (cookie: string, view = 'assigned') =>
  read<{ items: TaskSummary[]; total: number }>(
    await call('GET', `${tasks}?view=${view}`, undefined, cookie)
  );

beforeEach(async () => {
  db = await createTestDatabase();
  await createAdminUser(db, argon2PasswordHasher, { username: 'admin', password });
  app = createApp({
    db,
    config,
    passwordHasher: argon2PasswordHasher,
    authProvider: createAuthProvider('local', { db, passwordHasher: argon2PasswordHasher }),
    tokenService: createJwtTokenService(config.jwt)
  });
  admin = await login('admin');
  typeId = randomUUID();
  await db.entities.createEntityType({
    id: typeId,
    workspace_id: 'default',
    code: 'product',
    label: 'Product',
    plugin: null,
    sort_order: 0,
    created_at: now,
    updated_at: now
  });
  await db.entities.createFamily({
    id: randomUUID(),
    workspace_id: 'default',
    entity_type_id: typeId,
    code: 'default',
    label: 'Default',
    is_default: true,
    sort_order: 0,
    created_at: now,
    updated_at: now
  });
  first = await newProduct();
  second = await newProduct();
  anna = await member('anna', 'editor');
  bo = await member('bo', 'editor');
  viewer = await member('viewer', 'viewer');
});

afterEach(() => db.core.close());

describe('enrichment tasks', () => {
  it('assigns someone the search list cut off', async () => {
    const limited = await read<{ items: TaskAssignee[]; has_more: boolean }>(
      await call('POST', `${tasks}/assignees`, { selection: selection(), limit: 1 }, bo.cookie)
    );
    expect(limited.has_more).toBe(true);
    const cut = [anna, bo].find(person => person.id !== limited.items[0]?.id);
    expect((await create(user(cut ?? bo), bo.cookie)).status).toBe(201);
  });

  it('assigns a deduplicated checklist and keeps the creator and assignee in sync', async () => {
    const candidates = await read<{ total: number; items: TaskAssignee[] }>(
      await call(
        'POST',
        `${tasks}/assignees`,
        { selection: selection([first, second, first]) },
        bo.cookie
      )
    );
    expect(candidates.total).toBe(2);
    expect(candidates.items).toContainEqual({ ...user(anna), name: 'anna' });
    expect(candidates.items).not.toContainEqual({ ...user(viewer), name: 'viewer' });

    const search = async (body: object) =>
      read<{ items: (TaskAssignee & { name: string })[]; has_more: boolean }>(
        await call('POST', `${tasks}/assignees`, { selection: selection(), ...body }, bo.cookie)
      );
    expect((await search({ query: 'AN' })).items.map(item => item.name)).toEqual(['anna']);
    expect((await search({ query: 'viewer' })).items).toEqual([]);
    const limited = await search({ limit: 1 });
    expect(limited.items).toHaveLength(1);
    expect(limited.has_more).toBe(true);
    expect((await search({ query: 'bo', limit: 1 })).has_more).toBe(false);
    const created = await create(user(anna), bo.cookie, selection([first, second, first]));
    expect(created.status).toBe(201);
    const task = await read<TaskDetail>(created);
    expect(task).toMatchObject({ total: 2, done: 0, can_manage: true, can_work: false });
    expect((await find(anna.cookie)).items.map(item => item.id)).toEqual([task.id]);
    expect((await find(bo.cookie, 'created')).total).toBe(1);
    expect((await find(viewer.cookie)).total).toBe(0);
    expect((await get(task.id, viewer.cookie)).status).toBe(404);
    expect((await mark(task.id, first, true, bo)).status).toBe(403);
    const marked = await read<TaskDetail>(await mark(task.id, first, true, anna));
    expect(marked).toMatchObject({ total: 2, done: 1 });
    const item = marked.products.find(product => product.id === first);
    expect(item?.done_by?.id).toBe(anna.id);
    expect(await read<TaskDetail>(await mark(task.id, first, true, anna))).toEqual(marked);
    expect((await find(bo.cookie, 'created')).items[0]?.done).toBe(1);
    expect(await read<TaskDetail>(await mark(task.id, second, true, anna))).toMatchObject({
      status: 'completed',
      done: 2
    });
    expect(await read<TaskDetail>(await mark(task.id, second, false, anna))).toMatchObject({
      status: 'open',
      done: 1
    });
  });

  it('shares role progress, then reassigns and cancels without losing completed items', async () => {
    const third = await newProduct();
    const task = await read<TaskDetail>(
      await create(role('editor'), admin, selection([first, second, third]))
    );
    const results = await Promise.all([
      mark(task.id, first, true, anna),
      mark(task.id, second, true, bo)
    ]);
    expect(results.map(result => result.status)).toEqual([200, 200]);
    expect(await read<TaskDetail>(await get(task.id, bo.cookie))).toMatchObject({
      done: 2,
      total: 3
    });
    expect(await read(await call('POST', `${tasks}/assignees`, { id: task.id }))).toMatchObject({
      total: 3
    });
    expect(
      await read(
        await call('PATCH', `${tasks}/${task.id}`, { action: 'reassign', assignee: user(anna) })
      )
    ).toMatchObject({ done: 2, assignee: user(anna) });
    expect((await get(task.id, bo.cookie)).status).toBe(404);
    expect(
      await read(await call('PATCH', `${tasks}/${task.id}`, { action: 'cancel' }))
    ).toMatchObject({ done: 2, status: 'cancelled' });
    expect((await mark(task.id, third, true, anna)).status).toBe(409);
  });

  it('freezes filter matches and drops deleted products without adding new ones', async () => {
    const task = await read<TaskDetail>(
      await create(user(anna), admin, { entity_type_id: typeId, filter: {} })
    );
    const later = await newProduct();
    expect((await mark(task.id, later, true, anna)).status).toBe(404);
    await db.entities.deleteEntity('default', first);
    expect(await read<TaskDetail>(await get(task.id))).toMatchObject({
      total: 1,
      products: [{ id: second }]
    });
    await db.entities.deleteEntity('default', second);
    expect(await read<TaskDetail>(await get(task.id))).toMatchObject({ status: 'empty', total: 0 });
  });

  it('enforces live catalog grants, workspace boundaries, and all-or-nothing selection', async () => {
    await db.workspaces.createWorkspace({ id: 'other', name: 'Other', created_at: now });
    const task = await read<TaskDetail>(await create(user(anna)));
    expect((await call('GET', `/workspaces/other/tasks/${task.id}`)).status).toBe(404);
    await read(await call('POST', `${base}/catalogs`, { code: 'own', label: 'Own' }));
    await db.catalogs.addToCatalog('default', first, 'own', now);
    await db.workspaces.setMemberGrants(
      'default',
      anna.id,
      [{ role_id: 'editor', catalogs: ['own'], locales: [], attribute_groups: [] }],
      now
    );
    expect((await get(task.id, anna.cookie)).status).toBe(404);
    expect((await find(anna.cookie)).total).toBe(0);
    expect((await create(user(anna))).status).toBe(400);
    expect((await create(user(viewer))).status).toBe(400);
    expect((await create(user(bo), anna.cookie)).status).toBe(404);
    expect((await create(user(anna), anna.cookie, selection([first]))).status).toBe(201);
    expect((await create(user(bo), admin, selection([first, 'unknown']))).status).toBe(404);
    expect((await find(admin, 'all')).total).toBe(2);
  });
});
