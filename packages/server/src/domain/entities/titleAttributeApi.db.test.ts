import { randomUUID } from 'node:crypto';
import type { QuickSearchItem } from '@hyllahq/api-types/entitiesContract';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../app';
import { argon2PasswordHasher } from '../../auth/argon2PasswordHasher';
import { createAuthProvider } from '../../auth/authProviderRegistry';
import { createJwtTokenService } from '../../auth/jwtTokenService';
import { loadServerConfig } from '../../config';
import { createTestDatabase } from '../../db/contract-tests/createTestDatabase';
import type { DatabaseAdapter } from '../../db/database';
import { createAdminUser } from '../auth/createAdminUser';
import { createEntityTypeWithDefaultFamily } from './entityTypeService';

const config = loadServerConfig({ JWT_SECRET: 'x'.repeat(32) });
const password = 'correct horse';
const base = '/workspaces/default';

let db: DatabaseAdapter;
let app: ReturnType<typeof createApp>;
let admin: string;
let groups: Record<'open' | 'closed', string>;
let type: { id: string; default_family_id: string };
let name: string;
let sku: string;
let model: string;
let chair: string;

const call = (method: string, path: string, body?: unknown, cookie = admin) =>
  app.request(`/api${path}`, {
    method,
    headers: { 'content-type': 'application/json', cookie },
    body: body === undefined ? undefined : JSON.stringify(body)
  });

const send = async <T = { id: string }>(method: string, path: string, body?: unknown) => {
  const response = await call(method, path, body);
  expect([200, 201], `${method} ${path} ${await response.clone().text()}`).toContain(
    response.status
  );
  return (await response.json()) as T;
};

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

const userWith = async (
  username: string,
  grant: { catalogs?: string[]; locales?: string[]; attribute_groups?: string[] }
) => {
  const now = new Date();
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
    [{ role_id: 'viewer', catalogs: [], locales: [], attribute_groups: [], ...grant }],
    now
  );
  return login(username);
};

const put = (entity: string, attribute: string, value: unknown, locale = '*') =>
  send('PUT', `${base}/entities/${entity}/values/${attribute}/${locale}/*/*`, { value });

const quickSearch = async (q: string, cookie = admin, limit?: number) => {
  const query = new URLSearchParams({ q, ...(limit ? { limit: String(limit) } : {}) });
  const response = await call('GET', `${base}/search?${query}`, undefined, cookie);
  expect(response.status, await response.clone().text()).toBe(200);
  return (await response.json()) as { items: QuickSearchItem[]; more: boolean };
};

const setTitle = (title_attribute_id: string | null, id = type.id, cookie = admin) =>
  call('PUT', `${base}/entity-types/${id}/title-attribute`, { title_attribute_id }, cookie);

const choose = async (attribute: string | null) =>
  expect((await setTitle(attribute)).status).toBe(200);

const get = async <T>(path: string, cookie = admin) => {
  const response = await call('GET', path, undefined, cookie);
  expect(response.status).toBe(200);
  return (await response.json()) as T;
};

const list = (cookie = admin) =>
  get<{ columns: { label: string }[]; items: { entity: { id: string }; title: string }[] }>(
    `${base}/entities/search?entity_type_id=${type.id}`,
    cookie
  );

const treeTitles = async (cookie = admin) =>
  (
    await get<{ items: { title: string | null }[] }>(`${base}/entities/${chair}/tree`, cookie)
  ).items.map(({ title }) => title);

/** The title that `readTitles` gives, as a change request shows it. */
const requestTitle = async () =>
  (
    await send<{ entity: { title: string } }>('POST', `${base}/change-requests`, {
      entity_id: chair,
      title: 'Rename',
      items: [{ attribute_id: name, locale: '*', channel: '*', value: 'Elm chair' }]
    })
  ).entity.title;

const attribute = async (code: string, extra: Record<string, unknown> = {}) =>
  (
    await send('POST', `${base}/attributes`, {
      code,
      label: code,
      type: 'text',
      group_ids: [groups.open],
      config: {},
      ...extra
    })
  ).id;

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
  await send('POST', `${base}/locales`, { code: 'en', label: 'English' });
  const group = async (code: string) =>
    (await send('POST', `${base}/attribute-groups`, { code, label: code })).id;
  groups = { open: await group('open'), closed: await group('closed') };
  type = await send('POST', `${base}/entity-types`, {
    code: 'furniture',
    label: 'Furniture',
    base_group_ids: [groups.open, groups.closed]
  });
  name = await attribute('name', { key_attribute: true });
  sku = await attribute('sku', { key_attribute: true });
  model = await attribute('model', { group_ids: [groups.closed], localizable: true });
  chair = (await send('POST', `${base}/entities`, { entity_type_id: type.id })).id;
  await put(chair, name, 'Oak chair');
  await put(chair, sku, 'CH-1042');
  await put(chair, model, 'Windsor', 'en');
});

afterEach(() => db.core.close());

