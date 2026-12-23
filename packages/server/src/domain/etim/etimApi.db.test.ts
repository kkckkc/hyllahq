import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../app';
import { argon2PasswordHasher } from '../../auth/argon2PasswordHasher';
import { createAuthProvider } from '../../auth/authProviderRegistry';
import { createJwtTokenService } from '../../auth/jwtTokenService';
import { loadServerConfig } from '../../config';
import { createTestDatabase } from '../../db/contract-tests/createTestDatabase';
import type { DatabaseAdapter } from '../../db/database';
import { createAdminUser } from '../auth/createAdminUser';
import { assignCategory } from '../categories/classificationService';
import { etimRelease } from '../categories/taxonomy/etimFixture';
import { importTaxonomy } from '../categories/taxonomy/importTaxonomy';
import { readTaxonomy } from '../categories/taxonomy/readTaxonomy';

const config = loadServerConfig({ JWT_SECRET: 'x'.repeat(32) });
const password = 'correct horse';
const workspace = '/workspaces/default';

let db: DatabaseAdapter;
let app: ReturnType<typeof createApp>;
let admin: string;
let typeId: string;
let recordId: string;

// biome-ignore lint/suspicious/noExplicitAny: the tests read whatever the API answers
type Json = Record<string, any>;

const call = (method: string, path: string, body?: unknown) =>
  app.request(`/api${workspace}${path}`, {
    method,
    headers: { 'content-type': 'application/json', cookie: admin },
    body: body === undefined ? undefined : JSON.stringify(body)
  });

const activate = () =>
  call('POST', '/etim/trees/etim/classes/EC000001/activate', { entity_type_id: typeId });

const importRelease = async () => {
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
        now: new Date()
      }
    )
  );
};

const classify = async () => {
  const category = (await db.categories.listCategories('default', 'etim')).find(
    item => item.external_id === 'EC000001'
  )!;
  await db.core.transaction(tx =>
    assignCategory(tx, { workspaceId: 'default', actor: 'admin' }, recordId, category)
  );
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
  admin = login.headers
    .getSetCookie()
    .map(cookie => cookie.split(';')[0])
    .join('; ');
  await call('POST', '/entity-types', {
    code: 'product',
    label: 'Product',
    can_be_categorized: true
  });
  typeId = (await db.entities.getEntityTypeByCode('default', 'product'))!.id;
  const created = await call('POST', '/entities', { entity_type_id: typeId });
  recordId = ((await created.json()) as Json)['id'];
  await importRelease();
});

afterEach(() => db.core.close());

describe('ETIM features', () => {
  it('turns the features of a class into attributes, a group and a family', async () => {
    const response = await activate();
    expect(response.status, await response.clone().text()).toBe(200);
    const activation = (await response.json()) as Json;
    expect(activation['attributes'].map((item: Json) => item['code'])).toEqual([
      'etim_ef000001_eu000001',
      'etim_ef000002',
      'etim_ef000003'
    ]);

    const attributes = (await (await call('GET', '/attributes')).json()) as Json[];
    const byCode = Object.fromEntries(attributes.map(item => [item['code'], item]));
    expect(byCode['etim_ef000001_eu000001']).toMatchObject({
      type: 'measurement',
      label: 'Length',
      config: { family: 'length', default_unit: 'mm' }
    });
    expect(byCode['etim_ef000002']).toMatchObject({
      type: 'select',
      config: {
        options: [
          { code: 'ev000001', label: 'Red' },
          { code: 'ev000002', label: 'Blue' }
        ]
      }
    });
    expect(byCode['etim_ef000003']).toMatchObject({ type: 'boolean' });
    expect(byCode['etim_ef000003']['group_ids']).toEqual([activation['group_id']]);
  });

  it('is safe to repeat', async () => {
    await activate();
    const again = (await (await activate()).json()) as Json;
    expect(again['attributes'].every((item: Json) => item['created'] === false)).toBe(true);
    const families = await db.entities.listFamilies('default', typeId);
    expect(families.filter(family => family.code === 'etim_ec000001')).toHaveLength(1);
  });

  it('gives a classified record the family of its class', async () => {
    expect((await call('POST', `/entities/${recordId}/etim`)).status).toBe(400);
    await classify();
    expect((await call('POST', `/entities/${recordId}/etim`)).status).toBe(409);
    const { family_id } = (await (await activate()).json()) as Json;
    const applied = await call('POST', `/entities/${recordId}/etim`);
    expect(await applied.json()).toEqual({
      class_code: 'EC000001',
      family_id,
      changed: true
    });
    expect((await db.entities.getEntity('default', recordId))?.family_id).toBe(family_id);
    expect(await (await call('POST', `/entities/${recordId}/etim`)).json()).toMatchObject({
      changed: false
    });
  });

  it('refuses a tree that is not an ETIM release', async () => {
    const response = await call('POST', '/etim/trees/master/classes/EC000001/activate', {
      entity_type_id: typeId
    });
    expect(response.status).toBe(404);
  });
});
