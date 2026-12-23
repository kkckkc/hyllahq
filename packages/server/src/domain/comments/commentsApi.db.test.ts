import { randomUUID } from 'node:crypto';
import type { CommentThread } from '@hyllahq/api-types/commentsContract';
import type { MergePreview } from '@hyllahq/api-types/entitiesContract';
import type { Notification } from '@hyllahq/api-types/notificationsContract';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../app';
import { argon2PasswordHasher } from '../../auth/argon2PasswordHasher';
import { createAuthProvider } from '../../auth/authProviderRegistry';
import { createJwtTokenService } from '../../auth/jwtTokenService';
import { loadServerConfig } from '../../config';
import type { DatabaseAdapter } from '../../db/database';
import { createTestDatabase } from '../../db/contract-tests/createTestDatabase';
import { createAdminUser } from '../auth/createAdminUser';

const config = loadServerConfig({ JWT_SECRET: 'x'.repeat(32) });
const password = 'correct horse';
const base = '/workspaces/default';
const now = new Date();

let db: DatabaseAdapter;
let app: ReturnType<typeof createApp>;
let typeId: string;
let familyId: string;
let record: string;
let nameId: string;
let weightId: string;
let techGroup: string;

type User = { id: string; cookie: string };
let admin: string;
let anna: User;
let bo: User;
let viewer: User;

const call = (method: string, path: string, body?: unknown, cookie = admin) =>
  app.request(`/api${path}`, {
    method,
    headers: { 'content-type': 'application/json', cookie },
    body: body === undefined ? undefined : JSON.stringify(body)
  });

const ok = async <T>(method: string, path: string, body?: unknown, cookie = admin) => {
  const response = await call(method, path, body, cookie);
  expect(response.status, `${method} ${path}`).toBeLessThan(300);
  return (await response.json()) as T;
};

const login = async (username: string) => {
  const response = await app.request('/api/auth/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ username, password })
  });
  return response.headers
    .getSetCookie()
    .map(cookie => cookie.split(';')[0])
    .join('; ');
};

const createUser = async (username: string, role: string): Promise<User> => {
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
  await db.workspaces.setMemberRoles('default', user.id, [role], now);
  return { id: user.id, cookie: await login(username) };
};

/** Limits a user's editor role to some catalogs, locales or attribute groups. */
const limit = (
  user: User,
  limits: { catalogs?: string[]; locales?: string[]; attribute_groups?: string[] }
) =>
  db.workspaces.setMemberGrants(
    'default',
    user.id,
    [{ role_id: 'editor', catalogs: [], locales: [], attribute_groups: [], ...limits }],
    now
  );

const newRecord = async () => {
  const id = randomUUID();
  await db.entities.createEntity({
    id,
    workspace_id: 'default',
    entity_type_id: typeId,
    family_id: familyId,
    parent_id: null,
    variant_definition_id: null,
    axis_key: null,
    status: 'draft',
    created_at: now,
    updated_at: now
  });
  return id;
};

const threadsPath = (id = record) => `${base}/entities/${id}/comment-threads`;

const start = (user: User, body: Record<string, unknown> = {}, id = record) =>
  call('POST', threadsPath(id), { body: 'Is this right?', ...body }, user.cookie);

const started = async (user: User, body: Record<string, unknown> = {}, id = record) => {
  const response = await start(user, body, id);
  expect(response.status).toBe(201);
  return (await response.json()) as CommentThread;
};

const onName = () => ({ attribute_id: nameId, locale: 'sv' });

const reply = (user: User, thread: string, body = 'Yes', mentions: string[] = []) =>
  call('POST', `${base}/comment-threads/${thread}/comments`, { body, mentions }, user.cookie);

const read = (user: User, thread: string) =>
  call('GET', `${base}/comment-threads/${thread}`, undefined, user.cookie);

const listed = async (user: User) =>
  (await ok<CommentThread[]>('GET', threadsPath(), undefined, user.cookie)).map(t => t.id);

