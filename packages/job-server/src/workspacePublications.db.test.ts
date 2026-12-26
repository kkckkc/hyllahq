import type {
  PublicationStructurePreview,
  PublicationVersion,
  WorkspacePublication,
  WorkspaceSubscription
} from '../../api-types/src/workspacePublicationsContract';
import { crc32, deflateSync } from 'node:zlib';
import { createApp } from '@hyllahq/server/app';
import { argon2PasswordHasher } from '@hyllahq/server/auth/argon2PasswordHasher';
import { createAuthProvider } from '@hyllahq/server/auth/authProviderRegistry';
import { createJwtTokenService } from '@hyllahq/server/auth/jwtTokenService';
import { loadServerConfig } from '@hyllahq/server/config';
import { seededTestDatabase } from '@hyllahq/server/db/contract-tests/createTestDatabase';
import type { DatabaseAdapter } from '@hyllahq/server/db/database';
import { ingestAsset, replaceAssetFile } from '@hyllahq/server/domain/assets/assetService';
import { setLocaleFile } from '@hyllahq/server/domain/assets/assetLocaleFiles';
import { createAdminUser } from '@hyllahq/server/domain/auth/createAdminUser';
import { createPublicationApplyJob } from '@hyllahq/server/domain/workspacePublications/applyPublicationJob';
import { createPublicationCaptureJob } from '@hyllahq/server/domain/workspacePublications/publicationCaptureJob';
import { bytesOf, type FileStorage, streamOf } from '@hyllahq/server/storage/fileStorage';
import { createMemoryStorage } from '@hyllahq/server/storage/memoryStorage';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createJobServer } from './worker';
import { everyDefaultAssetRole } from '@hyllahq/server/domain/assets/defaultAssetRoles';

const config = loadServerConfig({ JWT_SECRET: 'x'.repeat(32) });
const hq = '/workspaces/default';
const shop = '/workspaces/shop';
const SOURCE = 'upstream:default';

let db: DatabaseAdapter;
let storage: FileStorage;
let app: ReturnType<typeof createApp>;
let cookie: string;
let ids: Record<string, string> = {};
let initialIds: Record<string, string>;

