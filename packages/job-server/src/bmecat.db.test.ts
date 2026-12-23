import { randomUUID } from 'node:crypto';
import { createApp } from '@hyllahq/server/app';
import { argon2PasswordHasher } from '@hyllahq/server/auth/argon2PasswordHasher';
import { createAuthProvider } from '@hyllahq/server/auth/authProviderRegistry';
import { createJwtTokenService } from '@hyllahq/server/auth/jwtTokenService';
import { loadServerConfig } from '@hyllahq/server/config';
import { createTestDatabase } from '@hyllahq/server/db/contract-tests/createTestDatabase';
import { allowIdentifiers } from '@hyllahq/server/db/contract-tests/identifierTypes';
import type { DatabaseAdapter } from '@hyllahq/server/db/database';
import { createAdminUser } from '@hyllahq/server/domain/auth/createAdminUser';
import { etimRelease } from '@hyllahq/server/domain/categories/taxonomy/etimFixture';
import { importTaxonomy } from '@hyllahq/server/domain/categories/taxonomy/importTaxonomy';
import { readTaxonomy } from '@hyllahq/server/domain/categories/taxonomy/readTaxonomy';
import { bmecatCatalog } from '@hyllahq/server/domain/transfers/bmecatFixture';
import { createTransferJobs } from '@hyllahq/server/domain/transfers/transferJobs';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createJobServer } from './worker';

const config = loadServerConfig({ JWT_SECRET: 'x'.repeat(32) });
const password = 'correct horse';
const base = '/workspaces/default';
const now = new Date();

let db: DatabaseAdapter;
let app: ReturnType<typeof createApp>;
let cookie: string;
let typeId: string;
let familyId: string;
let sourceId: string;
let description: string;

// biome-ignore lint/suspicious/noExplicitAny: the tests read whatever the API answers
type Json = Record<string, any>;

const call = (method: string, path: string, body?: unknown) =>
  app.request(`/api${base}${path}`, {
    method,
    headers: { 'content-type': 'application/json', cookie },
    body: body === undefined ? undefined : JSON.stringify(body)
  });

const json = async (response: Response | Promise<Response>) =>
  (await response).json() as Promise<Json>;

const runJobs = async () => {
  const server = createJobServer({
    db,
    definitions: createTransferJobs(db),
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
  await server.poll();
  await server.idle();
};

const importCatalog = (text = bmecatCatalog) => {
  const form = new FormData();
  form.append('source_id', sourceId);
  form.append('file', new File([text], 'catalog.xml', { type: 'application/xml' }));
  return app.request(`/api${base}/transfers/imports/bmecat`, {
    method: 'POST',
    headers: { cookie },
    body: form
  });
};

const valueOfAttribute = async (entityId: string, attributeCode: string) => {
  const attributes = (await json(call('GET', '/attributes'))) as unknown as Json[];
  const id = attributes.find(attribute => attribute['code'] === attributeCode)?.['id'];
  return (await json(call('GET', `/entities/${entityId}/values/${id}/*/*/*`)))?.['value'];
};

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
  const login = await app.request('/api/auth/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ username: 'admin', password })
  });
  cookie = login.headers
    .getSetCookie()
    .map(c => c.split(';')[0])
    .join('; ');

  typeId = randomUUID();
  familyId = randomUUID();
  await db.entities.createEntityType({
    id: typeId,
    workspace_id: 'default',
    code: 'product',
    label: 'Product',
    can_be_categorized: true,
    plugin: null,
    sort_order: 0,
    created_at: now,
    updated_at: now
  });
  await allowIdentifiers(db, typeId, 'supplier_aid');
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
  const group = randomUUID();
  await db.attributes.createGroup({
    id: group,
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
  await db.entities.setEntityTypeGroups('default', typeId, [group]);
  description = (
    await json(
      call('POST', '/attributes', {
        group_ids: [group],
        code: 'description',
        label: 'Description',
        type: 'text',
        config: {}
      })
    )
  )['id'];

  const { parsed, hash } = readTaxonomy('etim', new TextEncoder().encode(etimRelease));
  await db.core.transaction(tx =>
    importTaxonomy(
      tx,
      { workspaceId: 'default', actor: null },
      {
        workspaceId: 'default',
        treeCode: 'etim',
        label: 'ETIM',
        source: 'etim',
        parsed,
        hash,
        retireOldIdsOn: null,
        now
      }
    )
  );
  sourceId = (
    await json(
      call('POST', '/import-sources', {
        code: 'supplier',
        name: 'Supplier',
        match: { column: 'supplier_aid', system: 'supplier_aid' },
        columns: [{ column: 'description_short', attribute_id: description }],
        create: { entity_type_id: typeId, family_id: familyId, catalog_codes: [] }
      })
    )
  )['id'];
});

afterEach(() => db.core.close());

describe('BMEcat import', () => {
  it('creates records with their ETIM class, family and features', async () => {
    const activation = await call('POST', '/etim/trees/etim/classes/EC000001/activate', {
      entity_type_id: typeId
    });
    expect(activation.status).toBe(200);
    const family = ((await activation.json()) as Json)['family_id'];

    const started = await importCatalog();
    expect(started.status, await started.clone().text()).toBe(202);
    const result = (await started.json()) as Json;
    expect(result).toMatchObject({
      articles: 2,
      etim_classes: ['EC000001'],
      skipped_features: ['EF000004']
    });
    await runJobs();
    const run = await json(call('GET', `/transfers/runs/${result['run']['id']}`));
    expect(run, JSON.stringify(run)).toMatchObject({ status: 'succeeded' });

    const cable = (await db.externalIdentifiers.findEntityId('default', 'supplier_aid', 'CAB-1'))!;
    const plain = (await db.externalIdentifiers.findEntityId('default', 'supplier_aid', 'CAB-2'))!;
    expect((await db.entities.getEntity('default', cable))?.family_id).toBe(family);
    expect((await db.entities.getEntity('default', plain))?.family_id).toBe(familyId);
    expect(await valueOfAttribute(cable, 'description')).toBe('Cable 3x1.5');
    expect(await valueOfAttribute(cable, 'etim_ef000001_eu000001')).toEqual({
      amount: 1.5,
      unit: 'mm'
    });
    expect(await valueOfAttribute(cable, 'etim_ef000002')).toBe('ev000001');
    expect(await valueOfAttribute(cable, 'etim_ef000003')).toBe(true);
    const placed = await db.categories.listForEntity('default', cable);
    expect(placed.map(category => category.external_id)).toEqual(['EC000001']);
  });

  it('reports the features that no class made an attribute of', async () => {
    const started = await importCatalog();
    const result = (await started.json()) as Json;
    expect(result['skipped_features'].sort()).toEqual([
      'EF000001',
      'EF000002',
      'EF000003',
      'EF000004'
    ]);
  });

  it('refuses a file without articles or without the field that matches', async () => {
    expect((await importCatalog('<BMECAT><T_NEW_CATALOG/></BMECAT>')).status).toBe(400);
    expect((await importCatalog('<BMECAT><ARTICLE><EAN>1</EAN></ARTICLE></BMECAT>')).status).toBe(
      400
    );
  });
});