const inbox = async (user: User) =>
  (await ok<{ items: Notification[] }>('GET', `${base}/notifications`, undefined, user.cookie))
    .items;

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
  for (const code of ['en', 'sv']) {
    await db.locales.createLocale({
      workspace_id: 'default',
      code,
      label: code,
      fallback_code: null,
      enabled: true,
      created_at: now
    });
  }
  typeId = randomUUID();
  familyId = randomUUID();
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
    id: familyId,
    workspace_id: 'default',
    entity_type_id: typeId,
    code: 'default',
    label: 'Default',
    is_default: true,
    sort_order: 0,
    created_at: now,
    updated_at: now
  });
  const group = async (code: string) => {
    const id = randomUUID();
    await db.attributes.createGroup({
      id,
      workspace_id: 'default',
      code,
      label: code,
      scope_kind: 'global',
      scope_id: null,
      sort_order: 0,
      sources: null,
      created_at: now,
      updated_at: now
    });
    return id;
  };
  const marketing = await group('marketing');
  techGroup = await group('tech');
  await db.entities.setEntityTypeGroups('default', typeId, [marketing, techGroup]);
  const attribute = async (body: Record<string, unknown>) =>
    (await ok<{ id: string }>('POST', `${base}/attributes`, { config: {}, ...body })).id;
  nameId = await attribute({
    code: 'name',
    label: 'Name',
    type: 'text',
    localizable: true,
    group_ids: [marketing]
  });
  weightId = await attribute({
    code: 'weight',
    label: 'Weight',
    type: 'text',
    group_ids: [techGroup]
  });
  record = await newRecord();
  anna = await createUser('anna', 'editor');
  bo = await createUser('bo', 'editor');
  viewer = await createUser('viewer', 'viewer');
});

afterEach(() => db.core.close());

