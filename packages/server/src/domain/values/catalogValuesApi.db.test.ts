import { randomUUID } from 'node:crypto';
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
const password = 'correct horse';
const base = '/workspaces/default';

let db: DatabaseAdapter;
let app: ReturnType<typeof createApp>;
let admin: string;
/** Edits and approves in the retail catalog only. */
let retailer: string;
let typeId: string;
let title: string;
let sku: string;
let size: string;
let definitionId: string;
let chair: string;

const call = (method: string, path: string, body?: unknown, cookie = admin) =>
  app.request(`/api${path}`, {
    method,
    headers: { 'content-type': 'application/json', cookie },
    body: body === undefined ? undefined : JSON.stringify(body)
  });

const ok = async <T = { id: string }>(
  method: string,
  path: string,
  body?: unknown,
  cookie = admin
): Promise<T> => {
  const response = await call(method, path, body, cookie);
  if (!response.ok) {
    throw new Error(`${method} ${path}: ${response.status} ${await response.text()}`);
  }
  return (await response.json()) as T;
};

const login = async (username: string) => {
  const response = await call('POST', '/auth/login', { username, password }, '');
  return response.headers
    .getSetCookie()
    .map(cookie => cookie.split(';')[0])
    .join('; ');
};

type At = { locale?: string; catalog?: string; channel?: string };

const path = (
  attribute: string,
  { locale = 'en', catalog = '*', channel = '*' }: At = {},
  entity = chair
) => `${base}/entities/${entity}/values/${attribute}/${locale}/${catalog}/${channel}`;

const put = (value: unknown, at: At = {}, cookie = admin, entity = chair) =>
  call('PUT', path(title, at, entity), { value }, cookie);

const set = async (value: unknown, at: At = {}, entity = chair) =>
  expect((await put(value, at, admin, entity)).status).toBe(200);

/** The title as the scope shows it. */
const shown = async (at: At = {}, entity = chair) =>
  (await ok<{ value?: unknown } | null>('GET', path(title, at, entity)))?.value;

const newEntity = (body: Record<string, unknown> = {}) =>
  ok('POST', `${base}/entities`, {
    entity_type_id: typeId,
    catalog_codes: ['retail', 'trade'],
    status: 'active',
    ...body
  }).then(created => created.id);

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
  await ok('POST', `${base}/locales`, { code: 'en', label: 'English' });
  await ok('POST', `${base}/locales`, { code: 'sv-SE', label: 'Swedish', fallback_code: 'en' });
  for (const code of ['retail', 'trade']) {
    await ok('POST', `${base}/catalogs`, { code, label: code });
  }
  for (const [code, catalog_code] of [
    ['shop', 'retail'],
    ['app', 'retail'],
    ['b2b', 'trade'],
    ['loose', null]
  ]) {
    await ok('POST', `${base}/channels`, {
      code,
      label: code,
      locale_codes: ['en', 'sv-SE'],
      catalog_code
    });
  }
  const group = await ok('POST', `${base}/attribute-groups`, { code: 'all', label: 'All' });
  const attribute = (code: string, extra: Record<string, unknown> = {}) =>
    ok('POST', `${base}/attributes`, {
      code,
      label: code,
      type: 'text',
      config: {},
      group_ids: [group.id],
      ...extra
    }).then(created => created.id);
  title = await attribute('title', { localizable: true, scopable: true });
  sku = await attribute('sku');
  size = await attribute('size');
  const type = await ok<{ id: string; default_family_id: string }>('POST', `${base}/entity-types`, {
    code: 'product',
    label: 'Product',
    base_group_ids: [group.id]
  });
  typeId = type.id;
  definitionId = (
    await ok('POST', `${base}/families/${type.default_family_id}/variant-definitions`, {
      code: 'sizes',
      label: 'Sizes',
      levels: [{ axes: [size], attributes: [title] }]
    })
  ).id;
  chair = await newEntity();

  const approver = await ok('POST', `${base}/roles`, {
    code: 'approver',
    label: 'Approver',
    capabilities: ['workspace.view', 'data.view', 'data.approve']
  });
  const now = new Date();
  const user = await db.auth.createUser({
    id: randomUUID(),
    username: 'retailer',
    email: null,
    display_name: 'Retailer',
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
    ['editor', approver.id].map(role_id => ({
      role_id,
      catalogs: ['retail'],
      locales: [],
      attribute_groups: []
    })),
    now
  );
  retailer = await login('retailer');
});

afterEach(() => db.core.close());

