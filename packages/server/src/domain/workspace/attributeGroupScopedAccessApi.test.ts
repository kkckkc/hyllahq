import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../app';
import { argon2PasswordHasher } from '../../auth/argon2PasswordHasher';
import { createAuthProvider } from '../../auth/authProviderRegistry';
import { createJwtTokenService } from '../../auth/jwtTokenService';
import { loadServerConfig } from '../../config';
import type { DatabaseAdapter } from '../../db/database';
import { createDatabase } from '../../db/factory';
import { createAdminUser } from '../auth/createAdminUser';

const config = loadServerConfig({ JWT_SECRET: 'x'.repeat(32) });
const password = 'correct horse';
const base = '/workspaces/default';
const now = new Date();

let db: DatabaseAdapter;
let app: ReturnType<typeof createApp>;
let admin: string;
let typeId: string;
/** Attributes: title (copy, localizable), blurb (copy and tech), weight (tech) */
let title: string;
let blurb: string;
let weight: string;
let copy: string;
let tech: string;
/** One record in Sweden, one in Norway */
let swe: string;
let nor: string;

const call = (method: string, path: string, body?: unknown, cookie = admin) =>
  app.request(`/api${path}`, {
    method,
    headers: { 'content-type': 'application/json', cookie },
    body: body === undefined ? undefined : JSON.stringify(body)
  });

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

type Held = {
  role: string;
  catalogs?: string[];
  locales?: string[];
  attribute_groups?: string[];
};

const userWith = async (username: string, grants: Held[]) => {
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
    grants.map(grant => ({
      role_id: grant.role,
      catalogs: grant.catalogs ?? [],
      locales: grant.locales ?? [],
      attribute_groups: grant.attribute_groups ?? []
    })),
    now
  );
  return { id: user.id, cookie: await login(username) };
};

const path = (entity: string, attribute: string, locale: string, channel = '*') =>
  `${base}/entities/${entity}/values/${attribute}/${locale}/${channel}`;

const make = async (catalog_codes: string[]) => {
  const response = await call('POST', `${base}/entities`, {
    entity_type_id: typeId,
    catalog_codes
  });
  expect(response.status).toBe(201);
  return ((await response.json()) as { id: string }).id;
};

const newGroup = async (code: string) => {
  const id = randomUUID();
  await db.attributes.createGroup({
    id,
    workspace_id: 'default',
    code,
    label: code,
    scope_kind: 'global',
    scope_id: null,
    sort_order: 0,
    sources: null,
    created_at: now,
    updated_at: now
  });
  return id;
};

beforeEach(async () => {
  db = await createDatabase({ driver: 'sqlite', path: ':memory:' });
  await createAdminUser(db, argon2PasswordHasher, {
    username: 'admin',
    password
  });
  app = createApp({
    passwordHasher: argon2PasswordHasher,
    db,
    config,
    authProvider: createAuthProvider('local', {
      db,
      passwordHasher: argon2PasswordHasher
    }),
    tokenService: createJwtTokenService(config.jwt)
  });
  admin = await login('admin');
  for (const [code, fallback] of [
    ['en', null],
    ['sv-SE', 'en']
  ] as const) {
    await db.locales.createLocale({
      workspace_id: 'default',
      code,
      label: code,
      fallback_code: fallback,
      enabled: true,
      created_at: now
    });
  }
  await db.locales.createChannel({
    workspace_id: 'default',
    code: 'web',
    label: 'Web',
    locale_codes: ['en', 'sv-SE'],
    catalog_code: null,
    category_trees: [],
    syndication_level: null,
    created_at: now
  });
  const type = await call('POST', `${base}/entity-types`, {
    code: 'product',
    label: 'Product'
  });
  typeId = ((await type.json()) as { id: string }).id;
  copy = await newGroup('copy');
  tech = await newGroup('tech');
  await db.entities.setEntityTypeGroups('default', typeId, [copy, tech]);
  const attribute = async (body: Record<string, unknown>) =>
    (
      (await (await call('POST', `${base}/attributes`, { config: {}, ...body })).json()) as {
        id: string;
      }
    ).id;
  title = await attribute({
    code: 'title',
    label: 'Title',
    type: 'text',
    localizable: true,
    group_ids: [copy]
  });
  blurb = await attribute({
    code: 'blurb',
    label: 'Blurb',
    type: 'text',
    group_ids: [copy, tech]
  });
  weight = await attribute({
    code: 'weight',
    label: 'Weight',
    type: 'text',
    group_ids: [tech]
  });
  for (const code of ['sweden', 'norway']) {
    await call('POST', `${base}/catalogs`, { code, label: code });
  }
  swe = await make(['sweden']);
  nor = await make(['norway']);
  for (const [id, label, tag] of [
    [swe, 'Chair', 'swe'],
    [nor, 'Table', 'nor']
  ]) {
    for (const [attributeId, locale, value] of [
      [title, 'en', label],
      [title, 'sv-SE', `${label} sv`],
      [blurb, '*', `blurb-${tag}`],
      [weight, '*', `weight-${tag}`]
    ]) {
      expect((await call('PUT', path(id!, attributeId!, locale!), { value })).status).toBe(200);
    }
  }
});