describe('comment threads', () => {
  it('starts, replies to, resolves and reopens a thread', async () => {
    const thread = await started(anna, onName());
    expect(thread).toMatchObject({
      attribute_id: nameId,
      locale: 'sv',
      channel: '*',
      resolved_at: null,
      comments: [{ body: 'Is this right?', author: { id: anna.id, name: 'anna' } }]
    });

    const resolved = await ok<CommentThread>(
      'POST',
      `${base}/comment-threads/${thread.id}/resolve`,
      { resolved: true },
      bo.cookie
    );
    expect(resolved.resolved_by).toMatchObject({ id: bo.id });

    const replied = (await (await reply(viewer, thread.id)).json()) as CommentThread;
    expect(replied.resolved_at).toBeNull();
    expect(replied.comments.map(c => c.body)).toEqual(['Is this right?', 'Yes']);
    expect(await listed(anna)).toEqual([thread.id]);

    const detail = await ok('GET', `${base}/comment-threads/${thread.id}`, undefined, bo.cookie);
    expect(detail).toMatchObject({ entity_type_id: typeId, record_title: record });
  });

  it('keeps the value a thread was started about and tells when it changed', async () => {
    const valuePath = `${base}/entities/${record}/values/${nameId}/sv/*/*`;
    await ok('PUT', valuePath, { value: 'Stol' }, anna.cookie);
    const thread = await started(anna, onName());
    expect(thread.value_when_commented).toEqual({ value: 'Stol', source: 'ui' });
    expect(thread.current_value).toMatchObject({ value: 'Stol', changed: false, changed_by: null });

    await ok('PUT', valuePath, { value: 'Fåtölj' }, bo.cookie);
    const [changed] = await ok<CommentThread[]>('GET', threadsPath(), undefined, anna.cookie);
    expect(changed!.value_when_commented).toEqual({ value: 'Stol', source: 'ui' });
    expect(changed!.current_value).toMatchObject({
      value: 'Fåtölj',
      source: 'ui',
      changed: true,
      changed_by: { id: bo.id }
    });
    expect(changed!.current_value?.changed_at).not.toBeNull();

    // Changing it back is not a change
    await ok('PUT', valuePath, { value: 'Stol' }, bo.cookie);
    const [back] = await ok<CommentThread[]>('GET', threadsPath(), undefined, anna.cookie);
    expect(back!.current_value?.changed).toBe(false);
  });

  it('tells where a value sits in the variant tree and how far it reaches', async () => {
    const attribute = async (code: string) =>
      (
        await ok<{ id: string }>('POST', `${base}/attributes`, {
          code,
          label: code,
          type: 'text',
          config: {},
          group_ids: [techGroup]
        })
      ).id;
    const [colour, note, size] = [
      await attribute('colour'),
      await attribute('colour_note'),
      await attribute('size')
    ] as [string, string, string];
    const definition = await ok<{ id: string }>(
      'POST',
      `${base}/families/${familyId}/variant-definitions`,
      {
        code: 'colour_size',
        label: 'Colour and size',
        levels: [
          { axes: [colour], attributes: [note] },
          { axes: [size], attributes: [] }
        ]
      }
    );
    const entity = async (body: Record<string, unknown>) =>
      (await ok<{ id: string }>('POST', `${base}/entities`, { entity_type_id: typeId, ...body }))
        .id;
    const root = await entity({ variant_definition_id: definition.id });
    const red = await entity({ parent_id: root, axis_values: { [colour]: 'Red' } });
    const blue = await entity({ parent_id: root, axis_values: { [colour]: 'Blue' } });
    const redM = await entity({ parent_id: red, axis_values: { [size]: 'M' } });
    await entity({ parent_id: red, axis_values: { [size]: 'L' } });
    await entity({ parent_id: blue, axis_values: { [size]: 'M' } });

    await ok('PUT', `${base}/entities/${red}/values/${note}/*/*/*`, { value: 'Bright' });
    const thread = await started(anna, { attribute_id: note }, redM);
    // Set on the colour, taken by the red variants only
    expect(thread.current_value?.sits).toEqual({ levels: ['colour', 'size'], level: 1, reach: 2 });

    await ok('PUT', `${base}/entities/${root}/values/${nameId}/sv/*/*`, { value: 'Jacka' });
    const onModel = await started(anna, onName(), redM);
    expect(onModel.current_value?.sits).toEqual({ levels: ['colour', 'size'], level: 0, reach: 3 });

    // A record outside a variant tree has no place in one
    await ok('PUT', `${base}/entities/${record}/values/${nameId}/sv/*/*`, { value: 'Stol' });
    expect((await started(anna, onName())).current_value?.sits).toBeNull();
  });

  it('lists the threads of the variants below a record, and only those the reader can see', async () => {
    const colour = (
      await ok<{ id: string }>('POST', `${base}/attributes`, {
        code: 'colour',
        label: 'colour',
        type: 'text',
        config: {},
        group_ids: [techGroup]
      })
    ).id;
    const definition = await ok<{ id: string }>(
      'POST',
      `${base}/families/${familyId}/variant-definitions`,
      { code: 'by_colour', label: 'By colour', levels: [{ axes: [colour], attributes: [] }] }
    );
    const entity = async (body: Record<string, unknown>) =>
      (await ok<{ id: string }>('POST', `${base}/entities`, { entity_type_id: typeId, ...body }))
        .id;
    const root = await entity({ variant_definition_id: definition.id });
    const red = await entity({ parent_id: root, axis_values: { [colour]: 'Red' } });
    await ok('PUT', `${base}/entities/${root}/values/${nameId}/sv/*/*`, { value: 'Jacka' });

    const onModel = await started(anna, {}, root);
    const onVariant = await started(anna, {}, red);
    const fieldOnVariant = await started(anna, onName(), red);
    // The value is inherited from the model
    expect(fieldOnVariant.value_when_commented?.value).toBe('Jacka');

    const idsOf = async (id: string, user = anna) =>
      (await ok<CommentThread[]>('GET', threadsPath(id), undefined, user.cookie)).map(t => t.id);
    expect(await idsOf(root)).toEqual([onModel.id, onVariant.id, fieldOnVariant.id]);
    expect(await idsOf(red)).toEqual([onVariant.id, fieldOnVariant.id]);

    await limit(bo, { locales: ['en'] });
    expect(await idsOf(root, bo)).toEqual([onModel.id, onVariant.id]);
  });

  it('keeps no value for a thread on a record or on a field without one', async () => {
    const onRecord = await started(anna);
    expect(onRecord.value_when_commented).toBeNull();
    expect(onRecord.current_value).toBeNull();

    const empty = await started(anna, onName());
    expect(empty.value_when_commented).toBeNull();
    await ok('PUT', `${base}/entities/${record}/values/${nameId}/sv/*/*`, { value: 'Stol' });
    const [, now] = await ok<CommentThread[]>('GET', threadsPath(), undefined, anna.cookie);
    expect(now!.current_value).toMatchObject({ value: 'Stol', changed: true });
  });

  it('refuses a place that the value does not have', async () => {
    expect((await start(anna, { locale: 'sv' })).status).toBe(400);
    expect((await start(anna, { attribute_id: nameId })).status).toBe(400);
    expect((await start(anna, { attribute_id: weightId, locale: 'sv' })).status).toBe(400);
    expect((await start(anna, { attribute_id: nameId, locale: 'de' })).status).toBe(400);
    expect((await start(anna, { body: '  ' })).status).toBe(400);
  });

  it('is not available to API tokens', async () => {
    const { token } = await ok<{ token: string }>(
      'POST',
      '/auth/tokens',
      { name: 'Integration', workspace: 'default', capabilities: ['workspace.view', 'data.view'] },
      anna.cookie
    );
    const response = await app.request(`/api${threadsPath()}`, {
      headers: { authorization: `Bearer ${token}` }
    });
    expect(response.status).toBe(403);
  });

  it('hides threads on a locale or attribute group out of reach', async () => {
    const swedish = await started(anna, onName());
    const weight = await started(anna, { attribute_id: weightId });
    const onRecord = await started(anna);

    await limit(bo, { locales: ['en'] });
    expect(await listed(bo)).toEqual([weight.id, onRecord.id]);
    expect((await read(bo, swedish.id)).status).toBe(404);
    expect((await reply(bo, swedish.id)).status).toBe(404);
    expect((await start(bo, onName())).status).toBe(403);
    expect((await start(anna, { ...onName(), mentions: [bo.id] })).status).toBe(400);

    const groups = await db.attributes.listGroups('default');
    await limit(bo, {
      attribute_groups: groups.filter(g => g.id !== techGroup).map(g => g.id)
    });
    expect(await listed(bo)).toEqual([swedish.id, onRecord.id]);
    expect((await read(bo, weight.id)).status).toBe(404);
  });

  it('hides the threads of a record in no catalog the user can see', async () => {
    const thread = await started(anna);
    await db.catalogs.createCatalog({
      workspace_id: 'default',
      code: 'norway',
      label: 'Norway',
      created_at: now
    });
    await limit(bo, { catalogs: ['norway'] });
    expect((await call('GET', threadsPath(), undefined, bo.cookie)).status).toBe(404);
    expect((await read(bo, thread.id)).status).toBe(404);
    expect((await start(anna, { mentions: [bo.id] })).status).toBe(400);
  });

  it('offers to mention those who can see the value', async () => {
    await limit(bo, { locales: ['en'] });
    const names = async (locale: string) =>
      (
        await ok<{ name: string }[]>(
          'GET',
          `${base}/entities/${record}/mentionable?attribute_id=${nameId}&locale=${locale}`,
          undefined,
          anna.cookie
        )
      ).map(person => person.name);
    expect(await names('sv')).toEqual(['admin', 'viewer']);
    expect(await names('en')).toEqual(['admin', 'bo', 'viewer']);
  });
});

