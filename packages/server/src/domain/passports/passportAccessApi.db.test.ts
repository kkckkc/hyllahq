import { AUDIENCE_ACCESS, PASSPORT_AUDIENCES } from '@hyllahq/api-types/passportAccess';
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
const workspace = '/workspaces/default';
const LEVELS = [
  'composition',
  'spare_parts',
  'dismantling',
  'safety',
  'test_reports',
  'individual_battery'
] as const;

let db: DatabaseAdapter;
let app: ReturnType<typeof createApp>;
let admin: string;
let record: string;
let other: string;
const attributes: Record<string, string> = {};

const call = (method: string, path: string, body?: unknown) =>
  app.request(`/api${path}`, {
    method,
    headers: { 'content-type': 'application/json', cookie: admin },
    body: body === undefined ? undefined : JSON.stringify(body)
  });

const ok = async (method: string, path: string, body?: unknown) => {
  const response = await call(method, path, body);
  expect(response.ok, await response.clone().text()).toBe(true);
  return (await response.json()) as never;
};
const create = async (path: string, body: object) =>
  ((await ok('POST', `${workspace}/${path}`, body)) as { id: string }).id;

const addChannel = async (code: string) => {
  await ok('POST', `${workspace}/channels`, {
    code,
    label: `Passport ${code}`,
    locale_codes: ['en'],
    attribute_mappings: ['origin', ...LEVELS].map(name => ({
      attribute_id: attributes[name],
      target_field: `field_${name}`,
      ...(name === 'origin' ? {} : { passport_access: name })
    })),
    templates: [{ target_field: 'summary', template: 'From {origin}[, made of {composition}]' }]
  });
  await publish(code, true);
};

const publish = (code: string, enabled: boolean) =>
  ok('PUT', `${workspace}/channels/${code}/passport`, {
    enabled,
    public: enabled,
    digital_link: {
      gtin_attribute: null,
      batch_attribute: null,
      serial_attribute: null,
      target_template: null
    }
  });

beforeEach(async () => {
  db = await createTestDatabase();
  await createAdminUser(db, argon2PasswordHasher, { username: 'admin', password: 'correct horse' });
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
    body: JSON.stringify({ username: 'admin', password: 'correct horse' })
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
  const group = await create('attribute-groups', { code: 'basics', label: 'Basics' });
  for (const code of ['origin', ...LEVELS]) {
    attributes[code] = await create('attributes', {
      code,
      label: `Label ${code}`,
      type: 'text',
      config: {},
      group_ids: [group]
    });
  }
  const type = await create('entity-types', { code: 'product', label: 'Product' });
  await db.entities.setEntityTypeGroups('default', type, [group]);
  record = await create('entities', { entity_type_id: type });
  other = await create('entities', { entity_type_id: type });
  for (const id of [record, other]) {
    for (const [code, attribute] of Object.entries(attributes)) {
      await ok('PUT', `${workspace}/entities/${id}/values/${attribute}/*/*/*`, {
        value: code === 'origin' ? 'Sweden' : `secret ${code}`
      });
    }
  }
  await addChannel('dpp');
});

afterEach(() => db.core.close());

const inAYear = () => new Date(Date.now() + 365 * 86_400_000).toISOString();
const accessPath = `${workspace}/channels/dpp/passport/access`;
type Issued = { id: string; code: string };
const issue = async (body: object = {}) =>
  (await ok('POST', accessPath, {
    name: 'Repairs Ltd',
    audience: 'repair',
    expires_at: inAYear(),
    ...body
  })) as Issued;

const address = (id = record, channel = 'dpp') => `/api/public/passport/default/${channel}/${id}`;
const read = (code?: string, path = address()) =>
  app.request(path, code === undefined ? {} : { headers: { authorization: `Bearer ${code}` } });
const post = (code: string, path = `${address()}/page`) =>
  app.request(path, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ code }).toString()
  });

