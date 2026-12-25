import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../app';
import { argon2PasswordHasher } from '../auth/argon2PasswordHasher';
import { createAuthProvider } from '../auth/authProviderRegistry';
import { createJwtTokenService } from '../auth/jwtTokenService';
import { loadServerConfig } from '../config';
import { createTestDatabase } from '../db/contract-tests/createTestDatabase';
import type { DatabaseAdapter } from '../db/database';
import { createAdminUser } from '../domain/auth/createAdminUser';
import { fixturePlugin } from './fixturePlugin';
import { installPlugins, type ServerPlugin } from './serverPlugin';
import { syncAllWorkspaces } from './syncPlugins';

const config = loadServerConfig({ JWT_SECRET: 'x'.repeat(32) });
const password = 'correct horse';
const base = '/workspaces/default';

installPlugins([fixturePlugin]);

let db: DatabaseAdapter;
let app: ReturnType<typeof createApp>;
let cookie: string;

const call = (method: string, path: string, body?: unknown) =>
  app.request(`/api${path}`, {
    method,
    headers: { 'content-type': 'application/json', cookie },
    body: body === undefined ? undefined : JSON.stringify(body)
  });

const json = async <T = Record<string, unknown>>(response: Response | Promise<Response>) =>
  (await (await response).json()) as T;

type Item = {
  id: string;
  code: string;
  type: string;
  config: Record<string, unknown>;
  group_ids: string[];
  scope: { kind: string; id?: string };
};

const attributes = () => json<Item[]>(call('GET', `${base}/attributes`));
const groups = () => json<Item[]>(call('GET', `${base}/attribute-groups`));
const attribute = async (code: string) => (await attributes()).find(item => item.code === code)!;
const group = async (code: string) => (await groups()).find(item => item.code === code)!;

const certificate = async () => {
  const types = await json<Item[]>(call('GET', `${base}/entity-types`));
  const type = types.find(item => item.code === 'dpp.certificate')!;
  return json<{ id: string }>(call('POST', `${base}/entities`, { entity_type_id: type.id }));
};

const valuePath = (entity: string, attributeId: string) =>
  `${base}/entities/${entity}/values/${attributeId}/*/*/*`;