describe('title attribute', () => {
  it('names records everywhere, and is not repeated as a column', async () => {
    const maker = await send('POST', `${base}/entity-types`, {
      code: 'room',
      label: 'Room',
      base_group_ids: [groups.open]
    });
    const seat = await attribute('seat', {
      type: 'entity_reference',
      config: { entity_types: ['furniture'] }
    });
    const room = await send('POST', `${base}/entities`, { entity_type_id: maker.id });
    await put(room.id, seat, chair);
    const facetLabel = async () =>
      (
        await get<{ facets: Record<string, { label?: string }[]> }>(
          `${base}/entities/facets?entity_type_id=${maker.id}&facet_ids=${seat}`
        )
      ).facets[seat]?.[0]?.label;
    const everywhere = async () => [
      (await list()).items[0]!.title,
      ...(await treeTitles()),
      (await quickSearch('oak')).items[0]!.title,
      await facetLabel(),
      await requestTitle()
    ];

    expect(await everywhere()).toEqual(Array(5).fill('Oak chair'));
    expect((await list()).columns).toMatchObject([{ label: 'sku' }]);

    await choose(model);
    expect(await get(`${base}/entity-types/${type.id}`)).toMatchObject({
      title_attribute_id: model
    });
    expect(await get(`${base}/entity-types`)).toContainEqual(
      expect.objectContaining({ id: type.id, title_attribute_id: model })
    );
    expect(await everywhere()).toEqual(Array(5).fill('Windsor'));
    expect((await list()).columns).toMatchObject([{ label: 'name' }, { label: 'sku' }]);

    await choose(sku);
    expect(await everywhere()).toEqual(Array(5).fill('CH-1042'));
    expect((await list()).columns).toMatchObject([{ label: 'name' }]);

    await choose(null);
    expect(await everywhere()).toEqual(Array(5).fill('Oak chair'));
  });

  it('falls back when the record has no value or the user may not read it', async () => {
    await choose(model);
    const limited = await userWith('limited', { attribute_groups: [groups.open] });
    const { columns, items } = await list(limited);
    expect(items).toMatchObject([{ title: 'Oak chair' }]);
    expect(columns).toMatchObject([{ label: 'sku' }]);
    expect(await treeTitles(limited)).toEqual(['Oak chair']);
    expect((await quickSearch('oak', limited)).items).toMatchObject([{ title: 'Oak chair' }]);

    const response = await call('DELETE', `${base}/entities/${chair}/values/${model}/en/*/*`);
    expect(response.ok).toBe(true);
    expect((await list()).items).toMatchObject([{ title: 'Oak chair' }]);
    expect(await treeTitles()).toEqual(['Oak chair']);
    expect(await requestTitle()).toBe('Oak chair');
  });

  it('names records in notifications by what the recipient may read', async () => {
    await choose(model);
    const recordNameFor = async (username: string, attribute_groups: string[]) => {
      const cookie = await userWith(username, { attribute_groups });
      const { id } = (await db.auth.getUserByUsername(username))!;
      await send('POST', `${base}/entities/${chair}/comment-threads`, {
        body: `Look @${username}`,
        mentions: [id]
      });
      const { items } = await get<{ items: { title: string; body: string }[] }>(
        `${base}/notifications`,
        cookie
      );
      return JSON.stringify(items);
    };
    expect(await recordNameFor('all', [])).toContain('Windsor');
    const limited = await recordNameFor('limited', [groups.open]);
    expect(limited).toContain('Oak chair');
    expect(limited).not.toContain('Windsor');
  });

  it('refuses what cannot name the records', async () => {
    const archived = await attribute('archived');
    await send('PATCH', `${base}/attributes/${archived}`, { archived: true });
    const refused = [
      archived,
      await attribute('number', { type: 'number' }),
      await attribute('of_family', {
        group_ids: [],
        scope: { kind: 'family', id: type.default_family_id }
      }),
      'unknown'
    ];
    for (const id of refused) expect((await setTitle(id)).status).toBe(400);
    expect((await setTitle(null, 'unknown')).status).toBe(404);
    const viewer = await userWith('viewer', {});
    expect((await setTitle(name, type.id, viewer)).status).toBe(403);
  });

  it('keeps the attribute usable while it is the title', async () => {
    await choose(sku);
    const other = await send('POST', `${base}/entity-types`, { code: 'other', label: 'Other' });
    const path = `${base}/attributes/${sku}`;
    expect((await call('PATCH', path, { archived: true })).status).toBe(409);
    const demoted = await call('POST', `${path}/demote`, {
      to: { kind: 'entity_type', id: other.id }
    });
    expect([400, 409]).toContain(demoted.status);
    const problems = async (change: Record<string, unknown>) =>
      (
        await send<{ problems: { kind: string; message: string }[] }>(
          'POST',
          `${path}/preview-migration`,
          { type: 'text', config: {}, ...change }
        )
      ).problems.filter(({ kind }) => kind === 'blocked');
    expect(await problems({ type: 'number' })).toMatchObject([
      { message: expect.stringContaining("title attribute of the entity type 'furniture'") }
    ]);
    // Titles may have locales
    expect(await problems({ localizable: true })).toEqual([]);

    await choose(null);
    await send('PATCH', path, { archived: true });
  });

  it('cannot be set on the type of a plugin, and an earlier one does not hold the attribute', async () => {
    const { entityType } = await createEntityTypeWithDefaultFamily(db, {
      workspaceId: 'default',
      code: 'demo.thing',
      label: 'Thing',
      plugin: 'demo',
      baseGroupIds: [groups.open],
      assetRoles: []
    });
    expect((await setTitle(sku, entityType.id)).status).toBe(403);
    await db.entities.setTitleAttribute('default', entityType.id, sku);
    await send('PATCH', `${base}/attributes/${sku}`, { archived: true });
  });
});