const callAs = (as: string, method: string, path: string, body?: unknown) =>
  app.request(`/api${path}`, {
    method,
    headers: { 'content-type': 'application/json', cookie: as },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
const call = (method: string, path: string, body?: unknown) => callAs(cookie, method, path, body);

const json = async <T>(response: Response | Promise<Response>): Promise<T> => {
  const resolved = await response;
  const body: unknown = await resolved.json();
  if (!resolved.ok) throw new Error(`${resolved.status} ${JSON.stringify(body)}`);
  return body as T;
};
const post = <T = { id: string }>(path: string, body: unknown = {}) =>
  json<T>(call('POST', path, body));

const login = async (username: string) => {
  const session = await app.request('/api/auth/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ username, password: 'correct horse' })
  });
  return session.headers
    .getSetCookie()
    .map(value => value.split(';')[0])
    .join('; ');
};

/** Runs every queued job, also those that jobs queue. */
const runJobs = async () => {
  const server = createJobServer({
    db,
    definitions: [createPublicationCaptureJob(db), createPublicationApplyJob(db, storage)],
    now: () => new Date(),
    id: 'worker',
    name: 'Worker',
    maxConcurrency: 1,
    pollIntervalMs: 5,
    leaseDurationMs: 60_000,
    heartbeatIntervalMs: 1_000,
    pingIntervalMs: 60_000,
    jobTimeoutMs: 60_000,
    shutdownTimeoutMs: 1_000
  });
  for (let round = 0; round < 3; round++) {
    await server.poll();
    await server.idle();
  }
};

const setValue = (base: string, entity: string, attribute: string, value: unknown, locale = '*') =>
  json(call('PUT', `${base}/entities/${entity}/values/${attribute}/${locale}/*/*`, { value }));

const create = async (body: Record<string, unknown>) =>
  (await post(`${hq}/entities`, { status: 'active', ...body })).id;

const offer = (selected: string[], target = 'shop') =>
  post<WorkspacePublication>(`${hq}/publications`, {
    target_workspace: target,
    name: 'Franchise',
    selections: [{ entity_type_id: ids['product'], ids: selected }]
  });

const publish = async (id: string) => {
  const version = await post<PublicationVersion>(`${hq}/publications/${id}/versions`);
  await runJobs();
  return version.number;
};

const versionOf = async (id: string, number: number) =>
  (await json<PublicationVersion[]>(call('GET', `${shop}/subscriptions/${id}/versions`))).find(
    version => version.number === number
  )!;

const apply = async (id: string, number: number) => {
  await post(`${shop}/subscriptions/${id}/versions/${number}/apply`);
  await runJobs();
  const version = await versionOf(id, number);
  expect(version.apply.error).toBeNull();
  return version;
};

const connect = async (selected: string[], auto_apply = true) => {
  const publication = await offer(selected);
  await post(`${shop}/subscriptions/${publication.id}/accept`, { auto_apply });
  return publication.id;
};

const received = async (sourceId: string) => {
  const row = await db.workspacePublications.getReceived('shop', 'default', sourceId);
  return row && (await db.entities.getEntity('shop', row.entity_id));
};

/** The active values of a record in the shop by attribute code, locale and source. */
const shopValues = async (entityId: string) => {
  const codes = new Map(
    (await db.attributes.listAttributes('shop', true)).map(one => [one.id, one.code])
  );
  return Object.fromEntries(
    (await db.values.listCandidates('shop', [entityId])).map(one => [
      `${codes.get(one.attribute_id)}|${one.locale}|${one.source}`,
      one.value
    ])
  );
};
const shopAttribute = async (code: string) =>
  (await db.attributes.listAttributes('shop', true)).find(one => one.code === code)!;

const createApplication = () => {
  storage = createMemoryStorage();
  return createApp({
    db,
    storage,
    config,
    passwordHasher: argon2PasswordHasher,
    authProvider: createAuthProvider('local', { db, passwordHasher: argon2PasswordHasher }),
    tokenService: createJwtTokenService(config.jwt)
  });
};

const createDatabase = seededTestDatabase(async seeded => {
  db = seeded;
  ids = {};
  await createAdminUser(db, argon2PasswordHasher, { username: 'admin', password: 'correct horse' });
  app = createApplication();
  cookie = await login('admin');
  await post('/workspaces', { id: 'shop', name: 'Shop' });

  for (const code of ['en', 'sv']) await post(`${hq}/locales`, { code, label: code });
  ids['group'] = (await post(`${hq}/attribute-groups`, { code: 'basic', label: 'Basic' })).id;
  const attribute = async (code: string, type = 'text', more: Record<string, unknown> = {}) => {
    ids[code] = (
      await post(`${hq}/attributes`, {
        code,
        label: code,
        type,
        config: {},
        group_ids: [ids['group']],
        ...more
      })
    ).id;
  };
  const brandGroup = await post(`${hq}/attribute-groups`, { code: 'brand', label: 'Brand' });
  await attribute('title', 'text', { group_ids: [brandGroup.id] });
  const brandType = await post(`${hq}/entity-types`, {
    code: 'brand',
    label: 'Brand',
    asset_roles: everyDefaultAssetRole(),
    base_group_ids: [brandGroup.id]
  });
  ids['brandType'] = brandType.id;
  await attribute('name', 'text', { localizable: true });
  await attribute('note');
  await attribute('size');
  await attribute('brand', 'entity_reference', {
    config: { entity_types: ['brand'], multiple: false }
  });
  const type = await post<{ id: string; default_family_id: string }>(`${hq}/entity-types`, {
    code: 'product',
    label: 'Product',
    can_be_categorized: true,
    asset_roles: everyDefaultAssetRole(),
    base_group_ids: [ids['group']]
  });
  ids['product'] = type.id;
  const sizes = await post(`${hq}/families/${type.default_family_id}/variant-definitions`, {
    code: 'sizes',
    label: 'Sizes',
    levels: [{ axes: [ids['size']], attributes: [] }]
  });

  ids['acme'] = await create({ entity_type_id: brandType.id });
  await setValue(hq, ids['acme'], ids['title']!, 'Acme');
  ids['shirt'] = await create({
    entity_type_id: type.id,
    variant_definition_id: sizes.id
  });
  await setValue(hq, ids['shirt'], ids['name']!, 'Shirt', 'en');
  await setValue(hq, ids['shirt'], ids['note']!, 'Cotton');
  await setValue(hq, ids['shirt'], ids['brand']!, ids['acme']);
  for (const size of ['S', 'M']) {
    ids[`shirt${size}`] = await create({
      entity_type_id: type.id,
      parent_id: ids['shirt'],
      axis_values: { [ids['size']!]: size }
    });
  }
  ids['cap'] = await create({ entity_type_id: type.id });
  await setValue(hq, ids['cap'], ids['name']!, 'Cap', 'en');
  initialIds = { ...ids };
});

beforeEach(async () => {
  db = await createDatabase();
  ids = { ...initialIds };
  app = createApplication();
});

afterEach(async () => {
  vi.restoreAllMocks();
  await db.core.close();
});

it('publishes a variant with its ancestors, schema and referenced records', async () => {
  const id = await connect([ids['shirtS']!]);
  const number = await publish(id);
  expect(await versionOf(id, number)).toMatchObject({
    status: 'ready',
    selected_records: 2,
    referenced_records: 1,
    apply: { status: 'done', failed_records: 0 }
  });

  const [root, variant, brand] = await Promise.all(
    ['shirt', 'shirtS', 'acme'].map(async key => (await received(ids[key]!))!)
  );
  expect(variant!.parent_id).toBe(root!.id);
  expect(root!.status).toBe('draft');
  expect(await received(ids['shirtM']!)).toBeNull();
  expect(await received(ids['cap']!)).toBeNull();
  expect(await shopValues(root!.id)).toEqual({
    [`name|en|${SOURCE}`]: 'Shirt',
    [`note||${SOURCE}`]: 'Cotton',
    [`brand||${SOURCE}`]: brand!.id
  });
  expect(await shopValues(variant!.id)).toEqual({ 'size||ui': 'S' });
  expect(await shopValues(brand!.id)).toEqual({ [`title||${SOURCE}`]: 'Acme' });
  // Only the locale that is used
  expect((await db.locales.listLocales('shop')).map(locale => locale.code)).toEqual(['en']);
});

it('updates the same records and leaves local work in place', async () => {
  const id = await connect([ids['shirt']!, ids['cap']!]);
  await publish(id);
  const shirt = (await received(ids['shirt']!))!;
  const note = await shopAttribute('note');
  const name = await shopAttribute('name');
  await setValue(shop, shirt.id, note.id, 'Our own note');
  await json(call('PATCH', `${shop}/attributes/${note.id}`, { label: 'Local label' }));
  await post(`${shop}/catalogs`, { code: 'retail', label: 'Retail' });
  await post(`${shop}/entities/${shirt.id}/catalogs`, { catalog_code: 'retail' });
  const own = await post(`${shop}/entities`, {
    entity_type_id: shirt.entity_type_id,
    status: 'active',
    values: []
  });

  await setValue(hq, ids['shirt']!, ids['name']!, 'Better shirt', 'en');
  await setValue(hq, ids['shirt']!, ids['note']!, 'Linen');
  await json(call('PATCH', `${hq}/attributes/${ids['note']}`, { label: 'Upstream label' }));
  await json(call('DELETE', `${hq}/entities/${ids['shirt']}/values/${ids['brand']}/*/*/*`));
  await publish(id);

  expect((await received(ids['shirt']!))!.id).toBe(shirt.id);
  expect(await shopValues(shirt.id)).toEqual({
    [`name|en|${SOURCE}`]: 'Better shirt',
    [`note||${SOURCE}`]: 'Linen',
    'note||ui': 'Our own note'
  });
  expect((await db.values.getResolved('shop', shirt.id))![name.id]).toBeDefined();
  expect((await shopAttribute('note')).label).toBe('Local label');
  expect((await db.entities.getEntity('shop', own.id))!.status).toBe('active');
  expect((await db.catalogs.listForEntity('shop', shirt.id)).map(one => one.code)).toEqual([
    'retail'
  ]);
  const conflicts = await db.conflicts.listOpenForEntities('shop', [shirt.id]);
  expect(conflicts).toHaveLength(1);
});

it('archives withdrawn records with their local work, and restores them', async () => {
  const id = await connect([ids['shirt']!, ids['cap']!]);
  await publish(id);
  const shirt = (await received(ids['shirt']!))!;
  const note = await shopAttribute('note');
  await setValue(shop, shirt.id, note.id, 'Our own note');
  await json(call('PATCH', `${shop}/entities/${shirt.id}`, { status: 'active' }));

  await post(`${hq}/publications/${id}/withdraw`, { record_ids: [ids['shirt']] });
  expect(await json(call('GET', `${hq}/publications/${id}/preview`))).toMatchObject({
    records: 1,
    added: 0,
    withdrawn: 3
  });
  await publish(id);
  expect((await db.entities.getEntity('shop', shirt.id))!.status).toBe('archived');
  expect((await received(ids['shirtS']!))!.status).toBe('archived');
  expect(await shopValues(shirt.id)).toMatchObject({ 'note||ui': 'Our own note' });
  expect((await received(ids['cap']!))!.status).toBe('draft');
  // The brand came along only because the shirt refers to it
  expect((await received(ids['acme']!))!.status).toBe('draft');
  expect((await db.listings.getArchives('shop', [shirt.id]))[0]!.note).toMatch(/^Withdrawn by /);

  await post(`${hq}/publications/${id}/reinstate`, { record_ids: [ids['shirt']] });
  await publish(id);
  expect((await db.entities.getEntity('shop', shirt.id))!.status).toBe('active');
  expect((await received(ids['shirtS']!))!.status).toBe('draft');
});

it('brings identifier types along, and reports identifiers this workspace does not take', async () => {
  const id = await connect([ids['cap']!]);
  await publish(id);
  const cap = (await received(ids['cap']!))!;
  const define = (base: string, type: string, code: string, format = 'text') =>
    post(`${base}/entity-types/${type}/identifier-types`, { code, label: code, format });
  for (const code of ['erp', 'sku']) await define(hq, ids['product']!, code);
  await define(shop, cap.entity_type_id, 'sku', 'digits');
  for (const system of ['erp', 'sku']) {
    await json(
      call('POST', `${hq}/entities/${ids['cap']}/identifiers`, { system, identifier: 'A-1' })
    );
  }
  const number = await publish(id);

  expect(await db.externalIdentifiers.listForEntity('shop', cap.id)).toMatchObject([
    { system: 'erp', id: 'A-1' }
  ]);
  const version = await versionOf(id, number);
  expect(await db.jobs.listRecordErrors(version.apply.run_id!, 0, 10)).toMatchObject([
    { code: 'identifier_format' }
  ]);
});

it('withdraws what is archived or deleted upstream, and respects what is decided here', async () => {
  const id = await connect([ids['shirt']!, ids['cap']!]);
  await publish(id);
  const shirt = (await received(ids['shirt']!))!;
  const cap = (await received(ids['cap']!))!;
  await json(call('PATCH', `${hq}/entities/${ids['shirt']}`, { status: 'archived' }));
  await json(call('DELETE', `${hq}/entities/${ids['cap']}`));
  await publish(id);
  expect((await db.entities.getEntity('shop', shirt.id))!.status).toBe('archived');
  expect((await db.entities.getEntity('shop', cap.id))!.status).toBe('archived');

  // Reactivated here, and withdrawn upstream still: the next version leaves it
  await json(call('PATCH', `${shop}/entities/${shirt.id}`, { status: 'active' }));
  await publish(id);
  expect((await db.entities.getEntity('shop', shirt.id))!.status).toBe('active');

  // Archived again by hand, it is not brought back by upstream
  await json(call('PATCH', `${shop}/entities/${shirt.id}`, { status: 'archived' }));
  await json(call('PATCH', `${hq}/entities/${ids['shirt']}`, { status: 'active' }));
  await publish(id);
  expect((await db.entities.getEntity('shop', shirt.id))!.status).toBe('archived');
});

it('writes nothing before the offer is accepted, and keeps access and roles apart', async () => {
  const publication = await offer([ids['cap']!]);
  await publish(publication.id);
  expect(await db.entities.listEntities('shop', {})).toEqual([]);
  expect(
    (await call('POST', `${shop}/subscriptions/${publication.id}/versions/1/apply`)).status
  ).toBe(409);

  const now = new Date();
  await db.auth.createUser({
    id: 'publisher',
    username: 'publisher',
    email: null,
    display_name: 'Publisher',
    auth_provider: 'local',
    password_hash: await argon2PasswordHasher.hash('correct horse'),
    is_active: true,
    is_admin: false,
    created_at: now,
    updated_at: now
  });
  await db.core.transaction(tx =>
    tx.workspaces.setMemberRoles('default', 'publisher', ['workspace_admin'], now)
  );
  const publisher = await login('publisher');
  expect((await callAs(publisher, 'GET', `${hq}/publications`)).status).toBe(200);
  expect(
    (await callAs(publisher, 'POST', `${shop}/subscriptions/${publication.id}/accept`, {})).status
  ).toBe(403);
  // Nor from the workspace they can enter
  expect(
    (await callAs(publisher, 'POST', `${hq}/subscriptions/${publication.id}/accept`, {})).status
  ).toBe(404);

  const grants = await db.workspaces.listMemberGrants('shop');
  await post(`${shop}/subscriptions/${publication.id}/accept`, { auto_apply: true });
  await runJobs();
  expect(await received(ids['cap']!)).not.toBeNull();
  expect(await db.workspaces.listMemberGrants('shop')).toEqual(grants);
});

it('holds versions until they are applied, and may skip one', async () => {
  const id = await connect([ids['cap']!], false);
  await publish(id);
  expect(await db.entities.listEntities('shop', {})).toEqual([]);
  expect(await json(call('GET', `${shop}/subscriptions/${id}/versions/1/preview`))).toMatchObject({
    problems: [],
    added: 1,
    existing: 0,
    withdrawn: 0
  });
  // The preview changed nothing
  expect(await db.entities.listEntityTypes('shop')).toEqual([]);

  await setValue(hq, ids['cap']!, ids['name']!, 'Cap 2', 'en');
  await publish(id);
  await apply(id, 2);
  const cap = (await received(ids['cap']!))!;
  expect(await shopValues(cap.id)).toEqual({ [`name|en|${SOURCE}`]: 'Cap 2' });
  expect((await call('POST', `${shop}/subscriptions/${id}/versions/1/apply`)).status).toBe(409);
  const [subscription] = await json<WorkspaceSubscription[]>(call('GET', `${shop}/subscriptions`));
  expect(subscription).toMatchObject({ applied_version: 2, source_workspace: { id: 'default' } });
});

it('does not make again what was deleted here, and follows merges', async () => {
  const id = await connect([ids['shirt']!, ids['cap']!]);
  await publish(id);
  const cap = (await received(ids['cap']!))!;
  const brand = (await received(ids['acme']!))!;
  await json(call('DELETE', `${shop}/entities/${cap.id}`));
  const other = await db.core.transaction(async tx => {
    const entity = { ...brand, id: 'own-brand' };
    await tx.entities.createEntity(entity);
    await tx.workspacePublications.moveReceived('shop', brand.id, entity.id);
    return entity;
  });
  await setValue(hq, ids['cap']!, ids['name']!, 'Cap 2', 'en');
  await setValue(hq, ids['shirt']!, ids['note']!, 'Wool');
  await setValue(hq, ids['acme']!, ids['title']!, 'Acme Inc');
  await publish(id);
  expect(await received(ids['cap']!)).toBeNull();
  expect(await shopValues(other.id)).toEqual({ [`title||${SOURCE}`]: 'Acme Inc' });
  const shirt = (await received(ids['shirt']!))!;
  expect(await shopValues(shirt.id)).toMatchObject({ [`brand||${SOURCE}`]: other.id });
});

it('follows references in a circle', async () => {
  const twin = await post(`${hq}/attributes`, {
    code: 'twin',
    label: 'Twin',
    type: 'entity_reference',
    config: { entity_types: ['product'], multiple: true },
    group_ids: [ids['group']]
  });
  await setValue(hq, ids['cap']!, twin.id, [ids['shirt']]);
  await setValue(hq, ids['shirt']!, twin.id, [ids['cap']]);
  const id = await connect([ids['cap']!]);
  const number = await publish(id);
  expect(await versionOf(id, number)).toMatchObject({
    selected_records: 1,
    referenced_records: 2,
    apply: { failed_records: 0 }
  });
  const [cap, shirt] = [(await received(ids['cap']!))!, (await received(ids['shirt']!))!];
  expect(await shopValues(cap.id)).toMatchObject({ [`twin||${SOURCE}`]: [shirt.id] });
  expect(await shopValues(shirt.id)).toMatchObject({ [`twin||${SOURCE}`]: [cap.id] });
});

it('reports values whose attribute has another type here, and applies the rest', async () => {
  await post(`${shop}/attributes`, { code: 'note', label: 'Note', type: 'number', config: {} });
  const id = await connect([ids['shirt']!]);
  const number = await publish(id);
  const version = await versionOf(id, number);
  expect(version.apply).toMatchObject({ status: 'done', failed_records: 1 });
  const errors = await db.jobs.listRecordErrors(version.apply.run_id!, 0, 10);
  expect(errors).toMatchObject([{ code: 'other_type', field: 'note:*:*:*' }]);
  expect(
    await json(call('GET', `${shop}/subscriptions/${id}/versions/${number}/errors`))
  ).toMatchObject([{ source_id: ids['shirt'], field: 'note:*:*:*' }]);
  expect((await shopAttribute('note')).type).toBe('number');
  const shirt = (await received(ids['shirt']!))!;
  expect(await shopValues(shirt.id)).toMatchObject({ [`name|en|${SOURCE}`]: 'Shirt' });
  // The other side is told only that it was applied
  const [seen] = await json<PublicationVersion[]>(call('GET', `${hq}/publications/${id}/versions`));
  expect(seen!.apply).toMatchObject({ status: 'done', failed_records: 0, run_id: null });
});

it('does not add again what was removed here from the schema', async () => {
  const id = await connect([ids['cap']!]);
  await publish(id);
  const type = (await db.entities.getEntityTypeByCode('shop', 'product'))!;
  const extra = await post(`${shop}/attribute-groups`, { code: 'local', label: 'Local' });
  await json(
    call('PATCH', `${shop}/entity-types/${type.id}`, {
      base_group_ids: [
        ...(await db.entities.listEntityTypeGroups('shop'))
          .filter(link => link.owner_id === type.id)
          .map(link => link.group_id),
        extra.id
      ]
    })
  );
  const note = await shopAttribute('note');
  await json(call('PATCH', `${shop}/attributes/${note.id}`, { group_ids: [extra.id] }));
  await setValue(hq, ids['cap']!, ids['name']!, 'Cap 2', 'en');
  await publish(id);
  const basic = (await db.attributes.listGroups('shop')).find(group => group.code === 'basic')!;
  expect(
    (await db.attributes.listMemberships('shop')).filter(link => link.group_id === basic.id)
  ).not.toContainEqual(expect.objectContaining({ attribute_id: note.id }));
});

it('continues after a chunk that failed', async () => {
  const id = await connect([ids['shirt']!], false);
  await publish(id);
  const original = db.workspacePublications.listItems.bind(db.workspacePublications);
  let calls = 0;
  vi.spyOn(db.workspacePublications, 'listItems').mockImplementation((...args) => {
    calls++;
    if (calls === 3) return Promise.reject(new Error('Connection lost'));
    return original(...args);
  });
  await post(`${shop}/subscriptions/${id}/versions/1/apply`);
  await runJobs();
  const { run_id } = (await versionOf(id, 1)).apply;
  const before = (await db.entities.listEntities('shop', {})).length;
  expect(before).toBe(4);
  await db.core.transaction(async tx => {
    await tx.jobs.requestCancel(run_id!, new Date());
    await tx.jobs.resumeRun(run_id!, new Date());
  });
  await runJobs();
  expect(await versionOf(id, 1)).toMatchObject({ apply: { status: 'done' } });
  expect(await db.entities.listEntities('shop', {})).toHaveLength(before);
});

it('stops when the user it runs as has lost access, or the workspaces are disconnected', async () => {
  const id = await connect([ids['cap']!]);
  const now = new Date();
  await db.auth.createUser({
    id: 'manager',
    username: 'manager',
    email: null,
    display_name: 'Manager',
    auth_provider: 'local',
    password_hash: await argon2PasswordHasher.hash('correct horse'),
    is_active: true,
    is_admin: false,
    created_at: now,
    updated_at: now
  });
  const grant = (roles: string[]) =>
    db.core.transaction(tx => tx.workspaces.setMemberRoles('shop', 'manager', roles, now));
  await grant(['workspace_admin']);
  const manager = await login('manager');
  await json(callAs(manager, 'PATCH', `${shop}/subscriptions/${id}`, { auto_apply: true }));
  await grant(['viewer']);
  await publish(id);
  expect((await versionOf(id, 1)).apply).toMatchObject({
    status: 'failed',
    error: expect.stringContaining('no longer has the access')
  });
  expect(await db.entities.listEntities('shop', {})).toEqual([]);

  await post(`${shop}/subscriptions/${id}/disconnect`);
  expect((await call('POST', `${shop}/subscriptions/${id}/versions/1/apply`)).status).toBe(409);
});

it('refuses loops, itself and a second publication to the same workspace', async () => {
  expect(
    (
      await call('POST', `${hq}/publications`, {
        target_workspace: 'default',
        name: 'Self',
        selections: []
      })
    ).status
  ).toBe(400);
  await connect([ids['cap']!]);
  expect(
    (
      await call('POST', `${hq}/publications`, {
        target_workspace: 'shop',
        name: 'Again',
        selections: []
      })
    ).status
  ).toBe(409);
  // An unknown workspace is not told from one that has not answered
  expect(await offer([ids['cap']!], 'nowhere')).toMatchObject({ status: 'offered' });

  const back = await post<WorkspacePublication>(`${shop}/publications`, {
    target_workspace: 'default',
    name: 'Back',
    selections: []
  });
  expect((await call('POST', `${hq}/subscriptions/${back.id}/accept`, {})).status).toBe(409);
});

/** A grey PNG of one shade, so that two shades are two different files. */
const png = (shade: number) => {
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const framed = Buffer.alloc(body.length + 8);
    framed.writeUInt32BE(data.length, 0);
    body.copy(framed, 4);
    framed.writeUInt32BE(crc32(body), body.length + 4);
    return framed;
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(8, 0);
  header.writeUInt32BE(8, 4);
  header.set([8, 0, 0, 0, 0], 8);
  const rows = Buffer.alloc(8 * 9, shade);
  for (let row = 0; row < 8; row++) rows[row * 9] = 0;
  return new Uint8Array(
    Buffer.concat([
      Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
      chunk('IHDR', header),
      chunk('IDAT', deflateSync(rows)),
      chunk('IEND', Buffer.alloc(0))
    ])
  );
};
const pdf = (text: string) => new TextEncoder().encode(`%PDF-1.4\n${text}\n%%EOF`);

const uploadRequest = async (workspaceId: string, name: string, bytes: Uint8Array) => ({
  db,
  storage,
  maxBytes: 1_000_000,
  workspaceId,
  userId: (await json<{ id: string }>(call('GET', '/auth/me'))).id,
  name,
  body: streamOf(bytes),
  altLocales: 'all' as const
});

const upload = async (name: string, bytes: Uint8Array, workspace = 'default') =>
  (await ingestAsset(await uploadRequest(workspace, name, bytes))).asset.id;

const replace = async (id: string, bytes: Uint8Array, workspace = 'default') => {
  const { name, ...request } = await uploadRequest(workspace, '', bytes);
  await replaceAssetFile({ ...request, name: null, id });
};

const link = (base: string, entity: string, asset: string, role: string) =>
  post(`${base}/entities/${entity}/assets`, { asset_id: asset, role });

/** The links of a record in the shop as they are stored, as `role:asset name`. */
const shopLinks = async (entityId: string) => {
  const rows = [];
  for (const one of await db.assetLinks.listLinks('shop', [entityId])) {
    rows.push(`${one.role_code}:${(await db.assets.getAsset('shop', one.asset_id))!.name}`);
  }
  return rows;
};

const shopAsset = async (sourceId: string) => {
  const row = await db.workspacePublications.getReceivedAsset('shop', 'default', sourceId);
  return row && (await db.assets.getAsset('shop', row.asset_id));
};

const bytesIn = async (workspace: string, scope: string, key: string) =>
  bytesOf(await storage.read(workspace, scope, key));

/** A shirt with images, a document with a Swedish version, and a variant that hides one image. */
const addAssets = async () => {
  ids['front'] = await upload('front.png', png(10));
  ids['back'] = await upload('back.png', png(200));
  ids['manual'] = await upload('manual.pdf', pdf('manual'));
  await post(`${hq}/asset-roles`, {
    code: 'booklet',
    label: 'Booklet',
    kinds: ['document'],
    single: false
  });
  await call('PATCH', `${hq}/entity-types/${ids['product']}`, {
    asset_roles: [...everyDefaultAssetRole(), { role: 'booklet', kinds: null }]
  });
  await link(hq, ids['shirt']!, ids['front']!, 'main');
  await link(hq, ids['shirt']!, ids['back']!, 'gallery');
  await link(hq, ids['shirt']!, ids['manual']!, 'booklet');
  const links = await db.assetLinks.listLinks('default', [ids['shirt']!]);
  const linkOf = (asset: string) => links.find(one => one.asset_id === ids[asset])!.id;
  ids['frontLink'] = linkOf('front');
  ids['backLink'] = linkOf('back');
  await json(
    call('PUT', `${hq}/entities/${ids['shirt']}/assets/${ids['frontLink']}/alt/en`, {
      text: 'Front'
    })
  );
  await json(call('PUT', `${hq}/entities/${ids['shirtS']}/assets/${ids['backLink']}/hidden`));
  const { body, ...request } = await uploadRequest(
    'default',
    'bruksanvisning.pdf',
    pdf('bruksanvisning')
  );
  await setLocaleFile({
    ...request,
    assetId: ids['manual']!,
    purpose: 'version',
    locale: 'sv',
    body
  });
  const sheet = await post(`${hq}/attributes`, {
    code: 'sheet',
    label: 'Sheet',
    type: 'asset_reference',
    config: {},
    group_ids: [ids['group']]
  });
  ids['sheet'] = sheet.id;
  await setValue(hq, ids['shirt']!, sheet.id, ids['manual']);
};

it('publishes the assets of records, with their links and references', async () => {
  await addAssets();
  const id = await connect([ids['shirt']!]);
  const number = await publish(id);
  expect(await versionOf(id, number)).toMatchObject({
    asset_count: 3,
    apply: { status: 'done', failed_records: 0 }
  });

  const shirt = (await received(ids['shirt']!))!;
  const variant = (await received(ids['shirtS']!))!;
  expect((await shopLinks(shirt.id)).toSorted()).toEqual([
    'booklet:manual.pdf',
    'gallery:back.png',
    'main:front.png'
  ]);
  const [front, back, manual] = await Promise.all(
    ['front', 'back', 'manual'].map(async key => (await shopAsset(ids[key]!))!)
  );
  const main = (await db.assetLinks.listLinks('shop', [shirt.id])).find(
    one => one.asset_id === front!.id
  )!;
  expect(await db.assetLinks.listAlt('shop', [main.id])).toMatchObject([
    { locale: 'en', text: 'Front' }
  ]);
  const hidden = await db.assetLinks.listHidden('shop', [variant.id]);
  expect((await db.assetLinks.getLink('shop', hidden[0]!.link_id))!.asset_id).toBe(back!.id);
  expect(await bytesIn('shop', 'assets', front!.file_key)).toEqual(png(10));
  expect(await storage.exists('shop', 'asset-thumbnails', front!.file_key)).toBe(true);
  const [version] = await db.assets.listLocaleFiles('shop', [manual!.id]);
  expect(version!.name).toBe('bruksanvisning.pdf');
  expect(await bytesIn('shop', 'asset-locale-files', version!.file_key)).toEqual(
    pdf('bruksanvisning')
  );
  expect(await shopValues(shirt.id)).toMatchObject({ [`sheet||${SOURCE}`]: manual!.id });
});

it('names a language version after its asset when it was published without a name', async () => {
  await addAssets();
  // Transactions have their own repository, hence the spy on the class
  const repository: DatabaseAdapter['assets'] = Object.getPrototypeOf(db.assets);
  const list = repository.listLocaleFiles;
  const spy = vi.spyOn(repository, 'listLocaleFiles').mockImplementation(async function (
    this: DatabaseAdapter['assets'],
    ...args
  ) {
    const files = await list.apply(this, args);
    // As in publications from before names were kept
    return files.map(({ name: _, ...file }) => file as (typeof files)[number]);
  });
  try {
    await publish(await connect([ids['shirt']!]));
  } finally {
    spy.mockRestore();
  }
  const manual = await shopAsset(ids['manual']!);
  expect(await db.assets.listLocaleFiles('shop', [manual!.id])).toMatchObject([
    { locale: 'sv', name: 'manual.pdf.sv.pdf' }
  ]);
});

it('publishes default alt text and keeps what was changed in the receiving workspace', async () => {
  await addAssets();
  const setDefault = (base: string, asset: string, locale: string, text: string | null) =>
    json(call('PUT', `${base}/assets/${asset}/alt/${locale}`, { text }));
  await setDefault(hq, ids['back']!, 'en', 'Back');
  await setDefault(hq, ids['back']!, 'sv', 'Baksida');
  const id = await connect([ids['shirt']!]);
  await publish(id);
  const back = (await shopAsset(ids['back']!))!;
  const alts = async () =>
    Object.fromEntries(
      (await db.assets.listDefaultAlt('shop', [back.id])).map(alt => [alt.locale, alt.text])
    );
  expect(await alts()).toEqual({ en: 'Back', sv: 'Baksida' });

  await setDefault('/workspaces/shop', back.id, 'en', 'Our back');
  await setDefault(hq, ids['back']!, 'en', 'The back');
  await setDefault(hq, ids['back']!, 'sv', null);
  await publish(id);
  expect(await alts()).toEqual({ en: 'Our back' });
});

it('updates the same assets and writes no unchanged file again', async () => {
  await addAssets();
  const id = await connect([ids['shirt']!]);
  await publish(id);
  const shirt = (await received(ids['shirt']!))!;
  const front = (await shopAsset(ids['front']!))!;
  const back = (await shopAsset(ids['back']!))!;

  const write = vi.spyOn(storage, 'write');
  await publish(id);
  expect(write).not.toHaveBeenCalled();

  await json(call('PATCH', `${hq}/assets/${ids['front']}`, { name: 'hero.png' }));
  await replace(ids['back']!, png(100));
  ids['side'] = await upload('side.png', png(60));
  await link(hq, ids['shirt']!, ids['side']!, 'main');
  await json(
    call('PUT', `${hq}/entities/${ids['shirt']}/assets/${ids['frontLink']}/alt/en`, {
      text: 'From the front'
    })
  );
  const number = await publish(id);
  expect((await versionOf(id, number)).apply).toMatchObject({ failed_records: 0 });

  expect((await shopAsset(ids['front']!))!).toMatchObject({
    id: front.id,
    name: 'hero.png',
    file_key: front.file_key
  });
  const replaced = (await shopAsset(ids['back']!))!;
  expect(replaced.id).toBe(back.id);
  expect(await bytesIn('shop', 'assets', replaced.file_key)).toEqual(png(100));
  expect(await storage.exists('shop', 'assets', back.file_key)).toBe(false);
  expect((await shopLinks(shirt.id)).toSorted()).toEqual([
    'booklet:manual.pdf',
    'gallery:back.png',
    'gallery:hero.png',
    'main:side.png'
  ]);
  const moved = (await db.assetLinks.listLinks('shop', [shirt.id])).find(
    one => one.asset_id === front.id
  )!;
  // The link is a new one in the gallery, with the alt text it has now
  expect(await db.assetLinks.listAlt('shop', [moved.id])).toMatchObject([
    { text: 'From the front' }
  ]);
});

it('leaves assets, links and edits of the receiving workspace in place', async () => {
  await addAssets();
  const id = await connect([ids['shirt']!]);
  await publish(id);
  const shirt = (await received(ids['shirt']!))!;
  const front = (await shopAsset(ids['front']!))!;
  const back = (await shopAsset(ids['back']!))!;
  const manual = (await shopAsset(ids['manual']!))!;

  await json(call('PATCH', `${shop}/assets/${front.id}`, { name: 'ours.png' }));
  await replace(front.id, png(30), 'shop');
  const own = await upload('own.png', png(90), 'shop');
  await link(shop, shirt.id, own, 'main');
  const backLink = (await db.assetLinks.listLinks('shop', [shirt.id])).find(
    one => one.asset_id === back.id
  )!;
  await json(call('DELETE', `${shop}/entities/${shirt.id}/assets/${backLink.id}`));
  await json(call('DELETE', `${shop}/assets/${back.id}`));
  const copy = await upload('manual copy.pdf', pdf('manual'), 'shop');
  await json(call('POST', `${shop}/assets/${manual.id}/merge`, { into: copy }));
  const before = await shopLinks(shirt.id);

  await json(call('PATCH', `${hq}/assets/${ids['front']}`, { name: 'hero.png' }));
  await replace(ids['front']!, png(40));
  await replace(ids['back']!, png(50));
  await setValue(hq, ids['shirt']!, ids['note']!, 'Linen');
  const number = await publish(id);
  expect((await versionOf(id, number)).apply).toMatchObject({ failed_records: 0 });

  const kept = (await shopAsset(ids['front']!))!;
  expect(kept.name).toBe('ours.png');
  expect(await bytesIn('shop', 'assets', kept.file_key)).toEqual(png(30));
  expect(await db.assets.getAsset('shop', back.id)).toBeNull();
  expect(await shopLinks(shirt.id)).toEqual(before);
  expect(before).toContain('main:own.png');
  expect(before).toContain('booklet:manual copy.pdf');
  expect((await shopAsset(ids['manual']!))!.id).toBe(copy);
});

it('unlinks what is unlinked upstream and removes no asset', async () => {
  await addAssets();
  const id = await connect([ids['shirt']!, ids['cap']!]);
  await publish(id);
  const shirt = (await received(ids['shirt']!))!;
  const before = await shopLinks(shirt.id);

  await post(`${hq}/publications/${id}/withdraw`, { record_ids: [ids['shirt']] });
  await publish(id);
  expect(await shopLinks(shirt.id)).toEqual(before);
  for (const key of ['front', 'back', 'manual']) {
    expect(await shopAsset(ids[key]!)).not.toBeNull();
  }

  await post(`${hq}/publications/${id}/reinstate`, { record_ids: [ids['shirt']] });
  await json(call('DELETE', `${hq}/entities/${ids['shirt']}/assets/${ids['backLink']}`));
  await publish(id);
  expect(await shopLinks(shirt.id)).not.toContain('gallery:back.png');
  expect(await shopAsset(ids['back']!)).not.toBeNull();
});

it('reports a file replaced between publishing and applying, until published again', async () => {
  await addAssets();
  const id = await connect([ids['shirt']!], false);
  const first = await publish(id);
  await replace(ids['front']!, png(70));
  await post(`${shop}/subscriptions/${id}/versions/${first}/apply`);
  await runJobs();
  const errors = await json<{ message: string }[]>(
    call('GET', `${shop}/subscriptions/${id}/versions/${first}/errors`)
  );
  expect(errors.map(error => error.message).toSorted()).toEqual([
    `The asset ${ids['front']} it uses could not be received`,
    "The file of 'front.png' has changed upstream since it was published. Publish again"
  ]);
  expect(await shopAsset(ids['front']!)).toBeNull();

  const second = await publish(id);
  expect((await apply(id, second)).apply.failed_records).toBe(0);
  const shirt = (await received(ids['shirt']!))!;
  expect(await shopLinks(shirt.id)).toContain('main:front.png');
});

const scopedValue = (
  base: string,
  entity: string,
  attribute: string,
  { catalog = '*', channel = '*' },
  value: unknown
) =>
  json(
    call('PUT', `${base}/entities/${entity}/values/${attribute}/*/${catalog}/${channel}`, { value })
  );

/** The blurbs of a record in the shop by `catalog/channel`. */
const shopBlurbs = async (entityId: string) => {
  const blurb = await shopAttribute('blurb');
  return Object.fromEntries(
    (await db.values.listCandidates('shop', [entityId]))
      .filter(one => one.attribute_id === blurb.id)
      .map(one => [`${one.catalog}/${one.channel}`, one.value])
  );
};

const shopRelations = async (entityId: string) =>
  (await db.relations.listForEntity('shop', entityId)).map(one => ({
    type: one.type_code,
    target: one.target_entity_id,
    data: one.data
  }));

const shopPlacements = async (entityId: string) =>
  (await db.categories.listForEntity('shop', entityId))
    .map(one => `${one.tree_code}/${one.code}`)
    .sort();

const category = async (base: string, tree: string, code: string, parent: string | null = null) =>
  (
    await post(`${base}/category-trees/${tree}/categories`, {
      code,
      label: code,
      parent_id: parent
    })
  ).id;

const setMappings = (id: string, mappings: Record<string, unknown>) =>
  json<WorkspaceSubscription>(
    call('PUT', `${shop}/subscriptions/${id}/mappings`, {
      category_trees: [],
      channels: [],
      catalogs: [],
      ...mappings
    })
  );

const mapped = {
  category_trees: [{ source: 'nav', target: 'ours' }],
  channels: [{ source: 'web', target: 'online' }],
  catalogs: [{ source: 'retail', target: 'store' }]
};

/** Relations, placements and content for a channel and a catalog upstream, and a shop for them. */
const addContent = async () => {
  ids['blurb'] = (
    await post(`${hq}/attributes`, {
      code: 'blurb',
      label: 'blurb',
      type: 'text',
      config: {},
      group_ids: [ids['group']],
      scopable: true
    })
  ).id;
  await post(`${hq}/catalogs`, { code: 'retail', label: 'Retail' });
  await post(`${hq}/channels`, { code: 'web', label: 'Web' });
  await setValue(hq, ids['shirt']!, ids['blurb']!, 'Shared');
  await scopedValue(hq, ids['shirt']!, ids['blurb']!, { catalog: 'retail' }, 'In retail');
  await scopedValue(hq, ids['shirt']!, ids['blurb']!, { channel: 'web' }, 'On the web');

  await post(`${hq}/relation-types`, {
    code: 'goes_with',
    label: 'Goes with',
    fields: [{ key: 'qty', label: 'Quantity', kind: 'integer', required: false }]
  });
  ids['relation'] = (
    await post(`${hq}/relations`, {
      type_code: 'goes_with',
      source_id: ids['shirt'],
      target_id: ids['cap'],
      data: { qty: 1 }
    })
  ).id;

  await post(`${hq}/category-trees`, { code: 'nav', label: 'Navigation' });
  const tops = await category(hq, 'nav', 'tops');
  ids['shirts'] = await category(hq, 'nav', 'shirts', tops);
  await post(`${hq}/entities/${ids['shirt']}/categories`, { category_id: ids['shirts'] });

  await post(`${shop}/catalogs`, { code: 'store', label: 'Store' });
  await post(`${shop}/channels`, { code: 'online', label: 'Online' });
  await post(`${shop}/category-trees`, { code: 'ours', label: 'Ours' });
};

it('receives relations, and what is mapped to its own trees, channels and catalogs', async () => {
  await addContent();
  const id = await connect([ids['shirt']!, ids['cap']!]);
  const number = await publish(id);
  const shirt = (await received(ids['shirt']!))!;
  const cap = (await received(ids['cap']!))!;
  expect((await versionOf(id, number)).apply).toMatchObject({ status: 'done', failed_records: 0 });

  // Relations need no mapping
  expect(await shopRelations(shirt.id)).toEqual([
    { type: 'goes_with', target: cap.id, data: { qty: 1 } }
  ]);
  expect(await shopBlurbs(shirt.id)).toEqual({ '/': 'Shared' });
  expect(await shopPlacements(shirt.id)).toEqual([]);
  const [subscription] = await json<WorkspaceSubscription[]>(call('GET', `${shop}/subscriptions`));
  expect(subscription!.offered).toEqual({
    category_trees: [{ code: 'nav', label: 'Navigation' }],
    channels: [{ code: 'web', label: 'Web' }],
    catalogs: [{ code: 'retail', label: 'Retail' }]
  });

  await setMappings(id, mapped);
  await runJobs();
  expect((await versionOf(id, number)).apply).toMatchObject({ status: 'done', failed_records: 0 });
  expect(await shopBlurbs(shirt.id)).toEqual({
    '/': 'Shared',
    'store/': 'In retail',
    '/online': 'On the web'
  });
  expect(await shopPlacements(shirt.id)).toEqual(['ours/shirts']);
  const tree = await db.categories.listCategories('shop', 'ours');
  const byCode = new Map(tree.map(one => [one.code, one]));
  expect(byCode.get('shirts')!.parent_id).toBe(byCode.get('tops')!.id);
  // The publishing workspace is not told how its content was mapped
  const [publication] = await json<WorkspacePublication[]>(call('GET', `${hq}/publications`));
  expect(publication).not.toHaveProperty('mappings');
});

it('keeps local relations, placements and content, and what was removed here', async () => {
  await addContent();
  const id = await connect([ids['shirt']!, ids['cap']!]);
  await publish(id);
  await setMappings(id, mapped);
  await runJobs();
  const shirt = (await received(ids['shirt']!))!;
  const cap = (await received(ids['cap']!))!;

  const own = await category(shop, 'ours', 'own');
  await post(`${shop}/entities/${shirt.id}/categories`, { category_id: own });
  await post(`${shop}/relations`, {
    type_code: 'goes_with',
    source_id: cap.id,
    target_id: shirt.id
  });
  const blurb = await shopAttribute('blurb');
  await scopedValue(shop, shirt.id, blurb.id, { channel: 'online' }, 'Our own');
  await setValue(hq, ids['shirt']!, ids['note']!, 'Linen');
  await publish(id);
  expect(await shopPlacements(shirt.id)).toEqual(['ours/own', 'ours/shirts']);
  expect(await shopRelations(shirt.id)).toHaveLength(2);
  expect((await db.values.listCandidates('shop', [shirt.id])).map(one => one.value)).toContain(
    'Our own'
  );

  const placed = (await db.categories.listForEntity('shop', shirt.id)).find(
    one => one.code === 'shirts'
  )!;
  await json(call('DELETE', `${shop}/entities/${shirt.id}/categories/${placed.id}`));
  await json(call('DELETE', `${shop}/categories/${placed.id}`));
  const relation = (await db.relations.listForEntity('shop', shirt.id)).find(
    one => one.source_entity_id === shirt.id
  )!;
  await json(call('DELETE', `${shop}/relations/${relation.id}`));
  await setValue(hq, ids['shirt']!, ids['note']!, 'Wool');
  await publish(id);
  // Also when everything is applied again
  await setMappings(id, mapped);
  await runJobs();
  expect(await shopPlacements(shirt.id)).toEqual(['ours/own']);
  expect((await db.categories.listCategories('shop', 'ours')).map(one => one.code).sort()).toEqual([
    'own',
    'tops'
  ]);
  // Only the one made here is left
  expect(
    (await db.relations.listForEntity('shop', shirt.id)).map(one => one.source_entity_id)
  ).toEqual([cap.id]);
});

it('follows what is changed and removed upstream', async () => {
  await addContent();
  const id = await connect([ids['shirt']!, ids['cap']!]);
  await publish(id);
  await setMappings(id, mapped);
  await runJobs();
  const shirt = (await received(ids['shirt']!))!;

  await json(call('PATCH', `${hq}/relations/${ids['relation']}`, { data: { qty: 3 } }));
  await publish(id);
  expect(await shopRelations(shirt.id)).toMatchObject([{ data: { qty: 3 } }]);

  // A withdrawn record keeps its relations
  await post(`${hq}/publications/${id}/withdraw`, { record_ids: [ids['cap']] });
  await publish(id);
  expect((await received(ids['cap']!))!.status).toBe('archived');
  expect(await shopRelations(shirt.id)).toHaveLength(1);
  await post(`${hq}/publications/${id}/reinstate`, { record_ids: [ids['cap']] });
  await publish(id);
  expect(await shopRelations(shirt.id)).toHaveLength(1);

  await json(call('DELETE', `${hq}/relations/${ids['relation']}`));
  await json(call('DELETE', `${hq}/entities/${ids['shirt']}/categories/${ids['shirts']}`));
  await json(call('DELETE', `${hq}/entities/${ids['shirt']}/values/${ids['blurb']}/*/*/web`));
  await publish(id);
  expect(await shopRelations(shirt.id)).toEqual([]);
  expect(await shopPlacements(shirt.id)).toEqual([]);
  expect(await shopBlurbs(shirt.id)).toEqual({ '/': 'Shared', 'store/': 'In retail' });

  // Without a mapping, what was received stays
  await setMappings(id, {});
  await runJobs();
  expect(await shopBlurbs(shirt.id)).toEqual({ '/': 'Shared', 'store/': 'In retail' });
});

it('pins what is received in a smart category here, and leaves exclusions alone', async () => {
  await addContent();
  const id = await connect([ids['shirt']!, ids['cap']!]);
  await publish(id);
  const shirt = (await received(ids['shirt']!))!;
  const smart = async (code: string, status: string) =>
    (
      await post(`${shop}/category-trees/ours/categories`, {
        code,
        label: code,
        rule: { entity_type_id: shirt.entity_type_id, status }
      })
    ).id;
  const shirts = await smart('shirts', 'archived');
  // Excluded here before the same category comes from upstream
  const tops = await smart('tops', shirt.status);
  await json(call('DELETE', `${shop}/entities/${shirt.id}/categories/${tops}`));
  const upstreamTops = (await db.categories.listCategories('default', 'nav')).find(
    one => one.code === 'tops'
  )!;
  await post(`${hq}/entities/${ids['shirt']}/categories`, { category_id: upstreamTops.id });
  await publish(id);
  await setMappings(id, mapped);
  await runJobs();
  const override = async (category: string) =>
    (await db.categories.getOverride('shop', category, shirt.id))?.kind ?? null;
  expect(await shopPlacements(shirt.id)).toEqual(['ours/shirts']);
  expect(await override(shirts)).toBe('pin');
  expect(await override(tops)).toBe('exclude');

  await json(call('DELETE', `${hq}/entities/${ids['shirt']}/categories/${ids['shirts']}`));
  await publish(id);
  expect(await shopPlacements(shirt.id)).toEqual([]);
  expect(await override(shirts)).toBeNull();
});

it('receives new families and their values, and preserves a family chosen locally', async () => {
  const id = await connect([ids['cap']!], false);
  await apply(id, await publish(id));
  const cap = (await received(ids['cap']!))!;
  const group = await post(`${hq}/attribute-groups`, { code: 'hat', label: 'Hat' });
  const brim = await post(`${hq}/attributes`, {
    code: 'brim',
    label: 'Brim',
    type: 'text',
    config: {},
    group_ids: [group.id]
  });
  const hat = await post(`${hq}/entity-types/${ids['product']}/families`, {
    code: 'hat',
    label: 'Hat',
    group_ids: [group.id]
  });
  await json(call('PATCH', `${hq}/entities/${ids['cap']}`, { family_id: hat.id }));
  await setValue(hq, ids['cap']!, brim.id, 'Wide');

  const publishing = await json<{ structure_changes: PublicationStructurePreview }>(
    call('GET', `${hq}/publications/${id}/preview`)
  );
  expect(publishing.structure_changes.items).toMatchObject([
    { title: 'Cap', field: 'family_id', to: 'hat', action: 'change' }
  ]);
  await publish(id); // The receiver skips a version that already contains the change.
  const number = await publish(id);
  const preview = await json<{ structure_changes: PublicationStructurePreview }>(
    call('GET', `${shop}/subscriptions/${id}/versions/${number}/preview`)
  );
  expect(preview.structure_changes.items).toMatchObject([
    { id: cap.id, field: 'family_id', to: 'hat', action: 'change' }
  ]);
  expect((await received(ids['cap']!))!.family_id).toBe(cap.family_id);
  expect((await apply(id, number)).apply.failed_records).toBe(0);
  const updated = (await received(ids['cap']!))!;
  expect(updated.id).toBe(cap.id);
  expect(updated.family_id).not.toBe(cap.family_id);
  expect(await shopValues(cap.id)).toMatchObject({ [`brim||${SOURCE}`]: 'Wide' });
  const history = await db.history.listVersions('shop', [cap.id], 100, 0);
  await apply(id, number);
  expect((await db.history.listVersions('shop', [cap.id], 100, 0)).total).toBe(history.total);

  await json(call('PATCH', `${shop}/entities/${cap.id}`, { family_id: cap.family_id }));
  const other = await post(`${hq}/entity-types/${ids['product']}/families`, {
    code: 'other',
    label: 'Other'
  });
  await json(call('PATCH', `${hq}/entities/${ids['cap']}`, { family_id: other.id }));
  const next = await publish(id);
  const localPreview = await json<{ structure_changes: PublicationStructurePreview }>(
    call('GET', `${shop}/subscriptions/${id}/versions/${next}/preview`)
  );
  expect(localPreview.structure_changes.items).toMatchObject([
    { id: cap.id, field: 'family_id', to: 'other', action: 'preserved' }
  ]);
  expect((await apply(id, next)).apply.failed_records).toBe(0);
  expect((await received(ids['cap']!))!.family_id).toBe(cap.family_id);
});

it('moves a variant and its subtree to a newly published parent and keeps a local move', async () => {
  const shirt = (await db.entities.getEntity('default', ids['shirt']!))!;
  const definition = await post(`${hq}/families/${shirt.family_id}/variant-definitions`, {
    code: 'depth',
    label: 'Depth',
    levels: [
      { axes: [ids['size']], attributes: [] },
      { axes: [ids['note']], attributes: [] }
    ]
  });
  const root = await create({
    entity_type_id: ids['product'],
    variant_definition_id: definition.id
  });
  await setValue(hq, root, ids['name']!, 'Original parent', 'en');
  const child = await create({
    entity_type_id: ids['product'],
    parent_id: root,
    axis_values: { [ids['size']!]: 'L' }
  });
  const leaf = await create({
    entity_type_id: ids['product'],
    parent_id: child,
    axis_values: { [ids['note']!]: 'Long' }
  });
  const id = await connect([child], false);
  await apply(id, await publish(id));
  const receivedChild = (await received(child))!;
  const receivedLeaf = (await received(leaf))!;
  const name = await shopAttribute('name');
  expect((await db.values.getResolved('shop', receivedLeaf.id))?.[name.id]).toMatchObject({
    'en||': 'Original parent'
  });
  const newRoot = await create({
    entity_type_id: ids['product'],
    variant_definition_id: definition.id
  });
  await setValue(hq, newRoot, ids['name']!, 'New parent', 'en');
  await post(`${hq}/entities/${child}/move`, { parent_id: newRoot });
  const second = await publish(id);
  const preview = await json<{ structure_changes: PublicationStructurePreview }>(
    call('GET', `${shop}/subscriptions/${id}/versions/${second}/preview`)
  );
  expect(preview.structure_changes.items).toMatchObject([
    { id: receivedChild.id, field: 'parent_id', to: newRoot, action: 'change' }
  ]);
  expect((await apply(id, second)).apply.failed_records).toBe(0);
  expect(await received(child)).toMatchObject({
    id: receivedChild.id,
    parent_id: (await received(newRoot))!.id
  });
  expect(await received(leaf)).toMatchObject({ id: receivedLeaf.id, parent_id: receivedChild.id });

  expect((await db.values.getResolved('shop', receivedLeaf.id))?.[name.id]).toMatchObject({
    'en||': 'New parent'
  });

  // Move locally to a third root, then move upstream back to the original root.
  const localRoot = await post(`${shop}/entities`, {
    entity_type_id: receivedChild.entity_type_id,
    variant_definition_id: receivedChild.variant_definition_id
  });
  await post(`${shop}/entities/${receivedChild.id}/move`, { parent_id: localRoot.id });
  await post(`${hq}/entities/${child}/move`, { parent_id: root });
  const third = await publish(id);
  expect((await apply(id, third)).apply.failed_records).toBe(0);
  expect(await received(child)).toMatchObject({ parent_id: localRoot.id });
});

it('reports a blocked move and retries it on the same version', async () => {
  const shirt = (await db.entities.getEntity('default', ids['shirt']!))!;
  const root = await create({
    entity_type_id: ids['product'],
    variant_definition_id: shirt.variant_definition_id
  });
  const id = await connect([ids['shirt']!, root], false);
  await apply(id, await publish(id));
  const localRoot = (await received(root))!;
  const child = (await received(ids['shirtS']!))!;
  const size = await shopAttribute('size');
  const sibling = await post(`${shop}/entities`, {
    entity_type_id: child.entity_type_id,
    parent_id: localRoot.id,
    axis_values: { [size.id]: 'S' }
  });
  await post(`${hq}/entities/${ids['shirtS']}/move`, { parent_id: root });
  const number = await publish(id);
  expect(
    (
      await json<{ structure_changes: PublicationStructurePreview }>(
        call('GET', `${shop}/subscriptions/${id}/versions/${number}/preview`)
      )
    ).structure_changes.items
  ).toMatchObject([{ id: child.id, field: 'parent_id', action: 'blocked' }]);
  expect((await apply(id, number)).apply.failed_records).toBe(1);
  expect(await received(ids['shirtS']!)).toMatchObject({ parent_id: child.parent_id });
  expect(
    await json(call('GET', `${shop}/subscriptions/${id}/versions/${number}/errors`))
  ).toMatchObject([
    { entity_id: child.id, entity_type_id: child.entity_type_id, field: 'parent_id' }
  ]);
  await json(call('DELETE', `${shop}/entities/${sibling.id}`));
  expect((await apply(id, number)).apply.failed_records).toBe(0);
  expect(await received(ids['shirtS']!)).toMatchObject({ parent_id: localRoot.id });
});

it('reports an upstream move to a parent that was deleted locally', async () => {
  const shirt = (await db.entities.getEntity('default', ids['shirt']!))!;
  const root = await create({
    entity_type_id: ids['product'],
    variant_definition_id: shirt.variant_definition_id
  });
  const id = await connect([ids['shirt']!, root], false);
  await apply(id, await publish(id));
  const child = (await received(ids['shirtS']!))!;
  const destination = (await received(root))!;
  await json(call('DELETE', `${shop}/entities/${destination.id}`));
  await post(`${hq}/entities/${ids['shirtS']}/move`, { parent_id: root });
  const number = await publish(id);
  expect((await apply(id, number)).apply.failed_records).toBe(1);
  expect(await received(root)).toBeNull();
  expect(await received(ids['shirtS']!)).toMatchObject({ parent_id: child.parent_id });
  expect(
    await json(call('GET', `${shop}/subscriptions/${id}/versions/${number}/errors`))
  ).toMatchObject([{ entity_id: child.id, field: 'parent_id' }]);
});

type PublisherPreview = {
  records: number;
  added: number;
  updated: number | null;
  referenced: number | null;
  kept: number;
  withdrawn: number;
};

/** Publishes the active products of a text, which `note` holds. */
const followNote = async (more: Record<string, unknown> = {}, selection?: object) => {
  const publication = await post<WorkspacePublication>(`${hq}/publications`, {
    target_workspace: 'shop',
    name: 'Franchise',
    selections: [
      { entity_type_id: ids['product'], ...(selection ?? { filter: { q: 'Franchise' } }) }
    ],
    ...more
  });
  await post(`${shop}/subscriptions/${publication.id}/accept`, { auto_apply: true });
  return publication;
};
const publisherPreview = (id: string) =>
  json<PublisherPreview>(call('GET', `${hq}/publications/${id}/preview`));
const note = (record: string, text: string) => setValue(hq, ids[record]!, ids['note']!, text);
const statusInShop = async (record: string) => (await received(ids[record]!))?.status;
const nameInShop = async (record: string) => shopValues((await received(ids[record]!))!.id);

it('publishes what matches the criteria then, and leaves what stopped matching', async () => {
  await note('cap', 'Franchise');
  const { id, withdraw_unmatched } = await followNote();
  expect(withdraw_unmatched).toBe(false);
  expect(await publisherPreview(id)).toMatchObject({ records: 1, added: 1, updated: 0, kept: 0 });
  await publish(id);
  expect(await statusInShop('cap')).toBe('draft');
  expect(await received(ids['shirt']!)).toBeNull();
  const cap = (await received(ids['cap']!))!;
  await setValue(shop, cap.id, (await shopAttribute('size')).id, 'Local');

  // Another record matches, and the first no longer does
  await note('shirt', 'Franchise');
  await note('cap', 'Outlet');
  await setValue(hq, ids['cap']!, ids['name']!, 'Renamed', 'en');
  expect(await publisherPreview(id)).toMatchObject({
    records: 3,
    added: 3,
    updated: 0,
    referenced: 1,
    kept: 1,
    withdrawn: 0
  });
  await publish(id);
  expect(await statusInShop('shirt')).toBe('draft');
  expect(await statusInShop('cap')).toBe('draft');
  expect(await nameInShop('cap')).toMatchObject({
    [`name|en|${SOURCE}`]: 'Cap',
    [`note||${SOURCE}`]: 'Franchise'
  });
  expect(Object.values(await nameInShop('cap'))).toContain('Local');

  // It is still left by later versions, and is updated once it matches again
  await publish(id);
  expect(await statusInShop('cap')).toBe('draft');
  await note('cap', 'Franchise');
  expect(await publisherPreview(id)).toMatchObject({ added: 0, updated: 1, kept: 0 });
  const number = await publish(id);
  expect(await nameInShop('cap')).toMatchObject({ [`name|en|${SOURCE}`]: 'Renamed' });
  expect(Object.values(await nameInShop('cap'))).toContain('Local');
  expect(
    await json(call('GET', `${shop}/subscriptions/${id}/versions/${number}/preview`))
  ).toMatchObject({ added: 0, updated: 0, withdrawn: 0 });
});

it('withdraws what stopped matching when asked to, also what was left before', async () => {
  await note('cap', 'Franchise');
  await note('shirt', 'Franchise');
  const { id, selections } = await followNote();
  await publish(id);
  await note('cap', 'Outlet');
  await publish(id);
  expect(await statusInShop('cap')).toBe('draft');

  const updated = await json<WorkspacePublication>(
    call('PUT', `${hq}/publications/${id}`, {
      name: 'Franchise',
      selections,
      withdraw_unmatched: true
    })
  );
  expect(updated.withdraw_unmatched).toBe(true);
  expect(await publisherPreview(id)).toMatchObject({ kept: 0, withdrawn: 1 });
  await publish(id);
  expect(await statusInShop('cap')).toBe('archived');
  expect(await statusInShop('shirt')).toBe('draft');

  // Left out, the setting stays as it is
  const renamed = await json<WorkspacePublication>(
    call('PUT', `${hq}/publications/${id}`, { name: 'Shops', selections })
  );
  expect(renamed.withdraw_unmatched).toBe(true);
});

it('still withdraws matches that are archived, deleted or held back', async () => {
  const extra = await create({ entity_type_id: ids['product'] });
  ids['extra'] = extra;
  ids['stays'] = await create({ entity_type_id: ids['product'] });
  for (const record of ['cap', 'shirt', 'extra', 'stays']) await note(record, 'Franchise');
  const { id } = await followNote();
  await publish(id);
  await json(call('PATCH', `${hq}/entities/${ids['shirt']}`, { status: 'archived' }));
  await json(call('DELETE', `${hq}/entities/${extra}`));
  await post(`${hq}/publications/${id}/withdraw`, { record_ids: [ids['cap']] });
  const preview = await publisherPreview(id);
  // The shirt with its two variants, the deleted record and the one held back
  expect(preview).toMatchObject({ records: 1, kept: 0, withdrawn: 5 });
  await publish(id);
  for (const record of ['cap', 'shirt', 'shirtS', 'extra']) {
    expect(await statusInShop(record)).toBe('archived');
  }
  expect(await statusInShop('stays')).toBe('draft');
});

it('follows a saved view as it is when a version is made', async () => {
  await note('cap', 'Franchise');
  await note('shirt', 'Outlet');
  const view = await post(`${hq}/saved-views`, {
    name: 'For shops',
    entity_type_id: ids['product'],
    visibility: 'workspace',
    query: { q: 'Franchise' }
  });
  const publication = await followNote({}, { view_id: view.id });
  expect(publication.selections).toEqual([
    {
      entity_type_id: ids['product'],
      view_id: view.id,
      view: {
        name: 'For shops',
        record_filter: { match: 'all', conditions: [{ field: 'text', text: 'Franchise' }] },
        filter: { q: 'Franchise' }
      }
    }
  ]);
  await publish(publication.id);
  expect(await received(ids['shirt']!)).toBeNull();
  await json(call('PATCH', `${hq}/saved-views/${view.id}`, { query: { q: 'Outlet' } }));
  await publish(publication.id);
  expect(await statusInShop('shirt')).toBe('draft');
  expect(await statusInShop('cap')).toBe('draft');

  // One that not everybody can see is not followed, which is told but hides nothing else
  await json(call('PATCH', `${hq}/saved-views/${view.id}`, { visibility: 'private' }));
  const refused = await call('POST', `${hq}/publications/${publication.id}/versions`);
  expect(refused.status).toBe(400);
  expect(await refused.text()).toContain('saved view');
  const [listed] = await json<WorkspacePublication[]>(call('GET', `${hq}/publications`));
  expect(listed!.selections[0]).toMatchObject({ view_id: view.id, view: null });
  const { name, selections } = listed!;
  await json(
    call('PUT', `${hq}/publications/${publication.id}`, {
      name,
      selections,
      withdraw_unmatched: true
    })
  );
  const other = await call('POST', `${hq}/publications`, {
    target_workspace: 'elsewhere',
    name: 'Other',
    selections: [{ entity_type_id: ids['product'], view_id: view.id }]
  });
  expect(other.status).toBe(400);
});

it('publishes nothing by a condition about something that has gone', async () => {
  await post(`${hq}/catalogs`, { code: 'season', label: 'Season' });
  const conditions = [{ field: 'catalog', op: 'none_of', values: ['season'] }];
  const publication = await followNote({}, { record_filter: { match: 'all', conditions } });
  expect((await call('DELETE', `${hq}/catalogs/season`)).ok).toBe(true);
  const refused = await call('POST', `${hq}/publications/${publication.id}/versions`);
  expect(refused.status).toBe(400);
  expect(await refused.text()).toContain('gone');
});

it('tells what criteria would publish before they are saved', async () => {
  await note('shirt', 'Franchise');
  ids['draft'] = await create({ entity_type_id: ids['product'], status: 'draft' });
  await note('draft', 'Franchise');
  const preview = (selection: object) =>
    post<Record<string, number>>(`${hq}/publications/preview-selection`, {
      selection: { entity_type_id: ids['product'], ...selection }
    });
  expect(await preview({ filter: { q: 'Franchise' } })).toEqual({
    matched: 2,
    not_active: 1,
    variant_relatives: 2,
    referenced: 1
  });
  expect(await preview({ ids: [ids['shirtS']] })).toMatchObject({
    matched: 1,
    variant_relatives: 1
  });
  expect(await preview({ filter: { q: 'nothing like it' } })).toMatchObject({ matched: 0 });
  expect(
    (
      await call('POST', `${hq}/publications/preview-selection`, {
        selection: { entity_type_id: ids['product'] }
      })
    ).status
  ).toBe(400);
});
