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

const config = loadServerConfig({ JWT_SECRET: 'x'.repeat(32) });
const password = 'correct horse';
const base = '/workspaces/default';
const now = new Date();

let db: DatabaseAdapter;
let app: ReturnType<typeof createApp>;
let admin: string;
let limited: string;
let typeId: string;
let familyId: string;
let name: string;
let price: string;
let size: string;
let definitionId: string;

type Json = Record<string, unknown> & { id: string };

type Item = {
  id: string;
  status: string;
  parent_id: string | null;
  identifiers?: { system: string; id: string }[];
  catalogs?: string[];
  values?: {
    attribute_id: string;
    locale: string;
    channel: string;
    value: unknown;
  }[];
};

type Page = { items: Item[]; next: string | null; position: number };

type BulkResponse = {
  results: {
    index: number;
    ref?: string;
    status: string;
    id?: string;
    changes?: {
      attribute_id: string;
      locale: string;
      channel: string;
      before: unknown;
      after: unknown;
    }[];
    error?: {
      code: string;
      message: string;
      field_errors?: Record<string, string>;
    };
  }[];
  counts: Record<string, number>;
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

const call = (method: string, path: string, body?: unknown, cookie = admin) =>
  app.request(`/api${path}`, {
    method,
    headers: { 'content-type': 'application/json', cookie },
    body: body === undefined ? undefined : JSON.stringify(body)
  });

const create = async (path: string, body: unknown) => {
  const response = await call('POST', path, body);
  expect(response.status).toBe(201);
  return (await response.json()) as Json;
};

const bulk = async (records: unknown[], cookie = admin, dryRun = false) => {
  const response = await call(
    'POST',
    `${base}/records/bulk`,
    dryRun ? { records, dry_run: true } : { records },
    cookie
  );
  expect(response.status).toBe(200);
  return (await response.json()) as BulkResponse;
};

const list = async (query = '', cookie = admin) => {
  const response = await call('GET', `${base}/records${query}`, undefined, cookie);
  expect(response.status).toBe(200);
  return (await response.json()) as Page;
};

const erp = (id: string) => ({ identifier: { system: 'erp', id } });

const upsert = (id: string, values: unknown[] = [], extra: Record<string, unknown> = {}) => ({
  match: erp(id),
  create: { entity_type_id: typeId, catalog_codes: ['se'] },
  values,
  ...extra
});

beforeEach(async () => {
  db = await createTestDatabase();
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

  for (const [code, fallback] of [
    ['en', null],
    ['sv-SE', 'en']
  ] as const) {
    await db.locales.createLocale({
      workspace_id: 'default',
      code,
      label: code,
      fallback_code: fallback,
      enabled: true,
      created_at: now
    });
  }
  for (const code of ['se', 'no']) {
    await db.catalogs.createCatalog({
      workspace_id: 'default',
      code,
      label: code,
      created_at: now
    });
  }
  const group = await create(`${base}/attribute-groups`, {
    code: 'general',
    label: 'General'
  });
  const attribute = async (code: string, extra: Record<string, unknown> = {}) =>
    (
      await create(`${base}/attributes`, {
        code,
        label: code,
        type: 'text',
        config: {},
        group_ids: [group.id],
        ...extra
      })
    ).id;
  name = await attribute('name', { localizable: true });
  price = await attribute('price', { type: 'number', config: {}, scopable: true });
  size = await attribute('size');
  const type = await create(`${base}/entity-types`, {
    code: 'product',
    label: 'Product',
    base_group_ids: [group.id],
    identifier_types: [
      { code: 'erp', label: 'ERP', format: 'text' },
      { code: 'gtin', label: 'GTIN', format: 'text' }
    ]
  });
  typeId = type.id;
  familyId = type['default_family_id'] as string;
  definitionId = (
    await create(`${base}/families/${familyId}/variant-definitions`, {
      code: 'sizes',
      label: 'Sizes',
      levels: [{ axes: [size], attributes: [] }]
    })
  ).id;

  // A user who may edit only the records of the Norwegian catalog, at sv-SE
  const user = await db.auth.createUser({
    id: randomUUID(),
    username: 'limited',
    email: null,
    display_name: 'limited',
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
    [
      { role_id: 'viewer', catalogs: [], locales: [], attribute_groups: [] },
      {
        role_id: 'editor',
        catalogs: ['no'],
        locales: [],
        attribute_groups: []
      }
    ],
    now
  );
  limited = await login('limited');
});

afterEach(() => db.core.close());

describe('bulk write dry run', () => {
  it('reports what would change and saves nothing', async () => {
    await bulk([upsert('1001', [{ attribute_id: price, value: 120 }])]);
    const [before] = (await list()).items;

    const response = await bulk(
      [
        upsert('1001', [{ attribute_id: price, value: 130 }]),
        upsert('1002', [{ attribute_id: price, value: 80 }])
      ],
      admin,
      true
    );

    expect(response.results.map(result => result.status)).toEqual(['updated', 'created']);
    expect(response.results[0]?.changes).toEqual([
      { attribute_id: price, locale: '*', catalog: '*', channel: '*', before: 120, after: 130 }
    ]);
    expect(response.results[1]?.changes).toMatchObject([{ before: null, after: 80 }]);

    expect(await db.externalIdentifiers.findEntityId('default', 'erp', '1002')).toBeNull();
    const after = await list();
    expect(after.items).toHaveLength(1);
    expect(after.items[0]?.values).toEqual(before?.values);
    const history = (await (
      await call('GET', `${base}/entities/${before!.id}/history`)
    ).json()) as { items: unknown[] };
    expect(history.items).toHaveLength(1);
  });

  it('reports the errors a real write would, and what is unchanged', async () => {
    await bulk([upsert('1001', [{ attribute_id: price, value: 120 }])]);

    const response = await bulk(
      [
        upsert('1001', [{ attribute_id: price, value: 120 }]),
        upsert('1001', [{ attribute_id: price, value: 'expensive' }])
      ],
      admin,
      true
    );

    expect(response.results[0]).toMatchObject({ status: 'unchanged', changes: [] });
    expect(response.results[1]).toMatchObject({
      status: 'error',
      error: { code: 'invalid', field_errors: { [`${price}:*:*:*`]: expect.any(String) } }
    });
  });
});

describe('bulk write', () => {
  it('creates records by identifier with their values, as one version each', async () => {
    const response = await bulk([
      upsert('1001', [
        { attribute_id: name, locale: 'en', value: 'Chair' },
        { attribute_id: name, locale: 'sv-SE', value: 'Stol' },
        { attribute_id: price, value: 120 }
      ]),
      { ...upsert('1002', [{ attribute_id: price, value: 80 }]), ref: 'row-2' }
    ]);

    expect(response.counts).toEqual({
      created: 2,
      updated: 0,
      unchanged: 0,
      error: 0
    });
    expect(response.results[1]).toMatchObject({
      index: 1,
      ref: 'row-2',
      status: 'created'
    });
    const id = response.results[0]!.id!;
    expect(await db.externalIdentifiers.findEntityId('default', 'erp', '1001')).toBe(id);
    expect(await db.catalogs.listForEntity('default', id)).toMatchObject([{ code: 'se' }]);

    const history = (await (await call('GET', `${base}/entities/${id}/history`)).json()) as {
      items: unknown[];
    };
    expect(history.items).toHaveLength(1);
  });

  it('updates what changed, leaves the rest and is safe to send again', async () => {
    await bulk([upsert('1001', [{ attribute_id: price, value: 120 }])]);
    const again = await bulk([
      upsert('1001', [{ attribute_id: price, value: 120 }]),
      upsert('1001', [{ attribute_id: price, value: 130 }], {
        status: 'active'
      })
    ]);

    expect(again.results.map(result => result.status)).toEqual(['unchanged', 'updated']);
    const [item] = (await list()).items;
    expect(item).toMatchObject({ status: 'active' });
    expect(item?.values).toEqual([
      {
        attribute_id: price,
        locale: '*',
        catalog: '*',
        channel: '*',
        value: 130,
        source: 'ui'
      }
    ]);
  });

  it('removes a value given as null', async () => {
    await bulk([upsert('1001', [{ attribute_id: price, value: 120 }])]);
    const removed = await bulk([upsert('1001', [{ attribute_id: price, value: null }])]);

    expect(removed.results[0]?.status).toBe('updated');
    expect((await list()).items[0]?.values).toEqual([]);
  });

  it('rolls a record back on a rejected value and goes on with the others', async () => {
    const response = await bulk([
      upsert('1001', [
        { attribute_id: name, locale: 'en', value: 'Chair' },
        { attribute_id: price, value: 'expensive' }
      ]),
      upsert('1002')
    ]);

    expect(response.results[0]).toMatchObject({
      status: 'error',
      error: {
        code: 'invalid',
        field_errors: { [`${price}:*:*:*`]: expect.any(String) }
      }
    });
    expect(response.results[1]?.status).toBe('created');
    expect(await db.externalIdentifiers.findEntityId('default', 'erp', '1001')).toBeNull();
  });

  it('refuses to create a record with an identifier its type does not have', async () => {
    const response = await bulk([
      { ...upsert('1'), match: { identifier: { system: 'sku', id: '1' } } },
      upsert('1002')
    ]);
    expect(response.results.map(result => result.error?.code ?? result.status)).toEqual([
      'invalid',
      'created'
    ]);
    expect(response.results[0]!.error!.message).toContain('cannot have sku identifiers');
  });

  it('reports a record that matches nothing and says nothing of how to create it', async () => {
    const response = await bulk([
      { match: erp('missing'), values: [] },
      { match: { id: randomUUID() }, create: { entity_type_id: typeId } }
    ]);

    expect(response.results.map(result => result.error?.code)).toEqual(['not_found', 'invalid']);
  });

  it('creates a variant under a record created earlier in the same call', async () => {
    const response = await bulk([
      upsert('M1', [], {
        create: { entity_type_id: typeId, variant_definition_id: definitionId }
      }),
      {
        match: erp('M1-L'),
        create: {
          entity_type_id: typeId,
          parent: erp('M1'),
          axis_values: { [size]: 'L' }
        },
        values: []
      }
    ]);

    expect(response.counts.created).toBe(2);
    const variant = (await db.entities.getEntity('default', response.results[1]!.id!))!;
    expect(variant.parent_id).toBe(response.results[0]!.id);
  });

  it('holds each record to what the writer may change', async () => {
    const created = await bulk([
      upsert('SE-1'),
      upsert('NO-1', [], {
        create: { entity_type_id: typeId, catalog_codes: ['no'] }
      })
    ]);
    const response = await bulk(
      [
        upsert('SE-1', [{ attribute_id: price, value: 1 }]),
        upsert('NO-1', [{ attribute_id: price, catalog: 'no', value: 1 }]),
        // Shared values show in other catalogs too
        upsert('NO-1', [{ attribute_id: price, value: 1 }]),
        // A new record must go into a catalog the writer may edit
        upsert('SE-2'),
        upsert('NO-2', [], {
          create: { entity_type_id: typeId, catalog_codes: ['no'] }
        })
      ],
      limited
    );

    expect(response.results.map(result => result.error?.code ?? result.status)).toEqual([
      'forbidden',
      'updated',
      'forbidden',
      'forbidden',
      'created'
    ]);
    expect(created.counts.created).toBe(2);
  });

  it('refuses a call over the limits', async () => {
    const records = Array.from({ length: 501 }, (_, index) => upsert(String(index)));
    const response = await call('POST', `${base}/records/bulk`, { records });

    expect(response.status).toBe(400);
  });
});

describe('bulk read', () => {
  it('pages through records with their identifiers, catalogs and own values', async () => {
    await bulk(
      Array.from({ length: 5 }, (_, index) =>
        upsert(`P${index}`, [{ attribute_id: name, locale: 'en', value: `Product ${index}` }])
      )
    );

    const first = await list('?limit=2');
    const second = await list(`?limit=2&after=${first.next}`);
    const last = await list(`?limit=2&after=${second.next}`);

    expect(first.items).toHaveLength(2);
    expect(last.next).toBeNull();
    const all = [...first.items, ...second.items, ...last.items];
    expect(new Set(all.map(item => item.id)).size).toBe(5);
    expect(all[0]).toMatchObject({
      identifiers: [{ system: 'erp', id: expect.any(String) }],
      catalogs: ['se'],
      values: [
        {
          attribute_id: name,
          locale: 'en',
          channel: '*',
          value: expect.any(String)
        }
      ]
    });
  });

  it('gives the change feed position before the read, to follow from there', async () => {
    const { position } = await list();
    await bulk([upsert('1001')]);

    const events = (await (await call('GET', `${base}/events?after=${position}`)).json()) as {
      events: { type: string }[];
    };
    expect(events.events.map(event => event.type)).toContain('record.created');
  });

  it('filters and narrows what it returns', async () => {
    await bulk([
      upsert(
        '1001',
        [
          { attribute_id: name, locale: 'en', value: 'Chair' },
          { attribute_id: name, locale: 'sv-SE', value: 'Stol' },
          { attribute_id: price, value: 120 }
        ],
        { status: 'active' }
      ),
      upsert('1002')
    ]);

    const active = await list('?status=active&include=values&locales=sv-SE');
    expect(active.items).toHaveLength(1);
    expect(active.items[0]?.identifiers).toBeUndefined();
    // Sorted by attribute id, which is random here
    expect(active.items[0]?.values?.map(value => value.value).toSorted()).toEqual([120, 'Stol']);
  });

  it('leaves out records out of the reader’s catalogs', async () => {
    await bulk([
      upsert('SE-1'),
      upsert('NO-1', [], {
        create: { entity_type_id: typeId, catalog_codes: ['no'] }
      })
    ]);
    // The limited user's viewer role covers the whole workspace, so narrow it to Norway
    const user = (await db.auth.getUserByUsername('limited'))!;
    await db.workspaces.setMemberGrants(
      'default',
      user.id,
      [
        {
          role_id: 'editor',
          catalogs: ['no'],
          locales: [],
          attribute_groups: []
        }
      ],
      now
    );

    const page = await list('', limited);
    expect(page.items.map(item => item.identifiers?.[0]?.id)).toEqual(['NO-1']);
    const lookup = (await (
      await call(
        'POST',
        `${base}/records/lookup`,
        { match: [erp('SE-1'), erp('NO-1'), erp('nothing')] },
        limited
      )
    ).json()) as { items: Item[]; missing: unknown[] };
    expect(lookup.items.map(item => item.identifiers?.[0]?.id)).toEqual(['NO-1']);
    expect(lookup.missing).toEqual([erp('SE-1'), erp('nothing')]);
  });

  it('narrows values to the locales a token is limited to', async () => {
    await bulk([
      upsert('1001', [
        { attribute_id: name, locale: 'en', value: 'Chair' },
        { attribute_id: name, locale: 'sv-SE', value: 'Stol' },
        { attribute_id: price, value: 120 }
      ])
    ]);
    const created = await call('POST', '/auth/tokens', {
      name: 'Translations',
      workspace: 'default',
      capabilities: ['workspace.view', 'data.view'],
      locales: ['sv-SE']
    });
    const { token } = (await created.json()) as { token: string };

    const response = await app.request(`/api${base}/records`, {
      headers: { authorization: `Bearer ${token}` }
    });
    const { items } = (await response.json()) as Page;

    expect(items[0]?.values?.map(value => value.value).toSorted()).toEqual([120, 'Stol']);
  });

  it('looks records up by id and identifier, in the order asked for', async () => {
    const { results } = await bulk([upsert('1001'), upsert('1002')]);

    const response = await call('POST', `${base}/records/lookup`, {
      match: [erp('1002'), { id: results[0]!.id }],
      include: 'identifiers'
    });
    const { items } = (await response.json()) as { items: Item[] };

    expect(items.map(item => item.id)).toEqual([results[1]!.id, results[0]!.id]);
    expect(items[0]?.values).toBeUndefined();
  });

  it('needs data.view', async () => {
    expect((await call('GET', `${base}/records`, undefined, '')).status).toBe(401);
  });
});

describe('records matching the roots of a search', () => {
  it('brings each match with its variants, and takes search filters only then', async () => {
    const created = await bulk([
      upsert('A', [{ attribute_id: name, locale: 'en', value: 'Red Shirt' }], {
        create: { entity_type_id: typeId, variant_definition_id: definitionId }
      }),
      upsert('B', [{ attribute_id: name, locale: 'en', value: 'Chinos' }]),
      {
        match: erp('A-L'),
        create: { entity_type_id: typeId, parent: erp('A'), axis_values: { [size]: 'L' } },
        values: []
      }
    ]);
    expect(created.counts.created).toBe(3);
    const parent = created.results[0]!;

    const found = await list(`?entity_type_id=${typeId}&root_matches=true&q=shirt`);
    expect(found.items.map(item => item.parent_id)).toContain(parent.id);
    expect(found.items).toHaveLength(2);

    const refused = await call('GET', `${base}/records?entity_type_id=${typeId}&q=shirt`);
    expect(refused.status).toBe(400);
    const untyped = await call('GET', `${base}/records?root_matches=true&q=shirt`);
    expect(untyped.status).toBe(400);
  });

  it('returns the columns the search asks for instead of the key attributes', async () => {
    await bulk([upsert('A', [{ attribute_id: price, value: 12 }])]);
    const response = await call(
      'GET',
      `${base}/entities/search?entity_type_id=${typeId}&attribute_ids=${price}`
    );
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      columns: { attribute_id: string }[];
      items: { values: Record<string, string> }[];
    };
    expect(body.columns.map(column => column.attribute_id)).toEqual([price]);
    expect(body.items[0]?.values).toEqual({ [price]: '12' });
  });
});
