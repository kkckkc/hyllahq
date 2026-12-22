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
const workspace = '/workspaces/default';

let db: DatabaseAdapter;
let app: ReturnType<typeof createApp>;
let admin: string;
let productId: string;
let otherId: string;
let groupId: string;
let expiry: string;
let note: string;

const call = (method: string, path: string, body?: unknown) =>
  app.request(`/api${path}`, {
    method,
    headers: { 'content-type': 'application/json', cookie: admin },
    body: body === undefined ? undefined : JSON.stringify(body)
  });

const create = async (path: string, body: object) => {
  const response = await call('POST', `${workspace}/${path}`, body);
  expect(response.status, await response.clone().text()).toBe(201);
  return ((await response.json()) as { id: string }).id;
};

const addLot = (entity: string, body: object) =>
  call('POST', `${workspace}/entities/${entity}/lots`, body);

type LotJson = { id: string; code: string; values: { attribute_id: string; value: unknown }[] };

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

  groupId = await create('attribute-groups', { code: 'lot_data', label: 'Lot data' });
  expiry = await create('attributes', {
    code: 'expiry',
    label: 'Expiry',
    type: 'date',
    config: {},
    group_ids: [groupId]
  });
  note = await create('attributes', {
    code: 'note',
    label: 'Note',
    type: 'text',
    config: {},
    group_ids: []
  });
  await call('POST', `${workspace}/entity-types`, { code: 'product', label: 'Product' });
  const type = await db.entities.getEntityTypeByCode('default', 'product');
  productId = await create('entities', { entity_type_id: type!.id });
  otherId = await create('entities', { entity_type_id: type!.id });
  const set = await call('PUT', `${workspace}/lot-kinds/batch`, { group_ids: [groupId] });
  expect(set.status).toBe(200);
});

afterEach(() => db.core.close());

