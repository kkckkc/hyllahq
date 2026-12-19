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
let cookie: string;
let model: string;
let size: string;
let name: string;
let sku: string;

const call = (method: string, path: string, body?: unknown) =>
  app.request(`/api${path}`, {
    method,
    headers: { 'content-type': 'application/json', cookie },
    body: body === undefined ? undefined : JSON.stringify(body)
  });

// Values are only accepted for attributes of the family, so one base group holds them all
let allGroup: string;

const attribute = async (body: Record<string, unknown>) =>
  (
    (await (
      await call('POST', `${base}/attributes`, {
        group_ids: [allGroup],
        ...body
      })
    ).json()) as { id: string }
  ).id;

const path = (entity: string, attributeId: string, locale = '*', channel = '*') =>
  `${base}/entities/${entity}/values/${attributeId}/${locale}/*/${channel}`;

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
  const login = await app.request('/api/auth/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ username: 'admin', password })
  });
  cookie = login.headers
    .getSetCookie()
    .map(c => c.split(';')[0])
    .join('; ');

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
  await db.locales.createChannel({
    workspace_id: 'default',
    code: 'web',
    label: 'Web',
    locale_codes: ['en', 'sv-SE'],
    catalog_code: null,
    category_trees: [],
    syndication_level: null,
    currency_codes: [],
    attribute_mappings: [],
    templates: [],
    created_at: now
  });

  const typeId = randomUUID();
  const familyId = randomUUID();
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
  allGroup = randomUUID();
  await db.attributes.createGroup({
    id: allGroup,
    workspace_id: 'default',
    code: 'all',
    label: 'All',
    scope_kind: 'global',
    scope_id: null,
    sort_order: 0,
    sources: null,
    created_at: now,
    updated_at: now
  });
  await db.entities.setEntityTypeGroups('default', typeId, [allGroup]);
  const entity = async (parent: string | null) => {
    const id = randomUUID();
    await db.entities.createEntity({
      id,
      workspace_id: 'default',
      entity_type_id: typeId,
      family_id: familyId,
      parent_id: parent,
      variant_definition_id: null,
      axis_key: null,
      status: 'draft',
      created_at: now,
      updated_at: now
    });
    return id;
  };
  model = await entity(null);
  size = await entity(model);

  name = await attribute({
    code: 'name',
    label: 'Name',
    type: 'text',
    config: {},
    localizable: true,
    scopable: true
  });
  sku = await attribute({
    code: 'sku',
    label: 'SKU',
    type: 'text',
    config: {}
  });
});

afterEach(() => db.core.close());

const check = async (entity: string) =>
  (
    (await (await call('GET', `${base}/entities/${entity}/validation`)).json()) as {
      issues: {
        attribute_id: string;
        locale: string | null;
        channel: string | null;
        code: string;
      }[];
    }
  ).issues;

describe('validation API', () => {
  it('rejects values that break a text pattern or a measurement range', async () => {
    const code = await attribute({
      code: 'article',
      label: 'Article',
      type: 'text',
      config: { pattern: '^[A-Z0-9-]+$', pattern_message: 'Use capitals' }
    });
    const length = await attribute({
      code: 'length',
      label: 'Length',
      type: 'measurement',
      config: { family: 'length', default_unit: 'cm', min: 10, max: 200 }
    });

    const bad = await call('PUT', path(model, code), { value: 'ab 1' });
    expect(bad.status).toBe(400);
    expect(JSON.stringify(await bad.json())).toContain('Use capitals');
    expect((await call('PUT', path(model, code), { value: 'AB-1' })).status).toBe(200);

    expect(
      (
        await call('PUT', path(model, length), {
          value: { amount: 1, unit: 'm' }
        })
      ).status
    ).toBe(200);
    expect(
      (
        await call('PUT', path(model, length), {
          value: { amount: 5, unit: 'cm' }
        })
      ).status
    ).toBe(400);
  });

  it('refuses an attribute with a pattern that does not compile', async () => {
    const response = await call('POST', `${base}/attributes`, {
      code: 'broken',
      label: 'Broken',
      type: 'text',
      config: { pattern: '(' }
    });
    expect(response.status).toBe(400);
  });

  it('keeps a unique value unique across records, but lets variants repeat their parent', async () => {
    const ean = await attribute({
      code: 'ean',
      label: 'EAN',
      type: 'text',
      config: { unique: true }
    });
    expect((await call('PUT', path(model, ean), { value: '123' })).status).toBe(200);
    // The variant overrides the value its parent holds, which is not a duplicate
    expect((await call('PUT', path(size, ean), { value: '123' })).status).toBe(200);

    const other = await call('POST', `${base}/entities`, {
      entity_type_id: (await db.entities.getEntity('default', model))!.entity_type_id,
      family_id: (await db.entities.getEntity('default', model))!.family_id
    });
    const otherId = ((await other.json()) as { id: string }).id;
    const duplicate = await call('PUT', path(otherId, ean), { value: '123' });
    expect(duplicate.status).toBe(400);
    expect(JSON.stringify(await duplicate.json())).toContain('already has this value');
    expect((await call('PUT', path(otherId, ean), { value: '456' })).status).toBe(200);
  });

  it('saves values that break a warning rule and flags the record', async () => {
    const code = await attribute({
      code: 'article',
      label: 'Article',
      type: 'text',
      config: { pattern: '^[A-Z]+$', severity: 'warning' }
    });
    expect((await call('PUT', path(model, code), { value: 'lower' })).status).toBe(200);
    expect(await check(model)).toEqual([
      expect.objectContaining({ attribute_id: code, code: 'invalid' })
    ]);
    await call('PUT', path(model, code), { value: 'UPPER' });
    expect(await check(model)).toEqual([]);
  });

  it('lists required values that are missing per channel and locale', async () => {
    const typeId = (await db.entities.getEntity('default', model))!.entity_type_id;
    await db.requirements.setRequirements('default', 'entity_type', typeId, [
      { channel: 'web', attribute_id: name },
      { channel: 'web', attribute_id: sku }
    ]);

    const first = await check(model);
    expect(first).toHaveLength(3);
    expect(first).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          attribute_id: name,
          locale: 'en',
          channel: 'web'
        }),
        expect.objectContaining({
          attribute_id: name,
          locale: 'sv-SE',
          channel: 'web'
        }),
        expect.objectContaining({
          attribute_id: sku,
          locale: null,
          channel: 'web'
        })
      ])
    );

    await call('PUT', path(model, name, 'en', 'web'), { value: 'Chair' });
    await call('PUT', path(model, name, 'sv-SE', 'web'), { value: 'Stol' });
    await call('PUT', path(model, sku), { value: 'A-1' });
    expect(await check(model)).toEqual([]);
    // A variant inherits what its parent holds
    expect(await check(size)).toEqual([]);
  });
});