afterEach(() => db.core.close());

describe('roles limited to attribute groups', () => {
  it('edits attributes in its groups only', async () => {
    const { cookie } = await userWith('marketing', [{ role: 'editor', attribute_groups: [copy] }]);
    const put = (attribute: string, locale: string) =>
      call('PUT', path(swe, attribute, locale), { value: 'x' }, cookie);

    expect((await put(title, 'en')).status).toBe(200);
    expect((await put(title, 'sv-SE')).status).toBe(200);
    expect((await put(weight, '*')).status).toBe(403);
    expect((await call('DELETE', path(swe, weight, '*'), undefined, cookie)).status).toBe(403);
    expect((await call('DELETE', path(swe, title, 'en'), undefined, cookie)).status).toBe(200);
  });

  it('reaches an attribute in several groups through any of them', async () => {
    const { cookie } = await userWith('marketing', [{ role: 'editor', attribute_groups: [copy] }]);
    const { cookie: other } = await userWith('technical', [
      { role: 'editor', attribute_groups: [tech] }
    ]);
    expect((await call('PUT', path(swe, blurb, '*'), { value: 'x' }, cookie)).status).toBe(200);
    expect((await call('PUT', path(swe, blurb, '*'), { value: 'y' }, other)).status).toBe(200);
  });

  it('hides the values of other attributes on reads', async () => {
    const { cookie } = await userWith('marketing', [{ role: 'editor', attribute_groups: [copy] }]);
    const get = (attribute: string) => call('GET', path(swe, attribute, '*'), undefined, cookie);
    expect((await get(blurb)).status).toBe(200);
    expect((await get(weight)).status).toBe(403);

    const list = (await (
      await call('GET', `${base}/entities/${swe}/values?locale=en&channel=*`, undefined, cookie)
    ).json()) as { attribute_id: string }[];
    const ids = list.map(value => value.attribute_id);
    expect(ids).toContain(title);
    expect(ids).toContain(blurb);
    expect(ids).not.toContain(weight);

    const candidates = (await (
      await call('GET', `${base}/entities/${swe}/value-candidates`, undefined, cookie)
    ).json()) as { attribute_id: string }[];
    expect(candidates.map(c => c.attribute_id)).not.toContain(weight);
  });

  it('edits values only, never the record', async () => {
    const { cookie } = await userWith('marketing', [{ role: 'editor', attribute_groups: [copy] }]);
    expect((await call('GET', `${base}/entities/${swe}`, undefined, cookie)).status).toBe(200);
    expect(
      (await call('PATCH', `${base}/entities/${swe}`, { status: 'active' }, cookie)).status
    ).toBe(403);
    expect((await call('DELETE', `${base}/entities/${swe}`, undefined, cookie)).status).toBe(403);
    expect(
      (
        await call(
          'POST',
          `${base}/entities`,
          { entity_type_id: typeId, catalog_codes: ['sweden'] },
          cookie
        )
      ).status
    ).toBe(403);
  });

  it('combines with catalogs and locales: all must match', async () => {
    const { cookie } = await userWith('narrow', [
      {
        role: 'editor',
        catalogs: ['sweden'],
        locales: ['sv-SE'],
        attribute_groups: [copy]
      }
    ]);
    const put = (entity: string, attribute: string, locale: string) =>
      call('PUT', path(entity, attribute, locale), { value: 'x' }, cookie);

    expect((await put(swe, title, 'sv-SE')).status).toBe(200);
    expect((await put(swe, title, 'en')).status).toBe(403);
    expect((await put(swe, weight, 'sv-SE')).status).toBe(403);
    expect((await put(nor, title, 'sv-SE')).status).toBe(404);
  });

  it('does not mix the limits of different grants', async () => {
    const { cookie } = await userWith('mixed', [
      { role: 'editor', catalogs: ['sweden'] },
      { role: 'viewer', attribute_groups: [tech] }
    ]);
    const put = (entity: string, attribute: string) =>
      call('PUT', path(entity, attribute, '*'), { value: 'x' }, cookie);

    // Every group in Sweden, from the first grant
    expect((await put(swe, title)).status).toBe(200);
    // Norway can be seen at tech attributes, but a viewer cannot change them
    expect((await put(nor, weight)).status).toBe(403);
    expect((await call('GET', path(nor, weight, '*'), undefined, cookie)).status).toBe(200);
    expect((await call('GET', path(nor, title, 'en'), undefined, cookie)).status).toBe(403);
  });

  it('leaves other attributes out of search, titles and the history', async () => {
    const { cookie } = await userWith('technical', [{ role: 'editor', attribute_groups: [tech] }]);
    const search = async (q: string) =>
      (await (
        await call(
          'GET',
          `${base}/entities/search?entity_type_id=${typeId}&q=${encodeURIComponent(q)}&limit=50&offset=0`,
          undefined,
          cookie
        )
      ).json()) as { items: { entity: { id: string }; title: string }[] };

    // The title is in the copy group, which this user cannot read
    expect((await search('Chair')).items).toHaveLength(0);
    expect((await search('blurb-swe')).items.map(item => item.entity.id)).toEqual([swe]);

    const versions = (await (
      await call('GET', `${base}/entities/${swe}/history`, undefined, cookie)
    ).json()) as { items: { sequence: number }[] };
    const targets: string[] = [];
    for (const { sequence } of versions.items) {
      const response = await call(
        'GET',
        `${base}/entities/${swe}/history/${sequence}`,
        undefined,
        cookie
      );
      const body = (await response.json()) as {
        changes: { kind: string; target_key: string }[];
      };
      targets.push(
        ...body.changes.filter(c => c.kind === 'value').map(c => c.target_key.split('|')[0]!)
      );
    }
    expect(targets).toContain(weight);
    expect(targets).not.toContain(title);
  });

  it('leaves other attributes out of an export', async () => {
    const { cookie } = await userWith('technical', [{ role: 'editor', attribute_groups: [tech] }]);
    const response = await call('GET', `${base}/channels/web/export?locale=en`, undefined, cookie);
    expect(response.status).toBe(200);
    const text = await response.text();
    expect(text).toContain('weight-swe');
    expect(text).not.toContain('"Chair"');
  });
});

