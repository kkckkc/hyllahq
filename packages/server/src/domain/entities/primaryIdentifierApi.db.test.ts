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

const setIdentifier = (primary_identifier: unknown, id = type.id) =>
  call('PUT', `${base}/entity-types/${id}/primary-identifier`, { primary_identifier });

const useAttribute = async (attribute_id = sku) =>
  expect((await setIdentifier({ kind: 'attribute', attribute_id })).status).toBe(200);

const useErp = async () =>
  expect((await setIdentifier({ kind: 'identifier_type', code: 'erp' })).status).toBe(200);

const get = async <T>(path: string, cookie = admin) => {
  const response = await call('GET', path, undefined, cookie);
  expect(response.status).toBe(200);
  return (await response.json()) as T;
};

const list = (cookie = admin) =>
  get<{
    columns: { label: string }[];
    items: { entity: { id: string }; title: string; identifier?: string }[];
  }>(`${base}/entities/search?entity_type_id=${type.id}`, cookie);

const recordIdentifier = async (id: string, cookie = admin) =>
  (await get<{ identifier?: string }>(`${base}/entities/${id}`, cookie)).identifier;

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
    base_group_ids: [groups.open, groups.closed],
    identifier_types: [{ code: 'erp', label: 'ERP', format: 'text' }]
  });
  name = await attribute('name', { key_attribute: true });
  sku = await attribute('sku', {
    key_attribute: true,
    group_ids: [groups.closed],
    config: { unique: true }
  });
  chair = (await send('POST', `${base}/entities`, { entity_type_id: type.id })).id;
  await put(chair, name, 'Oak chair');
});

afterEach(() => db.core.close());

describe('primary identifier', () => {
  it('shows the value of the attribute in the list, on the record and in quick search', async () => {
    await put(chair, sku, 'CH-1042');
    expect((await list()).columns).toMatchObject([{ label: 'sku' }]);
    expect((await list()).items[0]).not.toHaveProperty('identifier');

    await useAttribute();
    const { columns, items } = await list();
    expect(columns).toEqual([]);
    expect(items).toMatchObject([{ title: 'Oak chair', identifier: 'CH-1042' }]);
    expect(await recordIdentifier(chair)).toBe('CH-1042');
    expect((await quickSearch('oak')).items).toMatchObject([{ identifier: 'CH-1042' }]);

    expect((await setIdentifier(null)).status).toBe(200);
    expect(await recordIdentifier(chair)).toBeUndefined();
  });

  it('shows an external identifier, and nothing for records without one', async () => {
    await useErp();
    expect(await recordIdentifier(chair)).toBeUndefined();
    await send('POST', `${base}/entities/${chair}/identifiers`, {
      system: 'erp',
      identifier: '4711'
    });
    expect(await recordIdentifier(chair)).toBe('4711');
    expect((await list()).items).toMatchObject([{ identifier: '4711' }]);
    expect(await get(`${base}/entity-types/${type.id}`)).toMatchObject({
      primary_identifier: { kind: 'identifier_type', code: 'erp' }
    });
  });

  it('leaves out a value the user may not read', async () => {
    await put(chair, sku, 'CH-1042');
    await useAttribute();
    const limited = await userWith('limited', { attribute_groups: [groups.open] });
    expect((await list(limited)).items).toMatchObject([{ title: 'Oak chair' }]);
    expect((await list(limited)).items[0]).not.toHaveProperty('identifier');
    expect(await recordIdentifier(chair, limited)).toBeUndefined();
    const found = (await quickSearch('oak', limited)).items;
    expect(found).toHaveLength(1);
    expect(found[0]).not.toHaveProperty('identifier');
  });

  it('refuses what cannot identify a record', async () => {
    const unique = { unique: true };
    const refused = [
      name,
      await attribute('flagged', { config: { ...unique, severity: 'warning' } }),
      await attribute('localised', { config: unique, localizable: true }),
      await attribute('per_channel', { config: unique, scopable: true }),
      await attribute('number', { type: 'number', config: unique }),
      await attribute('of_family', {
        config: unique,
        group_ids: [],
        scope: { kind: 'family', id: type.default_family_id }
      }),
      'unknown'
    ];
    for (const attribute_id of refused) {
      expect((await setIdentifier({ kind: 'attribute', attribute_id })).status).toBe(400);
    }
    expect((await setIdentifier({ kind: 'identifier_type', code: 'gtin' })).status).toBe(400);
    expect((await setIdentifier(null, 'unknown')).status).toBe(404);
  });

  it('keeps the attribute usable while it is the identifier', async () => {
    await useAttribute();
    const other = await send('POST', `${base}/entity-types`, { code: 'other', label: 'Other' });
    const path = `${base}/attributes/${sku}`;
    const changes: [string, string, unknown][] = [
      ['PATCH', path, { config: {} }],
      ['PATCH', path, { config: { unique: true, severity: 'warning' } }],
      ['PATCH', path, { localizable: true }],
      ['PATCH', path, { archived: true }],
      ['POST', `${path}/demote`, { to: { kind: 'entity_type', id: other.id } }]
    ];
    for (const [method, url, body] of changes) {
      const response = await call(method, url, body);
      expect([400, 409], await response.clone().text()).toContain(response.status);
    }
    const { problems } = await send<{ problems: { kind: string; message: string }[] }>(
      'POST',
      `${path}/preview-migration`,
      { type: 'number', config: {} }
    );
    expect(problems).toMatchObject([
      { kind: 'blocked', message: expect.stringContaining("'furniture'") }
    ]);
    await send('PATCH', path, { label: 'Article number' });

    await setIdentifier(null);
    await send('PATCH', path, { config: {} });
  });

  it('keeps the identifier type while it is the identifier', async () => {
    await useErp();
    const path = `${base}/entity-types/${type.id}/identifier-types/erp`;
    const refused = await call('DELETE', path);
    expect(refused.status).toBe(409);
    expect(await refused.text()).toContain('primary identifier');
    await setIdentifier(null);
    await send('DELETE', path);
  });

  it('cannot be set on the type of a plugin, nor by a viewer', async () => {
    const { entityType } = await createEntityTypeWithDefaultFamily(db, {
      workspaceId: 'default',
      code: 'demo.thing',
      label: 'Thing',
      plugin: 'demo',
      baseGroupIds: [groups.open],
      assetRoles: []
    });
    expect(
      (await setIdentifier({ kind: 'attribute', attribute_id: sku }, entityType.id)).status
    ).toBe(403);

    // One from when it could be set does not hold the attribute
    await db.entities.setPrimaryIdentifier('default', entityType.id, {
      kind: 'attribute',
      attribute_id: sku
    });
    await send('PATCH', `${base}/attributes/${sku}`, { archived: true });

    const viewer = await userWith('viewer', {});
    const response = await call(
      'PUT',
      `${base}/entity-types/${type.id}/primary-identifier`,
      { primary_identifier: null },
      viewer
    );
    expect(response.status).toBe(403);
  });
});