describe('lots', () => {
  it('records a batch with identifiers and values', async () => {
    const response = await addLot(productId, {
      kind: 'batch',
      code: 'B-1',
      identifiers: [{ system: 'erp', id: 'L-100' }],
      values: [{ attribute_id: expiry, value: '2027-01-31' }]
    });
    expect(response.status, await response.clone().text()).toBe(201);
    const lot = (await response.json()) as LotJson;
    expect(lot.values).toEqual([
      { attribute_id: expiry, locale: '*', channel: '*', value: '2027-01-31' }
    ]);

    const read = await call('GET', `${workspace}/lots/${lot.id}`);
    expect(((await read.json()) as LotJson).code).toBe('B-1');
    const counts = await call('GET', `${workspace}/entities/${productId}/lot-counts`);
    expect(await counts.json()).toEqual({ batch: 1, serial: 0 });
  });

  it('keeps a code unique per record and kind', async () => {
    expect((await addLot(productId, { kind: 'batch', code: 'B-1' })).status).toBe(201);
    expect((await addLot(productId, { kind: 'batch', code: 'B-1' })).status).toBe(409);
    expect((await addLot(otherId, { kind: 'batch', code: 'B-1' })).status).toBe(201);
  });

  it('refuses attributes outside the groups of the kind', async () => {
    const response = await addLot(productId, {
      kind: 'batch',
      code: 'B-1',
      values: [{ attribute_id: note, value: 'x' }]
    });
    expect(response.status).toBe(400);
  });

  it('puts serial items in a batch of the same record and protects the batch', async () => {
    const batch = (await (
      await addLot(productId, { kind: 'batch', code: 'B-1' })
    ).json()) as LotJson;
    const serial = await addLot(productId, {
      kind: 'serial',
      code: 'S-1',
      parent_lot_id: batch.id
    });
    expect(serial.status).toBe(201);
    expect((await call('DELETE', `${workspace}/lots/${batch.id}`)).status).toBe(409);
    const wrong = await addLot(otherId, { kind: 'serial', code: 'S-1', parent_lot_id: batch.id });
    expect(wrong.status).toBe(400);
  });

  it('changes and removes values, and deletes a lot', async () => {
    const lot = (await (
      await addLot(productId, {
        kind: 'batch',
        code: 'B-1',
        values: [{ attribute_id: expiry, value: '2027-01-31' }]
      })
    ).json()) as LotJson;
    const patched = await call('PATCH', `${workspace}/lots/${lot.id}`, {
      status: 'archived',
      values: [{ attribute_id: expiry, value: null }]
    });
    const body = (await patched.json()) as LotJson & { status: string };
    expect(body.status).toBe('archived');
    expect(body.values).toEqual([]);
    expect((await call('DELETE', `${workspace}/lots/${lot.id}`)).status).toBe(200);
    expect((await call('GET', `${workspace}/lots/${lot.id}`)).status).toBe(404);
  });

  it('pages through lots', async () => {
    for (const code of ['B-1', 'B-2', 'B-3']) await addLot(productId, { kind: 'batch', code });
    const first = (await (await call('GET', `${workspace}/lots?limit=2`)).json()) as {
      items: LotJson[];
      next: string | null;
    };
    expect(first.items).toHaveLength(2);
    const second = (await (
      await call('GET', `${workspace}/lots?limit=2&after=${first.next}`)
    ).json()) as { items: LotJson[]; next: string | null };
    expect(second.items).toHaveLength(1);
    expect(second.next).toBeNull();
  });

  it('deletes the lots of a deleted record', async () => {
    const lot = (await (await addLot(otherId, { kind: 'batch', code: 'B-1' })).json()) as LotJson;
    expect((await call('DELETE', `${workspace}/entities/${otherId}`)).status).toBe(200);
    expect(await db.lots.getLot('default', lot.id)).toBeNull();
  });

  describe('locales and channels of values', () => {
    let story: string;

    beforeEach(async () => {
      story = await create('attributes', {
        code: 'story',
        label: 'Story',
        type: 'text',
        config: {},
        group_ids: [groupId],
        localizable: true,
        scopable: true
      });
      const set = await call('PUT', `${workspace}/lot-kinds/serial`, { group_ids: [groupId] });
      expect(set.status).toBe(200);
    });

    const addLotWithValue = async (kind: string, scope: { locale?: string; channel?: string }) => {
      const response = await addLot(productId, {
        kind,
        code: 'L-1',
        values: [{ attribute_id: story, ...scope, value: 'x' }]
      });
      expect(response.status, await response.clone().text()).toBe(201);
      return ((await response.json()) as LotJson).id;
    };

    it('keeps a locale until the last value in it is removed', async () => {
      const added = await call('POST', `${workspace}/locales`, { code: 'de', label: 'German' });
      expect(added.status).toBe(201);
      const batch = await addLotWithValue('batch', { locale: 'de' });
      const serial = await addLotWithValue('serial', { locale: 'de' });
      const deleteLocale = async () => (await call('DELETE', `${workspace}/locales/de`)).status;
      const removeValue = async (id: string) => {
        const response = await call('PATCH', `${workspace}/lots/${id}`, {
          values: [{ attribute_id: story, locale: 'de', value: null }]
        });
        expect(response.status, await response.clone().text()).toBe(200);
      };

      expect(await deleteLocale()).toBe(409);
      await removeValue(batch);
      expect(await deleteLocale()).toBe(409);
      await removeValue(serial);
      expect(await deleteLocale()).toBe(200);
    });

    it('keeps a channel until the lot with a value for it is deleted', async () => {
      const added = await call('POST', `${workspace}/channels`, { code: 'web', label: 'Web' });
      expect(added.status, await added.clone().text()).toBe(201);
      const lot = await addLotWithValue('batch', { channel: 'web' });

      expect((await call('DELETE', `${workspace}/channels/web`)).status).toBe(409);
      expect((await call('DELETE', `${workspace}/lots/${lot}`)).status).toBe(200);
      expect((await call('DELETE', `${workspace}/channels/web`)).status).toBe(200);
    });
  });

  describe('bulk', () => {
    const bulk = async (lots: object[], dry_run = false) => {
      const response = await call('POST', `${workspace}/lots/bulk`, { lots, dry_run });
      expect(response.status, await response.clone().text()).toBe(200);
      return (await response.json()) as {
        results: { status: string; id?: string; error?: { code: string } }[];
        counts: Record<string, number>;
      };
    };
    const item = {
      match: { entity_id: '', kind: 'batch', code: 'B-1' },
      create: { entity_id: '', kind: 'batch', code: 'B-1' },
      values: [{ attribute_id: '', value: '2027-01-31' }]
    };

    it('creates, then leaves the same call unchanged', async () => {
      const lot = {
        ...item,
        match: { ...item.match, entity_id: productId },
        create: { ...item.create, entity_id: productId },
        values: [{ attribute_id: expiry, value: '2027-01-31' }]
      };
      expect((await bulk([lot])).counts['created']).toBe(1);
      expect((await bulk([lot])).counts['unchanged']).toBe(1);
      const changed = { ...lot, values: [{ attribute_id: expiry, value: '2028-01-31' }] };
      expect((await bulk([changed])).counts['updated']).toBe(1);
    });

    it('reports a failing lot and goes on', async () => {
      const result = await bulk([
        { match: { id: 'missing' } },
        {
          match: { entity_id: productId, kind: 'batch', code: 'B-2' },
          create: { entity_id: productId, kind: 'batch', code: 'B-2' }
        }
      ]);
      expect(result.results.map(entry => entry.status)).toEqual(['error', 'created']);
      expect(result.results[0]?.error?.code).toBe('not_found');
    });

    it('saves nothing in a dry run', async () => {
      const result = await bulk(
        [
          {
            match: { entity_id: productId, kind: 'batch', code: 'B-9' },
            create: { entity_id: productId, kind: 'batch', code: 'B-9' }
          }
        ],
        true
      );
      expect(result.counts['created']).toBe(1);
      expect(await db.lots.findByCode('default', productId, 'batch', 'B-9')).toBeNull();
    });
  });
});