describe('comment notifications', () => {
  it('tells the mentioned, then those who wrote before, and never the author', async () => {
    const thread = await started(anna, { ...onName(), mentions: [bo.id, anna.id] });
    expect(await inbox(anna)).toEqual([]);
    expect(await inbox(viewer)).toEqual([]);
    expect(await inbox(bo)).toMatchObject([
      {
        kind: 'comment.mention',
        comment_thread_id: thread.id,
        title: `anna mentioned you on ${record}`,
        body: 'Is this right?'
      }
    ]);

    await reply(viewer, thread.id);
    expect(await inbox(anna)).toMatchObject([
      { kind: 'comment.reply', title: `viewer replied about ${record}` }
    ]);
    // Being mentioned follows the thread
    expect((await inbox(bo)).map(n => n.kind).toSorted()).toEqual([
      'comment.mention',
      'comment.reply'
    ]);

    await reply(bo, thread.id, 'Agreed', [anna.id]);
    expect((await inbox(anna)).map(n => n.kind)).toEqual(['comment.mention', 'comment.reply']);
    expect((await inbox(viewer)).map(n => n.kind)).toEqual(['comment.reply']);
  });

  it('stops quoting a thread the reader can no longer see', async () => {
    await started(anna, { ...onName(), mentions: [bo.id] });
    await limit(bo, { locales: ['en'] });
    const [hidden] = await inbox(bo);
    expect(hidden).toMatchObject({ body: '', comment_thread_id: null });
    expect(hidden!.title).not.toContain('anna');
  });
});

