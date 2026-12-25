import type { EntityType } from '@hyllahq/api-types/entityTypesContract';
import { RULES_APPLY_JOB_TYPE } from '@hyllahq/api-types/rulesContract';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../app';
import { argon2PasswordHasher } from '../../auth/argon2PasswordHasher';
import { createAuthProvider } from '../../auth/authProviderRegistry';
import { createJwtTokenService } from '../../auth/jwtTokenService';
import { loadServerConfig } from '../../config';
import { createTestDatabase } from '../../db/contract-tests/createTestDatabase';
import type { DatabaseAdapter } from '../../db/database';
import { createAdminUser } from '../auth/createAdminUser';
import { createEntityTypeRegistry } from './entityTypeRegistry';

const config = loadServerConfig({ JWT_SECRET: 'x'.repeat(32) });

let db: DatabaseAdapter;
let app: ReturnType<typeof createApp>;
let cookie: string;
let group: string;
let other: string;
let name: string;
let sku: string;
let type: EntityType;
let record: string;

const call = async (method: string, path: string, body?: unknown) =>
  app.request(`/api/workspaces/default${path}`, {
    method,
    headers: { 'content-type': 'application/json', cookie },
    body: body === undefined ? undefined : JSON.stringify(body)
  });

const send = async <T = { id: string }>(method: string, path: string, body?: unknown) => {
  const response = await call(method, path, body);
  expect(response.ok, `${method} ${path} ${await response.clone().text()}`).toBe(true);
  return (await response.json()) as T;
};

const attribute = async (code: string, extra: Record<string, unknown> = {}) =>
  (
    await send('POST', '/attributes', {
      code,
      label: code,
      type: 'text',
      config: {},
      group_ids: [group],
      ...extra
    })
  ).id;

const hide = (...hidden_attribute_ids: string[]) =>
  call('PUT', `/entity-types/${type.id}/hidden-attributes`, { hidden_attribute_ids });
const hidden = async () =>
  (await send<EntityType>('GET', `/entity-types/${type.id}`)).hidden_attribute_ids;
const setValue = (attributeId: string, value: string) =>
  call('PUT', `/entities/${record}/values/${attributeId}/*/*/*`, { value });
const refused = async (response: Response, status: number, message: string) => {
  const body = await response.text();
  expect(response.status, body).toBe(status);
  expect(body).toContain(message);
};
const requireSku = (owner: 'entity-types' | 'families', id: string, wanted = true) =>
  call('PUT', `/${owner}/${id}/requirements`, {
    requirements: wanted ? [{ channel: 'web', attribute_id: sku }] : []
  });

beforeEach(async () => {
  db = await createTestDatabase();
  const password = 'correct horse';
  await createAdminUser(db, argon2PasswordHasher, { username: 'admin', password });
  app = createApp({
    db,
    config,
    passwordHasher: argon2PasswordHasher,
    authProvider: createAuthProvider('local', { db, passwordHasher: argon2PasswordHasher }),
    tokenService: createJwtTokenService(config.jwt)
  });
  const response = await app.request('/api/auth/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ username: 'admin', password })
  });
  cookie = response.headers
    .getSetCookie()
    .map(value => value.split(';')[0])
    .join('; ');
  group = (await send('POST', '/attribute-groups', { code: 'basic', label: 'Basic' })).id;
  other = (await send('POST', '/attribute-groups', { code: 'other', label: 'Other' })).id;
  name = await attribute('name', { key_attribute: true });
  sku = await attribute('sku', {
    key_attribute: true,
    config: { unique: true },
    group_ids: [group, other]
  });
  await send('POST', '/channels', { code: 'web', label: 'Web' });
  type = await send<EntityType>('POST', '/entity-types', {
    code: 'item',
    label: 'Item',
    base_group_ids: [group]
  });
  record = (await send('POST', '/entities', { entity_type_id: type.id })).id;
  expect((await setValue(sku, 'zebra-1')).ok).toBe(true);
  expect((await setValue(name, 'Chair')).ok).toBe(true);
});

afterEach(() => db.core.close());

