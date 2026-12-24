import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../app';
import { argon2PasswordHasher } from '../../auth/argon2PasswordHasher';
import { createAuthProvider } from '../../auth/authProviderRegistry';
import { createJwtTokenService } from '../../auth/jwtTokenService';
import { loadServerConfig } from '../../config';
import { createTestDatabase } from '../../db/contract-tests/createTestDatabase';
import type { DatabaseAdapter } from '../../db/database';
import * as auditService from '../audit/auditService';
import { createAdminUser } from '../auth/createAdminUser';

const config = loadServerConfig({ JWT_SECRET: 'x'.repeat(32) });
const password = 'correct horse';
const workspace = '/workspaces/default';

let db: DatabaseAdapter;
let app: ReturnType<typeof createApp>;
let admin: string;
let typeId: string;

const call = (method: string, path: string, body?: unknown, cookie = admin) =>
  app.request(`/api${path}`, {
    method,
    headers: { 'content-type': 'application/json', cookie },
    body: body === undefined ? undefined : JSON.stringify(body)
  });

const create = async (path: string, body: object) => {
  const response = await call('POST', `${workspace}/${path}`, body);
  expect(response.status, await response.clone().text()).toBe(201);
  return ((await response.json()) as { id: string }).id;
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
  await db.locales.createLocale({
    workspace_id: 'default',
    code: 'en',
    label: 'English',
    fallback_code: null,
    enabled: true,
    created_at: new Date()
  });

  typeId = await create('entity-types', { code: 'product', label: 'Product' });
});

afterEach(() => db.core.close());

const input = {
  entity_type: 'product',
  categories: ['ev'],
  channel: { code: 'battery_dpp', label: 'Battery passport', locale_codes: ['en'] }
};

type Report = {
  applied?: boolean;
  plan_hash: string;
  notes: string[];
  problems: { section: string; key: string; message: string }[];
  changes: { section: string; key: string; action: string }[];
};

const template = async (step: 'preview' | 'apply', body: object) => {
  const response = await call('POST', `${workspace}/passport-templates/battery/${step}`, body);
  expect(response.status, await response.clone().text()).toBe(200);
  return (await response.json()) as Report;
};

const applyTemplate = async (body: object = input) => {
  const { plan_hash, problems } = await template('preview', body);
  expect(problems).toEqual([]);
  return template('apply', { ...body, plan_hash });
};

const channelCodes = async () =>
  (await db.locales.listChannels('default')).map(channel => channel.code);

/** A value that fits an attribute of the template. */
const sampleOf = (type: string, config: Record<string, unknown>): unknown => {
  if (type === 'number') return 1;
  if (type === 'date') return '2027-02-01';
  if (type === 'select') return 'ev';
  if (type === 'multi_select') return [(config['options'] as { code: string }[])[0]!.code];
  if (type === 'measurement') return { amount: 20, unit: config['default_unit'] };
  if (type === 'table') {
    const columns = config['columns'] as {
      code: string;
      required?: boolean;
      kind: string;
      options?: { code: string }[];
    }[];
    const cellOf = ({ code, kind, options }: (typeof columns)[number]) => {
      if (options) return options[0]!.code;
      if (kind === 'decimal') return '1';
      return code === 'url' ? 'https://brand.example/doc' : 'a'.repeat(64);
    };
    return [
      Object.fromEntries(columns.filter(one => one.required).map(one => [one.code, cellOf(one)]))
    ];
  }
  if (config['pattern'] !== undefined) return 'SE';
  return config['format'] === 'url' ? 'https://brand.example/doc' : 'Text';
};

