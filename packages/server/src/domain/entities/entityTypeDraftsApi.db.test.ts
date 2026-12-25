import type { EntityType } from '@hyllahq/api-types/entityTypesContract';
import { afterEach, beforeEach, expect, it } from 'vitest';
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
const base = '/api/workspaces/default';
const typePath = '/entity-types';
const savePath = `${typePath}/save-draft`;
const identifier = { code: 'sku', label: 'SKU', format: 'text' };
const primary = { kind: 'identifier_type', code: 'sku' };
const role = { role: 'custom_image', kinds: null };

let db: DatabaseAdapter;
let app: ReturnType<typeof createApp>;
let cookie: string;

const call = (method: string, path: string, body?: unknown) =>
  app.request(base + path, {
    method,
    headers: { 'content-type': 'application/json', cookie },
    body: body === undefined ? undefined : JSON.stringify(body)
  });

const send = async <T>(method: string, path: string, body?: unknown) => {
  const response = await call(method, path, body);
  expect(response.ok, await response.clone().text()).toBe(true);
  return (await response.json()) as T;
};

const addAssetRole = () =>
  send('POST', '/asset-roles', { code: role.role, label: 'Custom image', kinds: ['image'] });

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
  expect(response.status).toBe(200);
  cookie = response.headers
    .getSetCookie()
    .map(value => value.split(';')[0])
    .join('; ');
});

afterEach(() => db.core.close());

it('rolls back changes across tabs and retries the same draft after a late validation failure', async () => {
  const { id } = await send<EntityType>('POST', typePath, { code: 'item', label: 'Item' });
  const draft = {
    target: { kind: 'update', id, settings: { label: 'New name' } },
    primary_identifier: primary,
    identifier_types: { create: [identifier], update: [], remove: [] },
    quality_criteria: {
      create: [
        { kind: 'image_count', weight: 1, channel: null, config: { min: 1, role_code: role.role } }
      ],
      update: [],
      remove: []
    }
  };
  const rejected = await call('POST', savePath, draft);
  expect(rejected.status, await rejected.clone().text()).toBe(400);
  const read = () => send<EntityType>('GET', `${typePath}/${id}`);
  expect(await read()).toMatchObject({
    label: 'Item',
    identifier_types: [],
    primary_identifier: null
  });
  expect(await db.quality.listCriteria('default', id)).toHaveLength(0);

  await addAssetRole();
  expect(await send<EntityType>('POST', savePath, draft)).toMatchObject({
    id,
    label: 'New name',
    identifier_types: [identifier],
    primary_identifier: primary
  });
  expect(await db.quality.listCriteria('default', id)).toHaveLength(1);
});

it('rolls back creation when a setting fails and lets the corrected draft create the type', async () => {
  const settings = { code: 'item', label: 'Item', identifier_types: [identifier] };
  const draft = { target: { kind: 'create', settings }, primary_identifier: primary };
  const rejected = await call('POST', savePath, {
    ...draft,
    title_attribute_id: 'missing'
  });
  expect(rejected.ok).toBe(false);
  expect(await db.entities.getEntityTypeByCode('default', settings.code)).toBeNull();
  const saved = await send<EntityType>('POST', savePath, draft);
  expect(saved).toMatchObject({ code: settings.code, primary_identifier: primary });
  expect(await db.entities.getDefaultFamily('default', saved.id)).not.toBeNull();
});

it('changes a plugin type’s asset roles while protecting its plugin-owned settings', async () => {
  const registry = createEntityTypeRegistry();
  registry.register('extension', { code: 'item', label: 'Extension item' });
  await registry.sync(db);
  const installed = await db.entities.getEntityTypeByCode('default', 'extension.item');
  const id = installed!.id;
  await addAssetRole();
  const asset_roles = [...installed!.asset_roles, role];
  const save = (settings: unknown) =>
    call('POST', savePath, { target: { kind: 'update', id, settings } });
  const rejected = await save({ asset_roles, label: 'Workspace name' });
  expect(rejected.status).toBe(403);
  expect((await db.entities.getEntityType('default', id))?.asset_roles).toEqual(
    installed!.asset_roles
  );
  const updated = await save({ asset_roles });
  expect(updated.status, await updated.clone().text()).toBe(200);
  expect(await updated.json()).toMatchObject({ label: installed!.label, asset_roles });
  await registry.sync(db);
  expect((await db.entities.getEntityType('default', id))?.asset_roles).toEqual(asset_roles);
});