describe('hidden attributes', () => {
  /** Where the value of the SKU shows up. */
  const seen = async () => {
    const search = (body: object) =>
      db.entities.searchEntities('default', {
        entity_type_id: type.id,
        limit: 10,
        offset: 0,
        ...body
      });
    const values = await send<{ attribute_id: string }[]>(
      'GET',
      `/entities/${record}/values?locale=*&channel=*`
    );
    const resolved = await db.values.getResolved('default', record);
    const facets = await db.entities.countFacets('default', { entity_type_id: type.id }, [sku]);
    return {
      read: values.some(value => value.attribute_id === sku),
      projected: resolved?.[sku] !== undefined,
      text: (await search({ q: 'zebra' })).total > 0,
      filter:
        (await search({ attribute_filters: [{ attribute_id: sku, values: ['zebra-1'] }] })).total >
        0,
      facet: (facets[sku] ?? []).length > 0,
      quick:
        (await db.entities.quickSearchEntities('default', { q: 'zebra', limit: 10 })).length > 0
    };
  };
  const everywhere = (value: boolean) => ({
    read: value,
    projected: value,
    text: value,
    filter: value,
    facet: value,
    quick: value
  });

  it('leaves the values out until the attribute is shown again', async () => {
    expect(await seen()).toEqual(everywhere(true));
    expect((await hide(sku)).status).toBe(200);
    expect(await hidden()).toEqual([sku]);
    expect(await seen()).toEqual(everywhere(false));
    expect((await setValue(sku, 'zebra-2')).ok).toBe(false);

    expect((await hide()).status).toBe(200);
    expect(await seen()).toEqual(everywhere(true));
  });

  it('is no column of the list, also when asked for', async () => {
    const columns = async () =>
      (
        await send<{ columns: { attribute_id: string }[] }>(
          'GET',
          `/entities/search?entity_type_id=${type.id}&attribute_ids=${name},${sku}`
        )
      ).columns.map(column => column.attribute_id);
    expect((await columns()).sort()).toEqual([name, sku].sort());
    await hide(sku);
    expect(await columns()).toEqual([name]);
  });

  it('refuses one that is in use, and to use one that is hidden', async () => {
    const typePath = `/entity-types/${type.id}`;
    const title = (id: string | null) =>
      call('PUT', `${typePath}/title-attribute`, { title_attribute_id: id });
    const primary = (id: string | null) =>
      call('PUT', `${typePath}/primary-identifier`, {
        primary_identifier: id && { kind: 'attribute', attribute_id: id }
      });
    const levels = {
      code: 'sizes',
      label: 'Sizes',
      levels: [{ axes: [sku], attributes: [] }]
    };
    const uses: [string, () => Promise<Response>, () => Promise<Response>][] = [
      ['title attribute', () => title(sku), () => title(null)],
      ['primary identifier', () => primary(sku), () => primary(null)],
      [
        'entity type requires',
        () => requireSku('entity-types', type.id),
        () => requireSku('entity-types', type.id, false)
      ],
      [
        "family 'Item' requires",
        () => requireSku('families', type.default_family_id),
        () => requireSku('families', type.default_family_id, false)
      ]
    ];
    for (const [message, use, release] of uses) {
      expect((await use()).ok, message).toBe(true);
      await refused(await hide(sku), 409, message);
      expect(await hidden()).toEqual([]);
      expect((await release()).ok, message).toBe(true);
      expect((await hide(sku)).ok, message).toBe(true);
      expect((await use()).status, message).toBe(400);
      expect((await hide()).ok, message).toBe(true);
    }

    await hide(sku);
    expect(
      (await call('POST', `/families/${type.default_family_id}/variant-definitions`, levels)).ok
    ).toBe(false);
    await hide();
    await send('POST', `/families/${type.default_family_id}/variant-definitions`, levels);
    await refused(await hide(sku), 409, "variant levels of the family 'Item'");
  });

  it('takes only attributes of the base groups', async () => {
    const elsewhere = await attribute('elsewhere', { group_ids: [other] });
    await refused(await hide(elsewhere), 400, 'Only attributes in the attribute groups');
    await refused(await hide('unknown'), 400, 'Only attributes in the attribute groups');
  });

  it('hides it in every family, and forgets it with its base group', async () => {
    const family = await send('POST', `/entity-types/${type.id}/families`, {
      code: 'special',
      label: 'Special',
      group_ids: [other]
    });
    const attributes = async () =>
      (await send<{ attribute_ids: string[] }>('GET', `/families/${family.id}/effective`))
        .attribute_ids;
    expect(await attributes()).toContain(sku);
    await hide(sku);
    expect(await attributes()).toEqual([name]);
    await send('PATCH', `/entity-types/${type.id}`, { base_group_ids: [] });
    expect(await hidden()).toEqual([]);
    expect(await attributes()).toEqual([sku]);
  });

  it('protects the types of plugins', async () => {
    const registry = createEntityTypeRegistry();
    registry.register('extension', { code: 'item', label: 'Extension', baseGroups: ['basic'] });
    await registry.sync(db);
    const plugin = await db.entities.getEntityTypeByCode('default', 'extension.item');
    const response = await call('PUT', `/entity-types/${plugin!.id}/hidden-attributes`, {
      hidden_attribute_ids: [sku]
    });
    expect(response.status).toBe(403);
  });

  it('runs the rules of the type that use the attribute again', async () => {
    const note = await attribute('note');
    await send('POST', '/rules', {
      entity_type_id: type.id,
      code: 'note',
      rule: {
        name: 'Note',
        enabled: true,
        family_ids: [],
        target: { attribute_id: note, locales: ['*'], channels: ['*'] },
        action: { kind: 'derive', template: '{sku}', mode: 'keep_in_sync' }
      }
    });
    const runs = async () =>
      (await db.jobs.listRuns({ jobType: RULES_APPLY_JOB_TYPE, limit: 10, offset: 0 })).total;
    const before = await runs();
    await hide(name);
    expect(await runs()).toBe(before);
    await hide(sku);
    expect(await runs()).toBe(before + 1);
  });

  it('saves a draft that moves a requirement and what is hidden at once', async () => {
    const save = (draft: object) =>
      call('POST', '/entity-types/save-draft', {
        target: { kind: 'update', id: type.id },
        ...draft
      });
    const requires = (id: string) => ({ requirements: [{ channel: 'web', attribute_id: id }] });
    expect((await requireSku('entity-types', type.id)).ok).toBe(true);
    await refused(
      await save({
        target: { kind: 'update', id: type.id, settings: { label: 'Renamed' } },
        hidden_attribute_ids: [sku]
      }),
      409,
      'entity type requires'
    );
    expect(await send('GET', `/entity-types/${type.id}`)).toMatchObject({ label: 'Item' });

    expect((await save({ ...requires(name), hidden_attribute_ids: [sku] })).status).toBe(200);
    expect(await hidden()).toEqual([sku]);
    expect((await save({ ...requires(sku), hidden_attribute_ids: [name] })).status).toBe(200);
    expect(await hidden()).toEqual([name]);
  });
});