describe('following comment threads', () => {
  const follow = (user: User, thread: string, following: boolean) =>
    ok<CommentThread>(
      'POST',
      `${base}/comment-threads/${thread}/follow`,
      { following },
      user.cookie
    );
  const setLevel = (user: User, level: string, id = record) =>
    ok('PUT', `${base}/entities/${id}/comment-notifications`, { level }, user.cookie);

  it('is followed by those who write in a thread or are mentioned in it', async () => {
    const thread = await started(anna, { mentions: [bo.id] });
    expect(thread.followers.map(person => person.id).toSorted()).toEqual(
      [anna.id, bo.id].toSorted()
    );
    expect(thread.following).toBe(true);
    await reply(viewer, thread.id);
    const [shown] = await ok<CommentThread[]>('GET', threadsPath(), undefined, viewer.cookie);
    expect(shown!.followers).toHaveLength(3);
    expect(shown!.following).toBe(true);
  });

  it('can be followed and unfollowed, and an unfollow outlasts a reply but not a mention', async () => {
    const thread = await started(anna);
    expect((await follow(bo, thread.id, true)).following).toBe(true);
    expect((await follow(bo, thread.id, false)).followers.map(person => person.id)).toEqual([
      anna.id
    ]);

    await reply(anna, thread.id, 'Again');
    await reply(bo, thread.id, 'I am out of this');
    expect(((await (await read(bo, thread.id)).json()) as CommentThread).following).toBe(false);
    expect(await inbox(bo)).toEqual([]);

    await reply(anna, thread.id, 'Bo?', [bo.id]);
    expect((await inbox(bo)).map(n => n.kind)).toEqual(['comment.mention']);
  });

  it('tells followers of replies, but not those who unfollowed', async () => {
    const thread = await started(anna);
    await follow(bo, thread.id, true);
    await reply(anna, thread.id, 'More');
    expect((await inbox(bo)).map(n => n.kind)).toEqual(['comment.reply']);
    await follow(bo, thread.id, false);
    await reply(anna, thread.id, 'Even more');
    expect(await inbox(bo)).toHaveLength(1);
  });

  it('respects what each person chose for the record', async () => {
    const thread = await started(anna, { mentions: [bo.id, viewer.id] });
    expect(
      await ok('GET', `${base}/entities/${record}/comment-notifications`, undefined, bo.cookie)
    ).toEqual({ level: 'all' });
    await setLevel(bo, 'mentions');
    await setLevel(viewer, 'nothing');
    expect(
      await ok('GET', `${base}/entities/${record}/comment-notifications`, undefined, bo.cookie)
    ).toEqual({ level: 'mentions' });

    const before = [(await inbox(bo)).length, (await inbox(viewer)).length];
    await reply(anna, thread.id, 'A plain reply');
    expect([(await inbox(bo)).length, (await inbox(viewer)).length]).toEqual(before);

    await reply(anna, thread.id, 'Both of you', [bo.id, viewer.id]);
    expect((await inbox(bo)).length).toBe(before[0]! + 1);
    expect((await inbox(viewer)).length).toBe(before[1]);
  });

  it('keeps the choice per record and per person', async () => {
    const other = await newRecord();
    await setLevel(bo, 'nothing');
    await started(anna, { mentions: [bo.id] });
    expect(await inbox(bo)).toEqual([]);
    await started(anna, { mentions: [bo.id] }, other);
    expect(await inbox(bo)).toHaveLength(1);
  });

  it('does not list a follower who can no longer see the thread', async () => {
    const thread = await started(anna, { ...onName(), mentions: [bo.id] });
    await limit(bo, { locales: ['en'] });
    const [shown] = await ok<CommentThread[]>('GET', threadsPath(), undefined, anna.cookie);
    expect(shown!.id).toBe(thread.id);
    expect(shown!.followers.map(person => person.id)).toEqual([anna.id]);
    expect(
      (
        await call(
          'POST',
          `${base}/comment-threads/${thread.id}/follow`,
          { following: true },
          bo.cookie
        )
      ).status
    ).toBe(404);
  });
});

describe('comment threads and their records', () => {
  it('moves threads to the record that survives a merge', async () => {
    const survivor = await newRecord();
    const thread = await started(anna);
    const { revision } = await ok<MergePreview>(
      'POST',
      `${base}/entities/${record}/merge-preview`,
      { into: survivor }
    );
    await ok('POST', `${base}/entities/${record}/merge`, {
      into: survivor,
      revision,
      choices: {}
    });
    expect(await (await read(anna, thread.id)).json()).toMatchObject({ entity_id: survivor });
    expect((await start(anna)).status).toBe(409);
  });

  it('drops the threads of a deleted record', async () => {
    const thread = await started(anna);
    expect((await call('DELETE', `${base}/entities/${record}`)).status).toBeLessThan(300);
    expect((await read(anna, thread.id)).status).toBe(404);
  });
});