describe('restricted passport data', () => {
  it('is in neither the public data nor the public page, nor in templated fields', async () => {
    const response = await read();
    expect(await response.json()).toMatchObject({
      data: { field_origin: 'Sweden', summary: 'From Sweden' }
    });
    expect(response.headers.get('cache-control')).toBe('public, max-age=300');
    expect(response.headers.get('vary')).toContain('authorization');
    for (const path of [address(), `${address()}/page`]) {
      const text = await (await read(undefined, path)).text();
      expect(text).toContain('Sweden');
      for (const level of LEVELS) {
        expect(text).not.toContain(`secret ${level}`);
        expect(text).not.toContain(`field_${level}`);
        expect(text).not.toContain(`Label ${level}`);
      }
    }
  });

  it('is read by each kind of reader as far as they are entitled to it', async () => {
    for (const audience of PASSPORT_AUDIENCES) {
      const { code } = await issue({ audience, records: [record] });
      const response = await read(code);
      expect(response.status).toBe(200);
      expect(response.headers.get('cache-control')).toBe('private, no-store');
      const { data } = (await response.json()) as { data: Record<string, unknown> };
      expect(Object.keys(data).sort(), audience).toEqual(
        ['field_origin', 'summary', ...AUDIENCE_ACCESS[audience].map(l => `field_${l}`)].sort()
      );
      expect(data['summary']).toBe(
        AUDIENCE_ACCESS[audience].includes('composition')
          ? 'From Sweden, made of secret composition'
          : 'From Sweden'
      );
    }
  });

  it('is shown on the page once a code is posted', async () => {
    const { code } = await issue({ audience: 'dismantler' });
    expect(await (await read(undefined, `${address()}/page`)).text()).toContain('name="code"');

    const opened = await post(code);
    expect(opened.status).toBe(200);
    expect(opened.headers.get('cache-control')).toBe('private, no-store');
    const html = await opened.text();
    expect(html).toContain('secret safety');
    expect(html).not.toContain('secret composition');
    expect(html).not.toContain(code);

    const refused = await post('hpa_"><b>nope');
    expect(refused.status).toBe(403);
    const text = await refused.text();
    expect(text).toContain('not valid');
    expect(text).not.toContain('secret');
    expect(text).not.toContain('<b>nope');
    expect((await post('')).status).toBe(403);
    expect((await post('x'.repeat(2000))).status).toBe(413);
  });

  it('is guarded on serial items too, with what is about one battery left out for all', async () => {
    const group = (await db.attributes.listGroups('default')).find(g => g.code === 'basics')!.id;
    await db.lots.setKindGroups('default', 'serial', [group]);
    await ok('PUT', `${workspace}/channels/dpp/passport`, {
      enabled: true,
      public: true,
      digital_link: {
        gtin_attribute: null,
        batch_attribute: null,
        serial_attribute: null,
        target_template: null
      },
      serial_items: true
    });
    const item = await create(`entities/${record}/lots`, {
      kind: 'serial',
      code: 'SN-1',
      values: Object.entries(attributes).map(([code, attribute_id]) => ({
        attribute_id,
        value: code === 'origin' ? 'Norway' : `own ${code}`
      }))
    });
    const path = `${address()}/items/${item}`;
    for (const open of [path, `${path}/page`]) {
      const text = await (await read(undefined, open)).text();
      expect(text).toContain('Norway');
      for (const level of LEVELS) {
        expect(text).not.toContain(`own ${level}`);
        expect(text).not.toContain(`secret ${level}`);
      }
    }

    for (const audience of PASSPORT_AUDIENCES) {
      const { code } = await issue({ audience, records: [record] });
      const { data } = (await (await read(code, path)).json()) as { data: object };
      // The code names the model, so it says nothing about which of its batteries was bought
      const levels = AUDIENCE_ACCESS[audience].filter(level => level !== 'individual_battery');
      expect(Object.keys(data).sort(), audience).toEqual(
        ['field_origin', 'summary', ...levels.map(level => `field_${level}`)].sort()
      );
      for (const level of levels) expect(data).toHaveProperty(`field_${level}`, `own ${level}`);
    }

    const { code } = await issue({ audience: 'dismantler' });
    const page = await (await post(code, `${path}/page`)).text();
    expect(page).toContain('own safety');
    expect(page).toContain('SN-1');
    const elsewhere = await issue({ records: [other] });
    expect((await read(elsewhere.code, path)).status).toBe(401);
  });

  it('is refused to a code that does not hold', async () => {
    await addChannel('dpp2');
    const expectRefused = async (code: string, id = record, channel = 'dpp') => {
      const response = await read(code, address(id, channel));
      expect(response.status).toBe(401);
      expect(await response.text()).not.toContain('Sweden');
      expect((await post(code, `${address(id, channel)}/page`)).status).toBe(403);
    };
    const { id, code } = await issue({ records: [record] });
    expect((await read(code)).status).toBe(200);
    await expectRefused('hpa_unknown');
    await expectRefused(code, other);
    await expectRefused(code, record, 'dpp2');

    await ok('DELETE', `${accessPath}/${id}`);
    await expectRefused(code);
    expect((await call('DELETE', `${accessPath}/${id}`)).status).toBe(404);

    const brief = await issue({ expires_at: new Date(Date.now() + 400).toISOString() });
    await new Promise(resolve => setTimeout(resolve, 450));
    await expectRefused(brief.code);
  });

  it('is not served when the passport is off', async () => {
    const { code } = await issue();
    await publish('dpp', false);
    expect((await read(code)).status).toBe(404);
    expect((await post(code)).status).toBe(404);
  });

  it('leaves other schemes of authorization to whoever they are for', async () => {
    const response = await app.request(address(), { headers: { authorization: 'Basic eDp5' } });
    expect(response.status).toBe(200);
  });

  it('stays restricted when a caller leaves out who sees it', async () => {
    const mappings = async () =>
      (await db.locales.getChannel('default', 'dpp'))!.attribute_mappings.map(m => [
        m.target_field,
        m.passport_access
      ]);
    const before = await mappings();
    await ok('PATCH', `${workspace}/channels/dpp`, {
      attribute_mappings: ['origin', ...LEVELS].map(name => ({
        attribute_id: attributes[name],
        target_field: `field_${name}`
      }))
    });
    expect(await mappings()).toEqual(before);
    expect(await (await read()).text()).not.toContain('secret');
  });
});