describe('resolution', () => {
  it('shows a catalog value in the channels of the catalog only', async () => {
    await set('Shared');
    await set('Retail', { catalog: 'retail' });
    await set('In the app', { channel: 'app' });

    expect(await shown()).toBe('Shared');
    expect(await shown({ catalog: 'retail' })).toBe('Retail');
    expect(await shown({ channel: 'shop' })).toBe('Retail');
    expect(await shown({ channel: 'app' })).toBe('In the app');
    expect(await shown({ catalog: 'trade' })).toBe('Shared');
    expect(await shown({ channel: 'b2b' })).toBe('Shared');
    expect(await shown({ channel: 'loose' })).toBe('Shared');
  });

  it('prefers the asked locale over a more specific value in its fallback', async () => {
    await set('Channel en', { channel: 'shop' });
    await set('Retail sv', { catalog: 'retail', locale: 'sv-SE' });
    expect(await shown({ channel: 'shop', locale: 'sv-SE' })).toBe('Retail sv');
    expect(await shown({ channel: 'shop' })).toBe('Channel en');
  });

  it('falls back to the shared value once the catalog value is removed', async () => {
    await set('Shared');
    await set('Retail', { catalog: 'retail' });
    await ok('DELETE', path(title, { catalog: 'retail' }));
    expect(await shown({ channel: 'shop' })).toBe('Shared');
  });

  it('follows a channel to another catalog', async () => {
    await set('Retail', { catalog: 'retail' });
    await set('Trade', { catalog: 'trade' });
    expect(await shown({ channel: 'shop' })).toBe('Retail');
    await ok('PATCH', `${base}/channels/shop`, { catalog_code: 'trade' });
    expect(await shown({ channel: 'shop' })).toBe('Trade');
  });

  it('refuses a value for a catalog and a channel, an unknown catalog or an unscoped attribute', async () => {
    expect((await put('x', { catalog: 'retail', channel: 'shop' })).status).toBe(400);
    expect((await put('x', { catalog: 'gone' })).status).toBe(400);
    const unscoped = path(sku, { locale: '*', catalog: 'retail' });
    expect((await call('PUT', unscoped, { value: 'x' })).status).toBe(400);
    const both = path(title, { catalog: 'retail', channel: 'shop' });
    expect((await call('GET', both)).status).toBe(400);
  });
});

describe('what channels send and require', () => {
  it('exports the catalog value to the channels of the catalog', async () => {
    await set('Shared');
    await set('Retail', { catalog: 'retail' });
    const exported = async (channel: string) =>
      (
        await ok<{ values: Record<string, unknown> }[]>(
          'GET',
          `${base}/channels/${channel}/export?locale=en`
        )
      ).map(record => Object.values(record.values));
    expect(await exported('shop')).toEqual([['Retail']]);
    expect(await exported('b2b')).toEqual([['Shared']]);
  });

  it('counts a catalog value as filled for its channels, and recounts when one moves', async () => {
    await ok('PUT', `${base}/entity-types/${typeId}/requirements`, {
      requirements: ['shop', 'b2b'].map(channel => ({ channel, attribute_id: title }))
    });
    await set('Retail', { catalog: 'retail' });
    const filled = async () => {
      const { cells } = await ok<{
        cells: { channel: string; locale: string; filled: number }[];
      }>('GET', `${base}/entities/${chair}/completeness`);
      return Object.fromEntries(
        cells.filter(cell => cell.locale === 'en').map(cell => [cell.channel, cell.filled])
      );
    };
    expect(await filled()).toEqual({ shop: 1, b2b: 0 });
    await ok('PATCH', `${base}/channels/shop`, { catalog_code: 'trade' });
    expect(await filled()).toEqual({ shop: 0, b2b: 0 });
  });

  it('filters the list on what a channel shows', async () => {
    await set('Shared');
    await set('Retail', { catalog: 'retail' });
    const found = async (channel: string, value: string) => {
      const query = new URLSearchParams({
        entity_type_id: typeId,
        channel,
        locale: 'en',
        'attribute_filters[0][attribute_id]': title,
        'attribute_filters[0][values][0]': value
      });
      const { total } = await ok<{ total: number }>('GET', `${base}/entities/search?${query}`);
      return total;
    };
    expect(await found('shop', 'Retail')).toBe(1);
    expect(await found('shop', 'Shared')).toBe(0);
    expect(await found('b2b', 'Shared')).toBe(1);
    expect(await found('b2b', 'Retail')).toBe(0);
  });

  it('keeps a catalog that values are set for', async () => {
    await ok('POST', `${base}/catalogs`, { code: 'outlet', label: 'Outlet' });
    await set('Outlet', { catalog: 'outlet' });
    expect((await call('DELETE', `${base}/catalogs/outlet`)).status).toBe(409);
    await ok('DELETE', path(title, { catalog: 'outlet' }));
    expect((await call('DELETE', `${base}/catalogs/outlet`)).status).toBe(200);
  });
});