describe('giving members attribute group limited roles', () => {
  const set = (id: string, body: unknown) => call('PUT', `${base}/members/${id}`, body);

  it('shows the limit, and logs it', async () => {
    const { id } = await userWith('someone', [{ role: 'viewer' }]);
    const response = await set(id, {
      roles: ['viewer'],
      scoped_roles: [{ role: 'editor', attribute_groups: [copy] }]
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      roles: ['viewer'],
      scoped_roles: [{ role: 'editor', catalogs: [], locales: [], attribute_groups: [copy] }]
    });

    const events = (await (await call('GET', `${base}/audit?kind=member`)).json()) as {
      items: {
        new_value: { grants: { role: string; attribute_groups: string[] }[] };
      }[];
    };
    expect(events.items[0]?.new_value.grants).toContainEqual(
      expect.objectContaining({ role: 'editor', attribute_groups: ['copy'] })
    );
  });

  it('logs a change that only changes the groups', async () => {
    const { id } = await userWith('someone', []);
    await set(id, {
      scoped_roles: [{ role: 'editor', attribute_groups: [copy] }]
    });
    await set(id, {
      scoped_roles: [{ role: 'editor', attribute_groups: [tech] }]
    });
    const events = (await (await call('GET', `${base}/audit?kind=member`)).json()) as {
      items: unknown[];
    };
    expect(events.items).toHaveLength(2);
  });

  it('refuses an unknown group and a role that cannot be limited', async () => {
    const { id } = await userWith('someone', [{ role: 'viewer' }]);
    expect(
      (
        await set(id, {
          scoped_roles: [{ role: 'editor', attribute_groups: ['nope'] }]
        })
      ).status
    ).toBe(400);
    expect(
      (
        await set(id, {
          scoped_roles: [{ role: 'workspace_admin', attribute_groups: [copy] }]
        })
      ).status
    ).toBe(400);
  });

  it('does not count a group limited manager as the last manager', async () => {
    const { id } = await userWith('manager', [{ role: 'workspace_admin' }]);
    const response = await set(id, {
      scoped_roles: [{ role: 'editor', attribute_groups: [copy] }]
    });
    expect(response.status).toBe(409);
  });

  it('keeps a group from being deleted while a grant uses it', async () => {
    const { id } = await userWith('someone', []);
    await set(id, {
      scoped_roles: [{ role: 'editor', attribute_groups: [tech] }]
    });
    expect((await call('DELETE', `${base}/attribute-groups/${tech}`)).status).toBe(409);
  });
});