describe('battery passport template', () => {
  it('changes nothing in a preview', async () => {
    const before = await channelCodes();
    const report = await template('preview', input);
    expect(report.problems).toEqual([]);
    expect(
      report.changes.map(change => `${change.action} ${change.section}/${change.key}`)
    ).toEqual(
      expect.arrayContaining([
        'add channels/battery_dpp',
        'add families/product/battery_ev',
        'add attributes/battery_rated_capacity'
      ])
    );
    expect(await channelCodes()).toEqual(before);
    expect(await db.passports.listPassports('default')).toEqual([]);
  });

  it('creates a passport channel that is not public', async () => {
    expect((await applyTemplate()).applied).toBe(true);
    expect(await db.passports.getPassport('default', 'battery_dpp')).toMatchObject({
      public: false,
      gtin_attribute: null,
      serial_items: true
    });
  });

  it('lets batches and serial items carry the data of a battery, keeping what they had', async () => {
    const mine = await create('attribute-groups', { code: 'mine', label: 'Mine' });
    await db.lots.setKindGroups('default', 'serial', [mine]);
    expect((await template('preview', input)).notes.join()).toContain('individual batteries');
    expect(await db.lots.listKindGroups('default')).toHaveLength(1);
    await applyTemplate();
    await applyTemplate({ ...input, channel: { ...input.channel, code: 'battery_two' } });
    const item = (await db.attributes.listGroups('default')).find(
      ({ code }) => code === 'battery_passport_item'
    )!.id;
    expect(await db.lots.listKindGroups('default')).toEqual([
      { kind: 'batch', group_ids: [item] },
      { kind: 'serial', group_ids: [mine, item] }
    ]);
  });

  it('applies nothing when the workspace changed after the preview', async () => {
    const { plan_hash } = await template('preview', input);
    const group = await create('attribute-groups', { code: 'other', label: 'Other' });
    await create('attributes', {
      code: 'battery_chemistry',
      label: 'Chemistry',
      type: 'text',
      config: {},
      group_ids: [group]
    });
    expect((await template('apply', { ...input, plan_hash })).applied).toBe(false);
    expect(await channelCodes()).not.toContain('battery_dpp');
  });

  it('reports what is in the way', async () => {
    await applyTemplate();
    const { problems } = await template('preview', input);
    expect(problems).toMatchObject([{ section: 'channels', key: 'battery_dpp' }]);
    const second = { ...input, channel: { ...input.channel, code: 'battery_two' } };
    expect((await applyTemplate(second)).applied).toBe(true);
  });

  it('needs signing in', async () => {
    const response = await app.request(`/api${workspace}/passport-templates/battery/preview`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(input)
    });
    expect(response.status).toBe(401);
  });

  it('needs the right to edit the model', async () => {
    const viewer = await db.auth.createUser({
      id: randomUUID(),
      username: 'viewer',
      email: null,
      display_name: 'viewer',
      auth_provider: 'local',
      password_hash: await argon2PasswordHasher.hash(password),
      is_active: true,
      is_admin: false,
      created_at: new Date(),
      updated_at: new Date()
    });
    await db.workspaces.setMemberRoles('default', viewer.id, ['viewer'], new Date());
    const login = await app.request('/api/auth/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username: 'viewer', password })
    });
    const cookie = login.headers
      .getSetCookie()
      .map(part => part.split(';')[0])
      .join('; ');
    for (const step of ['preview', 'apply']) {
      const body = { ...input, plan_hash: 'x' };
      const path = `${workspace}/passport-templates/battery/${step}`;
      expect((await call('POST', path, body, cookie)).status).toBe(403);
    }
  });

  it('shows what a battery lacks until it is complete, and publishes it once public', async () => {
    const group = await create('attribute-groups', { code: 'ids', label: 'Ids' });
    await create('attributes', {
      code: 'gtin',
      label: 'GTIN',
      type: 'text',
      config: {},
      group_ids: [group]
    });
    await applyTemplate({ ...input, gtin_attribute: 'gtin' });
    const family = (await db.entities.listFamilies('default', typeId)).find(
      item => item.code === 'battery_ev'
    )!;
    const record = await create('entities', { entity_type_id: typeId, family_id: family.id });
    const required = new Set(
      (await db.requirements.listRequirements('default'))
        .filter(requirement => requirement.owner_id === family.id)
        .map(requirement => requirement.attribute_id)
    );
    const completeness = async () => {
      const response = await call('GET', `${workspace}/entities/${record}/completeness`);
      expect(response.status).toBe(200);
      return JSON.stringify(await response.json());
    };
    expect(await completeness()).toContain('"score":0');

    for (const attribute of await db.attributes.listAttributes('default', false)) {
      if (!required.has(attribute.id) && attribute.code !== 'gtin') continue;
      const value =
        attribute.code === 'gtin' ? '4006381333931' : sampleOf(attribute.type, attribute.config);
      const locale = attribute.localizable ? 'en' : '*';
      const set = await call(
        'PUT',
        `${workspace}/entities/${record}/values/${attribute.id}/${locale}/*/*`,
        { value }
      );
      expect(set.status, `${attribute.code}: ${await set.clone().text()}`).toBe(200);
    }
    expect(await completeness()).toContain('"score":100');

    const passport = `/api/public/passport/default/battery_dpp/${record}`;
    expect((await app.request(passport)).status).toBe(404);
    const { digital_link } = (await (
      await call('GET', `${workspace}/channels/battery_dpp/passport`)
    ).json()) as { digital_link: { gtin_attribute: string } };
    expect(digital_link.gtin_attribute).toBe('gtin');
    await call('PUT', `${workspace}/channels/battery_dpp/passport`, {
      enabled: true,
      public: true,
      digital_link
    });
    expect(await (await app.request(passport)).json()).toMatchObject({
      data: { gtin: '4006381333931', rated_capacity: 1, category: 'ev' }
    });
    const html = await (await app.request(`${passport}/page`)).text();
    expect(html).toContain('Rated capacity (Ah)');
    expect(html).toContain('Electric vehicle battery');
    expect(html).toContain('20 °C');
    const link = await app.request('/api/public/dl/default/battery_dpp/01/04006381333931', {
      redirect: 'manual'
    });
    expect(link.status).toBe(302);
  });
});

describe('importing with a step after it', () => {
  it('keeps nothing when the step fails', async () => {
    const { plan_hash } = await template('preview', input);
    const failing = vi
      .spyOn(auditService, 'recordAudit')
      .mockImplementation(async (_db, _context, entries) => {
        if (entries.some(entry => 'passport' in ((entry.new as object | undefined) ?? {}))) {
          throw new Error('No audit');
        }
      });
    const response = await call('POST', `${workspace}/passport-templates/battery/apply`, {
      ...input,
      plan_hash
    });
    failing.mockRestore();
    expect(response.status).toBe(500);
    expect(await channelCodes()).not.toContain('battery_dpp');
    expect(await db.passports.listPassports('default')).toEqual([]);
  });
});