beforeEach(async () => {
  db = await createTestDatabase();
  await createAdminUser(db, argon2PasswordHasher, { username: 'admin', password });
  await syncAllWorkspaces(db, [fixturePlugin]);
  app = createApp({
    passwordHasher: argon2PasswordHasher,
    db,
    config,
    authProvider: createAuthProvider('local', { db, passwordHasher: argon2PasswordHasher }),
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
});

afterEach(() => db.core.close());

describe('what a plugin adds', () => {
  it('is namespaced and owned by the plugin', async () => {
    const scope = { kind: 'plugin', id: 'dpp' };
    expect(await group('dpp.passport')).toMatchObject({ scope });
    expect(await attribute('dpp.footprint')).toMatchObject({
      type: 'dpp.carbon_footprint',
      config: { max_kg: 100 },
      group_ids: [(await group('dpp.passport')).id],
      scope
    });
    expect(await json(call('GET', `${base}/entity-types`))).toMatchObject([
      { code: 'dpp.certificate' }
    ]);
  });

  it('is not added or audited again on the next start', async () => {
    const events = async () =>
      (await json<{ items: unknown[] }>(call('GET', `${base}/audit`))).items.length;
    const before = { attributes: await attributes(), events: await events() };

    await syncAllWorkspaces(db, [fixturePlugin]);

    expect(await attributes()).toEqual(before.attributes);
    expect(await events()).toBe(before.events);
  });

  it('is added to a new workspace', async () => {
    const created = await call('POST', '/workspaces', { id: 'second', name: 'Second' });
    expect(created.status).toBe(201);
    expect(await json(call('GET', '/workspaces/second/attributes'))).toMatchObject([
      { code: 'dpp.footprint' }
    ]);
  });

  it('refuses changes from anyone but the plugin', async () => {
    const owned = await attribute('dpp.footprint');
    const passport = await group('dpp.passport');
    const refused = [
      await call('PATCH', `${base}/attributes/${owned.id}`, { label: 'Mine' }),
      await call('PATCH', `${base}/attributes/${owned.id}`, { archived: true }),
      await call('PATCH', `${base}/attributes/${owned.id}`, { group_ids: [] }),
      await call('POST', `${base}/attributes/${owned.id}/apply-migration`, { localizable: true }),
      await call('PATCH', `${base}/attribute-groups/${passport.id}`, { label: 'Mine' }),
      await call('DELETE', `${base}/attribute-groups/${passport.id}`),
      await call('POST', `${base}/attributes`, {
        code: 'intruder',
        label: 'Intruder',
        type: 'text',
        config: {},
        group_ids: [passport.id]
      })
    ];
    expect(refused.map(response => response.status)).toEqual(refused.map(() => 400));
  });

  it('has entity types that are fully read-only, and keep what was set before', async () => {
    const [type] = await json<(Item & { default_family_id: string })[]>(
      call('GET', `${base}/entity-types`)
    );
    const id = type!.id;
    const owned = await attribute('dpp.footprint');
    const criterion = { kind: 'image_count', channel: null, weight: 1, config: { min: 1 } };
    const now = new Date();
    await db.entities.createIdentifierType({
      workspace_id: 'default',
      entity_type_id: id,
      code: 'erp',
      label: 'ERP',
      format: 'text'
    });
    await db.entities.setPrimaryIdentifier('default', id, { kind: 'identifier_type', code: 'erp' });
    await db.entities.setTitleAttribute('default', id, owned.id);
    await db.quality.createCriterion({
      id: 'criterion',
      workspace_id: 'default',
      entity_type_id: id,
      kind: 'image_count',
      channel: '',
      weight: 1,
      config: { min: 1 },
      created_at: now
    });
    await db.variants.createDefinition({
      id: 'variants',
      workspace_id: 'default',
      family_id: type!.default_family_id,
      code: 'v',
      label: 'V',
      levels: [{ axes: [owned.id], attributes: [] }],
      created_at: now,
      updated_at: now
    });
    const settings = async () => ({
      type: await json(call('GET', `${base}/entity-types/${id}`)),
      criteria: await db.quality.listCriteria('default', id),
      variants: await db.variants.listDefinitions('default')
    });
    const before = await settings();

    const typePath = `${base}/entity-types/${id}`;
    const family = `${base}/families/${type!.default_family_id}`;
    const levels = [{ axes: [owned.id], attributes: [] }];
    const changes: [string, string, unknown?][] = [
      ['PATCH', typePath, { label: 'Mine' }],
      ['PATCH', typePath, { asset_roles: [] }],
      ['PUT', `${typePath}/primary-identifier`, { primary_identifier: null }],
      ['PUT', `${typePath}/title-attribute`, { title_attribute_id: null }],
      ['PUT', `${typePath}/hidden-attributes`, { hidden_attribute_ids: [] }],
      ['POST', `${typePath}/identifier-types`, { code: 'gln', label: 'GLN', format: 'text' }],
      ['PATCH', `${typePath}/identifier-types/erp`, { label: 'Mine' }],
      ['DELETE', `${typePath}/identifier-types/erp`],
      ['PUT', `${typePath}/requirements`, { requirements: [] }],
      ['PUT', `${typePath}/document-requirements`, { requirements: [] }],
      ['POST', `${typePath}/quality-criteria`, { criterion }],
      ['PUT', `${base}/quality-criteria/criterion`, { criterion }],
      ['DELETE', `${base}/quality-criteria/criterion`],
      ['POST', `${typePath}/families`, { code: 'f', label: 'F' }],
      ['PATCH', family, { label: 'Mine' }],
      ['DELETE', family],
      ['PUT', `${family}/hidden-attributes`, { hidden_attribute_ids: [] }],
      ['PUT', `${family}/requirements`, { requirements: [] }],
      ['PUT', `${family}/document-requirements`, { requirements: [] }],
      ['POST', `${family}/variant-definitions`, { code: 'w', label: 'W', levels }],
      ['PATCH', `${base}/variant-definitions/variants`, { label: 'Mine' }],
      ['POST', `${base}/variant-definitions/variants/apply-migration`, { levels }],
      ['DELETE', `${base}/variant-definitions/variants`]
    ];
    const statuses = [];
    for (const [method, path, body] of changes) {
      statuses.push([method, path, (await call(method, path, body)).status]);
    }
    expect(statuses).toEqual(changes.map(([method, path]) => [method, path, 403]));

    await syncAllWorkspaces(db, [fixturePlugin]);
    expect(await settings()).toEqual(before);
  });

  it('follows changed groups and types, and logs the change once', async () => {
    const changed: ServerPlugin = {
      ...fixturePlugin,
      attributeGroups: [{ code: 'climate', label: 'Climate' }],
      attributes: [{ ...fixturePlugin.attributes![0]!, groups: ['climate'] }],
      entityTypes: [{ code: 'certificate', label: 'Certificates', baseGroups: ['dpp.climate'] }]
    };
    const typeEvents = async () =>
      (
        await json<{ items: { target_kind: string; action: string }[] }>(
          call('GET', `${base}/audit`)
        )
      ).items.filter(item => item.target_kind === 'entity_type' && item.action === 'update');

    await syncAllWorkspaces(db, [changed]);
    await syncAllWorkspaces(db, [changed]);

    const climate = (await group('dpp.climate')).id;
    // Also out of the group that the plugin no longer declares, which stays
    expect((await attribute('dpp.footprint')).group_ids).toEqual([climate]);
    expect(await group('dpp.passport')).toBeDefined();
    expect(await json(call('GET', `${base}/entity-types`))).toMatchObject([
      { label: 'Certificates', base_group_ids: [climate] }
    ]);
    expect(await typeEvents()).toHaveLength(1);
  });

  it('can be put in a group of an admin, which a restart keeps', async () => {
    const owned = await attribute('dpp.footprint');
    const passport = await group('dpp.passport');
    const mine = await json<Item>(
      call('POST', `${base}/attribute-groups`, { code: 'mine', label: 'Mine' })
    );

    const moved = await call('PATCH', `${base}/attributes/${owned.id}`, {
      group_ids: [passport.id, mine.id]
    });
    expect(moved.status).toBe(200);
    await syncAllWorkspaces(db, [fixturePlugin]);

    expect((await attribute('dpp.footprint')).group_ids.toSorted()).toEqual(
      [passport.id, mine.id].toSorted()
    );
  });
});

describe('an attribute type of a plugin', () => {
  it('checks the settings of an attribute with the schema of the type', async () => {
    const create = (body: Record<string, unknown>) =>
      call('POST', `${base}/attributes`, { code: 'own', label: 'Own', ...body });

    expect((await create({ type: 'dpp.missing', config: {} })).status).toBe(400);
    expect((await create({ type: 'dpp.carbon_footprint', config: { max_kg: -1 } })).status).toBe(
      400
    );
    const response = await create({
      type: 'dpp.carbon_footprint',
      config: { max_kg: 5, unknown: true }
    });
    expect(response.status).toBe(201);
    expect(await response.json()).toMatchObject({ code: 'own', config: { max_kg: 5 } });
  });

  it('validates, normalises, indexes and shows its values', async () => {
    const owned = await attribute('dpp.footprint');
    const { id } = await certificate();

    const tooMuch = await call('PUT', valuePath(id, owned.id), {
      value: { kg: 101, method: 'iso' }
    });
    expect(tooMuch.status).toBe(400);
    const saved = await call('PUT', valuePath(id, owned.id), {
      value: { kg: 4.2, method: ' iso14067 ' }
    });
    expect(saved.status).toBe(200);
    expect(await json(call('GET', valuePath(id, owned.id)))).toMatchObject({
      value: { kg: 4.2, method: 'ISO14067' }
    });

    const types = await json<Item[]>(call('GET', `${base}/entity-types`));
    const search = async (query: string) =>
      (
        await json<{ items: { entity: { id: string } }[] }>(
          call('GET', `${base}/entities/search?entity_type_id=${types[0]!.id}&${query}`)
        )
      ).items.map(item => item.entity.id);
    const filter = `attribute_filters[0][attribute_id]=${owned.id}`;
    expect(await search(`${filter}&attribute_filters[0][min]=4`)).toEqual([id]);
    expect(await search(`${filter}&attribute_filters[0][min]=5`)).toEqual([]);
    expect(await search('q=iso14067')).toEqual([id]);
  });

  it('stays readable but refuses writes when the type is gone', async () => {
    const owned = await attribute('dpp.footprint');
    const { id } = await certificate();
    await call('PUT', valuePath(id, owned.id), { value: { kg: 1, method: 'iso' } });
    await db.attributes.setAttributeType('default', owned.id, 'gone.type', {}, new Date());

    expect(await attribute('dpp.footprint')).toMatchObject({ type: 'gone.type' });
    expect(await json(call('GET', valuePath(id, owned.id)))).toMatchObject({
      value: { kg: 1, method: 'ISO' }
    });
    const refused = await call('PUT', valuePath(id, owned.id), { value: 'x' });
    expect(refused.status).toBe(400);
    expect(await json(refused)).toMatchObject({
      message: "The attribute type 'gone.type' is not installed"
    });
  });
});