describe('access codes', () => {
  it('are listed without the code, with their use, and are in the audit log', async () => {
    const { id, code } = await issue();
    await read(code);
    const listed = await ok('GET', accessPath);
    expect(listed).toMatchObject([{ id, name: 'Repairs Ltd', audience: 'repair', records: [] }]);
    expect((listed as { last_used_at: string }[])[0]!.last_used_at).not.toBeNull();
    expect(JSON.stringify(listed)).not.toContain(code);
    const audit = JSON.stringify(await ok('GET', `${workspace}/audit`));
    expect(audit).toContain('passport_access');
    expect(audit).not.toContain(code);
    expect(audit).not.toContain('code_hash');
  });

  it('need a future expiry, known records, and records for a purchaser', async () => {
    const attempt = async (body: object) =>
      (await call('POST', accessPath, { name: 'x', audience: 'repair', ...body })).status;
    expect(await attempt({})).toBe(400);
    expect(await attempt({ expires_at: '2020-01-01T00:00:00.000Z' })).toBe(400);
    expect(await attempt({ expires_at: inAYear(), records: ['nope'] })).toBe(400);
    expect(await attempt({ expires_at: inAYear(), audience: 'purchaser' })).toBe(400);
    expect((await app.request(`/api${accessPath}`)).status).toBe(401);
  });
});
