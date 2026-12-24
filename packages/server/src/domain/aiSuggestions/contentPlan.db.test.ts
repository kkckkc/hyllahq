import { randomUUID } from 'node:crypto';
import type { ContentGeneration } from '@hyllahq/api-types/channelsContract';
import type { Access } from '@hyllahq/api-types/permissions';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { createApp } from '../../app';
import { argon2PasswordHasher } from '../../auth/argon2PasswordHasher';
import { createAuthProvider } from '../../auth/authProviderRegistry';
import { createJwtTokenService } from '../../auth/jwtTokenService';
import { loadServerConfig } from '../../config';
import { createTestDatabase } from '../../db/contract-tests/createTestDatabase';
import type { DatabaseAdapter } from '../../db/database';
import { createAdminUser } from '../auth/createAdminUser';
import { CONTENT_PLAN_CHUNK, createContentPlanner } from './contentPlan';

const config = loadServerConfig({ JWT_SECRET: 'x'.repeat(32) });
const password = 'correct horse';
const base = '/workspaces/default';
const now = new Date();
const admin: Access = { isAdmin: true, grants: [] };
const generation: ContentGeneration = {
  tone: '',
  title: { attribute: 'web_title', max_length: 50 },
  description: null,
  bullets: null
};

let db: DatabaseAdapter;
let app: ReturnType<typeof createApp>;
let cookie: string;
let typeId: string;
let familyId: string;
let groupId: string;
let titleId: string;

const create = async (path: string, body: unknown) => {
  const response = await app.request(`/api${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie },
    body: JSON.stringify(body)
  });
  const parsed = await response.json();
  if (!response.ok) throw new Error(`${response.status}: ${JSON.stringify(parsed)}`);
  return parsed as { id: string } & Record<string, unknown>;
};

const record = async (body: object = {}) =>
  (await create(`${base}/entities`, { entity_type_id: typeId, ...body })).id;

const setTitle = async (id: string, locale: string, channel: string) => {
  const response = await app.request(
    `/api${base}/entities/${id}/values/${titleId}/${locale}/*/${channel}`,
    {
      method: 'PUT',
      headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify({ value: 'A title' })
    }
  );
  expect(response.status).toBe(200);
};

/** What the plan says about the title of each record. */
const states = async (
  ids: string[],
  { keepFallbacks = false, access = admin, channel = 'web' } = {}
) => {
  const planner = await createContentPlanner(db, access, 'default', {
    channel: (await db.locales.getChannel('default', channel))!,
    locale: 'sv',
    kinds: ['title'],
    generation,
    keepFallbacks
  });
  return (await planner.plan(ids)).map(plan => plan.states.title);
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
    .map(value => value.split(';')[0])
    .join('; ');
  for (const [code, fallback_code] of [
    ['en', null],
    ['sv', 'en']
  ] as const) {
    await db.locales.createLocale({
      workspace_id: 'default',
      code,
      label: code,
      fallback_code,
      enabled: true,
      created_at: now
    });
  }
  groupId = (await create(`${base}/attribute-groups`, { code: 'texts', label: 'Texts' })).id;
  titleId = (
    await create(`${base}/attributes`, {
      code: 'web_title',
      label: 'Web title',
      type: 'text',
      localizable: true,
      scopable: true,
      group_ids: [groupId],
      config: {}
    })
  ).id;
  const type = await create(`${base}/entity-types`, {
    code: 'product',
    label: 'Product',
    base_group_ids: [groupId]
  });
  typeId = type.id;
  familyId = type['default_family_id'] as string;
  await db.catalogs.createCatalog({
    workspace_id: 'default',
    code: 'outlet',
    label: 'Outlet',
    created_at: now
  });
  for (const [code, catalog_code] of [
    ['web', null],
    ['outlet_web', 'outlet']
  ]) {
    await create(`${base}/channels`, {
      code,
      label: code,
      catalog_code,
      locale_codes: ['sv', 'en'],
      content_generation: generation
    });
  }
});

afterEach(() => db.core.close());

it('tells values of the channel and locale from ones shown through a fallback', async () => {
  const [empty, own, shared, english] = [
    await record(),
    await record(),
    await record(),
    await record()
  ];
  await setTitle(own, 'sv', 'web');
  await setTitle(shared, 'sv', '*');
  await setTitle(english, 'en', 'web');
  const ids = [empty, own, shared, english];
  expect(await states(ids)).toEqual(['empty', 'has_value', 'empty', 'empty']);
  expect(await states(ids, { keepFallbacks: true })).toEqual([
    'empty',
    'has_value',
    'has_value',
    'has_value'
  ]);
});

it('leaves out values with an open suggestion, but not a decided one', async () => {
  const [open, rejected] = [await record(), await record()];
  for (const [entity_id, status] of [
    [open, 'proposed'],
    [rejected, 'rejected']
  ] as const) {
    await db.ai.insertProposal({
      id: randomUUID(),
      workspace_id: 'default',
      entity_id,
      attribute_id: titleId,
      locale: 'sv',
      catalog: '',
      channel: 'web',
      provider: 'acme.writer',
      model: 'model',
      value: 'Suggested',
      input: {},
      base_value: null,
      source_asset_id: null,
      source_name: null,
      source_evidence: null,
      status,
      requested_by: null,
      created_at: now,
      decided_by: null,
      decided_at: null
    });
  }
  expect(await states([open, rejected])).toEqual(['awaiting_review', 'empty']);
});

it('leaves out records that cannot hold the value', async () => {
  const plain = await create(`${base}/entity-types`, { code: 'plain', label: 'Plain' });
  const outsideFamily = await record({ entity_type_id: plain.id });
  const inCatalog = await record();
  await db.catalogs.setOverride('default', inCatalog, 'outlet', true);
  const elsewhere = await record();
  expect(await states([outsideFamily, 'unknown'])).toEqual(['unavailable', 'unavailable']);
  expect(await states([inCatalog, elsewhere], { channel: 'outlet_web' })).toEqual([
    'empty',
    'unavailable'
  ]);
});

it('leaves out a variant of a value that is edited on its parent', async () => {
  const size = await create(`${base}/attributes`, {
    code: 'size',
    label: 'Size',
    type: 'text',
    group_ids: [groupId],
    config: {}
  });
  const definition = await create(`${base}/families/${familyId}/variant-definitions`, {
    code: 'sizes',
    label: 'Sizes',
    levels: [{ label: 'Size', axes: [size.id], attributes: [] }]
  });
  const parent = await record({ variant_definition_id: definition.id });
  const variant = await record({ parent_id: parent, axis_values: { [size.id]: 'M' } });
  expect(await states([parent, variant])).toEqual(['empty', 'unavailable']);
});

it('leaves out values the user may not change', async () => {
  const id = await record();
  const limitedTo = (locales: string[]): Access => ({
    isAdmin: false,
    grants: [{ capabilities: ['data.view', 'data.edit'], scope: { locales } }]
  });
  expect(await states([id], { access: limitedTo(['sv']) })).toEqual(['empty']);
  expect(await states([id], { access: limitedTo(['en']) })).toEqual(['unavailable']);
});

it('plans more records than it looks at together, in order', async () => {
  const [first, last] = [await record(), await record()];
  await setTitle(last, 'sv', 'web');
  const ids = [...Array.from({ length: CONTENT_PLAN_CHUNK }, () => first), last];
  const planned = await states(ids);
  expect(planned).toHaveLength(ids.length);
  expect(planned.at(0)).toBe('empty');
  expect(planned.at(-1)).toBe('has_value');
});