describe('variants', () => {
  it("shows a variant's own shared value before the catalog value of its parent", async () => {
    const model = await newEntity({ variant_definition_id: definitionId });
    const variant = await newEntity({
      catalog_codes: undefined,
      parent_id: model,
      axis_values: { [size]: 'L' }
    });
    await set('Variant', {}, variant);
    expect(await shown({ catalog: 'retail' }, variant)).toBe('Variant');
    await set('Variant retail', { catalog: 'retail' }, variant);
    expect(await shown({ channel: 'shop' }, variant)).toBe('Variant retail');
    expect(await shown({ channel: 'b2b' }, variant)).toBe('Variant');
  });
});

describe('an editor limited to a catalog', () => {
  it('changes the content of the catalog and its channels, and only reads the rest', async () => {
    await set('Shared');
    expect((await put('Mine', { catalog: 'retail' }, retailer)).status).toBe(200);
    expect((await put('Mine', { channel: 'shop' }, retailer)).status).toBe(200);
    for (const at of [{}, { catalog: 'trade' }, { channel: 'b2b' }, { channel: 'loose' }]) {
      expect((await put('Not mine', at, retailer)).status).toBe(403);
      expect((await call('GET', path(title, at), undefined, retailer)).status).toBe(200);
    }
    expect((await call('DELETE', path(title), undefined, retailer)).status).toBe(403);
    expect(await shown()).toBe('Shared');
  });

  it('is refused shared values in a bulk write', async () => {
    const write = (value: Record<string, unknown>) =>
      ok<{ results: { status: string; error?: { code: string } }[] }>(
        'POST',
        `${base}/records/bulk`,
        {
          records: [
            { match: { id: chair }, values: [{ attribute_id: title, locale: 'en', ...value }] }
          ]
        },
        retailer
      ).then(({ results }) => results[0]!.error?.code ?? results[0]!.status);
    expect(await write({ value: 'x' })).toBe('forbidden');
    expect(await write({ catalog: 'retail', value: 'x' })).toBe('updated');
  });

  it('approves proposals for the catalog, not for shared values', async () => {
    const approve = async (at: Record<string, unknown>) => {
      const { id } = await ok('POST', `${base}/change-requests`, {
        entity_id: chair,
        title: 'New title',
        submit: true,
        items: [{ attribute_id: title, locale: 'en', channel: '*', value: 'Proposed', ...at }]
      });
      const approved = `${base}/change-requests/${id}/approve`;
      return (await call('POST', approved, {}, retailer)).status;
    };
    expect(await approve({})).toBe(403);
    expect(await approve({ catalog: 'retail' })).toBe(200);
    expect((await call('GET', path(title))).status).toBe(404);
    expect(await shown({ channel: 'shop' })).toBe('Proposed');
  });

  it('only restores a version that leaves shared values as they are', async () => {
    const latest = async () =>
      (await ok<{ items: { sequence: number }[] }>('GET', `${base}/entities/${chair}/history`))
        .items[0]!.sequence;
    const restore = async (sequence: number) =>
      (
        await call(
          'POST',
          `${base}/entities/${chair}/history/${sequence}/restore`,
          undefined,
          retailer
        )
      ).status;
    await set('Shared');
    await set('Retail', { catalog: 'retail' });
    const first = await latest();
    await set('Retail 2', { catalog: 'retail' });
    expect(await restore(first)).toBe(200);
    expect(await shown({ catalog: 'retail' })).toBe('Retail');

    await set('Shared 2');
    expect(await restore(first)).toBe(403);
    expect(await shown()).toBe('Shared 2');
  });

  it('only merges records when that leaves shared values as they are', async () => {
    const merge = async (value: Record<string, unknown>) => {
      const [into, duplicate] = [await newEntity(), await newEntity()];
      await set('Duplicate', value, duplicate);
      const { revision } = await ok<{ revision: string }>(
        'POST',
        `${base}/entities/${duplicate}/merge-preview`,
        { into }
      );
      const body = { into, revision, choices: {} };
      return (await call('POST', `${base}/entities/${duplicate}/merge`, body, retailer)).status;
    };
    expect(await merge({})).toBe(403);
    expect(await merge({ catalog: 'retail' })).toBe(200);
  });

  it('still creates records with their first shared values', async () => {
    const body = {
      entity_type_id: typeId,
      catalog_codes: ['retail'],
      values: [{ attribute_id: title, locale: 'en', value: 'New' }]
    };
    expect((await call('POST', `${base}/entities`, body, retailer)).status).toBe(201);
  });
});
