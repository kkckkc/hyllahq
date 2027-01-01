import { randomUUID } from 'node:crypto';
import type { HomeActivity, HomeAttention, HomeChannel } from '@hyllahq/api-types/homeContract';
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
let typeId: string;
/** Complete; in Sweden. */
let swe: string;
/** Complete but rejected by the web; in Norway. */
let nor: string;
/** Incomplete; in no catalog. */
let loose: string;

const call = (method: string, path: string, body?: unknown, cookie = admin) =>
  app.request(`/api${path}`, {
    method,
    headers: { 'content-type': 'application/json', cookie },
    body: body === undefined ? undefined : JSON.stringify(body)
  });

const get = async <T>(path: string, cookie = admin) => {
  const response = await call('GET', path, undefined, cookie);
  expect(response.status).toBe(200);
  return (await response.json()) as T;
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

/** A user holding a role limited to the catalogs given. */
const userWith = async (username: string, role: string, catalogs: string[]) => {
  const user = await db.auth.createUser({
    id: randomUUID(),
    username,
    email: null,
    display_name: username,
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
    [{ role_id: role, catalogs, locales: [], attribute_groups: [] }],
    now
  );
  return login(username);
};

const make = async (catalog_codes: string[], filled: number) => {
  const response = await call('POST', `${base}/entities`, {
    entity_type_id: typeId,
    catalog_codes
  });
  expect(response.status).toBe(201);
  const { id } = (await response.json()) as { id: string };
  // Completeness is stored as the service would score it
  await db.completeness.replaceForEntity('default', id, [
    { channel: 'web', locale: '', required: 1, filled, missing: filled === 1 ? [] : ['a'] }
  ]);
  return id;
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
  admin = await login('admin');
  const type = await call('POST', `${base}/entity-types`, { code: 'product', label: 'Product' });
  typeId = ((await type.json()) as { id: string }).id;
  for (const code of ['sweden', 'norway']) {
    await call('POST', `${base}/catalogs`, { code, label: code });
  }
  await db.locales.createChannel({
    workspace_id: 'default',
    code: 'web',
    label: 'Web',
    catalog_code: null,
    locale_codes: [],
    category_trees: [],
    syndication_level: null,
    currency_codes: [],
    attribute_mappings: [],
    templates: [],
    created_at: now
  });
  swe = await make(['sweden'], 1);
  nor = await make(['norway'], 1);
  loose = await make([], 0);
  await db.rejections.createRejections([
    {
      id: randomUUID(),
      workspace_id: 'default',
      channel_code: 'web',
      entity_id: nor,
      locale: '',
      field: 'gtin',
      code: null,
      reason: 'Invalid GTIN',
      created_at: now
    }
  ]);
});

afterEach(() => db.core.close());

describe('home attention', () => {
  it('counts what waits for the caller', async () => {
    expect(await get<HomeAttention>(`${base}/home/attention`)).toEqual({
      change_requests: 0,
      ai_proposals: 0,
      ai_tags: 0,
      ai_classifications: 0,
      conflicts: 0,
      rejected_records: 1,
      licences_expiring: 0
    });
  });

  it('counts only the records a limited user can view', async () => {
    const swedish = await userWith('sv', 'editor', ['sweden']);
    expect((await get<HomeAttention>(`${base}/home/attention`, swedish)).rejected_records).toBe(0);
    const norwegian = await userWith('no', 'editor', ['norway']);
    expect((await get<HomeAttention>(`${base}/home/attention`, norwegian)).rejected_records).toBe(
      1
    );
  });
});

describe('home channels', () => {
  it('shows how many records are valid and rejected, and the latest delivery', async () => {
    const target = {
      id: randomUUID(),
      workspace_id: 'default',
      channel_code: 'web',
      name: 'Shop',
      method: 'http' as const,
      format: 'json' as const,
      locale: '',
      follows: 'live' as const,
      send: 'everything' as const,
      config: { url: 'https://example.com/hook' },
      validation_rules: [],
      output_template: null,
      assets: 'none' as const,
      gdsn: null,
      amazon: null,
      merchant: null,
      fast_path: null,
      secret_encrypted: null,
      enabled: true,
      owner_user_id: (await db.auth.getUserByUsername('admin'))!.id,
      reach: null,
      created_at: now,
      updated_at: now
    };
    await db.deliveries.createTarget(target);
    await db.deliveries.createRun({
      id: randomUUID(),
      target_id: target.id,
      release_id: null,
      job_run_id: null,
      trigger_kind: 'manual',
      delist: false,
      fast_path: false,
      history_sequence: null,
      reason: null,
      live_run_id: null,
      content_hash: null,
      status: 'succeeded',
      content: null,
      records: 3,
      removed_records: 0,
      rejected_records: 0,
      validation_reach: null,
      bytes: 10,
      file_id: null,
      written_path: null,
      error: null,
      created_at: now,
      started_at: now,
      finished_at: now
    });

    expect(await get<HomeChannel[]>(`${base}/home/channels`)).toEqual([
      {
        channel: 'web',
        records: 3,
        valid: 1,
        rejected: 1,
        last_delivery: {
          target: 'Shop',
          status: 'succeeded',
          records: 3,
          finished_at: now.toISOString()
        }
      }
    ]);
  });

  it('counts only the records a limited user can view', async () => {
    const swedish = await userWith('sv', 'editor', ['sweden']);
    expect(await get<HomeChannel[]>(`${base}/home/channels`, swedish)).toEqual([
      { channel: 'web', records: 1, valid: 1, rejected: 0, last_delivery: null }
    ]);
  });

  it('leaves out archived records', async () => {
    await call('PATCH', `${base}/entities/${loose}`, { status: 'archived' });
    expect((await get<HomeChannel[]>(`${base}/home/channels`))[0]).toMatchObject({
      records: 2,
      valid: 1
    });
  });
});

describe('home activity', () => {
  it('lists recent changes newest first, only those the caller can see', async () => {
    const all = await get<HomeActivity[]>(`${base}/home/activity`);
    const records = all.filter(item => item.subject.kind === 'record');
    expect(records.map(item => item.subject.id)).toEqual([loose, nor, swe]);
    expect(records[0]).toMatchObject({
      kind: 'record',
      type: 'record.created',
      actor: 'admin',
      records: 1,
      subject: { entity_type_id: typeId },
      job: null
    });

    const swedish = await userWith('sv', 'editor', ['sweden']);
    const seen = await get<HomeActivity[]>(`${base}/home/activity`, swedish);
    expect(
      seen.filter(item => item.subject.kind === 'record').map(item => item.subject.id)
    ).toEqual([swe]);
  });
});
