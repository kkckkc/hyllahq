import { randomUUID } from 'node:crypto';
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

const path = (entity: string, attribute: string, locale: string, channel = '*', catalog = '*') =>
  `${base}/entities/${entity}/values/${attribute}/${locale}/${catalog}/${channel}`;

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
  db = await createTestDatabase();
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
    currency_codes: [],
    attribute_mappings: [],
    templates: [],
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
    scopable: true,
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
    const put = (entity: string, attribute: string, locale: string, catalog = 'sweden') =>
      call('PUT', path(entity, attribute, locale, '*', catalog), { value: 'x' }, cookie);

    expect((await put(swe, title, 'sv-SE')).status).toBe(200);
    // Norway shows the shared value too
    expect((await put(swe, title, 'sv-SE', '*')).status).toBe(403);
    expect((await put(swe, title, 'en')).status).toBe(403);
    expect((await put(swe, weight, 'sv-SE')).status).toBe(403);
    expect((await put(nor, title, 'sv-SE')).status).toBe(404);
  });

  it('does not mix the limits of different grants', async () => {
    const { cookie } = await userWith('mixed', [
      { role: 'editor', catalogs: ['sweden'] },
      { role: 'viewer', attribute_groups: [tech] }
    ]);
    const put = (entity: string, attribute: string, catalog = '*') =>
      call('PUT', path(entity, attribute, '*', '*', catalog), { value: 'x' }, cookie);

    // Every group in Sweden, from the first grant
    expect((await put(swe, title, 'sweden')).status).toBe(200);
    // Norway can be seen at tech attributes, but a viewer cannot change them
    expect((await put(nor, weight)).status).toBe(403);
    expect((await call('GET', path(nor, weight, '*'), undefined, cookie)).status).toBe(200);
    expect((await call('GET', path(nor, title, 'en'), undefined, cookie)).status).toBe(403);
  });

  it('does not tell of changes to other attributes by a history filter or export', async () => {
    const { cookie } = await userWith('marketing', [{ role: 'editor', attribute_groups: [copy] }]);
    const get = (query: string, who = cookie) =>
      call('GET', `${base}/entities/${swe}/${query}`, undefined, who);
    const hidden = await (await get('history?field=weight', admin)).json();
    expect(hidden).toMatchObject({ total: 1 });
    expect(await (await get('history?field=weight')).json()).toEqual({
      items: [],
      total: 0,
      releases: []
    });
    expect(await (await get('history?field=title')).json()).toMatchObject({ total: 2 });
    const text = await (await get('history-export?format=jsonl')).text();
    expect(text).toContain('Chair');
    expect(text).not.toContain('weight-swe');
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
    ).json()) as { items: { sequence: number; summary: { target_key: string }[] }[] };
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

    const state = (await (
      await call(
        'GET',
        `${base}/entities/${swe}/history/${versions.items[0]!.sequence}/state`,
        undefined,
        cookie
      )
    ).json()) as { items: { target_key: string }[] };
    for (const items of [state.items, versions.items.flatMap(version => version.summary)]) {
      const attributes = items.map(item => item.target_key.split('|')[0]);
      expect(attributes).toContain(weight);
      expect(attributes).not.toContain(title);
    }
  });

  it('matches search only on values one grant covers in full', async () => {
    const { cookie } = await userWith('mixed', [
      { role: 'editor', locales: ['sv-SE'], attribute_groups: [tech] },
      { role: 'viewer', locales: ['en'], attribute_groups: [copy] }
    ]);
    const search = async (q: string) =>
      (
        (await (
          await call(
            'GET',
            `${base}/entities/search?entity_type_id=${typeId}&q=${encodeURIComponent(q)}&limit=50&offset=0`,
            undefined,
            cookie
          )
        ).json()) as { items: { entity: { id: string } }[] }
      ).items.map(item => item.entity.id);

    expect(await search('Chair')).toEqual([swe]);
    // The Swedish title is at a locale of one grant and in a group of the other
    expect(await search('Chair sv')).toEqual([]);
  });

  it('holds each catalog to the groups of its own grant in search', async () => {
    const { cookie } = await userWith('split', [
      { role: 'editor', catalogs: ['sweden'], attribute_groups: [tech] },
      { role: 'viewer', catalogs: ['norway'], attribute_groups: [copy] }
    ]);
    const search = async (q: string) =>
      (
        (await (
          await call(
            'GET',
            `${base}/entities/search?entity_type_id=${typeId}&q=${q}&limit=50&offset=0`,
            undefined,
            cookie
          )
        ).json()) as { items: { entity: { id: string } }[] }
      ).items.map(item => item.entity.id);

    expect(await search('weight-swe')).toEqual([swe]);
    expect(await search('weight-nor')).toEqual([]);
    expect(await search('Table')).toEqual([nor]);
    expect(await search('Chair')).toEqual([]);
  });

  it('leaves other attributes out of an export', async () => {
    const { cookie } = await userWith('technical', [{ role: 'editor', attribute_groups: [tech] }]);
    const response = await call('GET', `${base}/channels/web/export?locale=en`, undefined, cookie);
    expect(response.status).toBe(200);
    const text = await response.text();
    expect(text).toContain('weight-swe');
    expect(text).not.toContain('"Chair"');
  });

  it('scopes structured product data to the channel, catalog, locale and attribute groups', async () => {
    expect(
      (
        await call('PATCH', `${base}/channels/web`, {
          attribute_mappings: [
            { attribute_id: title, target_field: 'name' },
            { attribute_id: blurb, target_field: 'description' },
            { attribute_id: weight, target_field: 'mpn' }
          ]
        })
      ).status
    ).toBe(200);
    const { cookie } = await userWith('marketing', [
      {
        role: 'viewer',
        catalogs: ['sweden'],
        locales: ['sv-SE'],
        attribute_groups: [copy]
      }
    ]);
    const path = (id: string, locale = 'sv-SE') =>
      `${base}/channels/web/products/${id}/structured-data?locale=${locale}`;
    const response = await call('GET', path(swe), undefined, cookie);
    expect(response.status, await response.clone().text()).toBe(200);
    expect(await response.json()).toEqual({
      '@context': 'https://schema.org',
      '@type': 'Product',
      name: 'Chair sv',
      sku: swe,
      description: 'blurb-swe'
    });
    expect((await call('GET', path(swe, 'en'), undefined, cookie)).status).toBe(403);
    expect((await call('GET', path(nor), undefined, cookie)).status).toBe(404);
    expect((await call('PATCH', `${base}/channels/web`, { catalog_code: 'norway' })).status).toBe(
      200
    );
    expect((await call('GET', path(swe), undefined, cookie)).status).toBe(404);
  });

  it('leaves other attributes out of a templated field', async () => {
    await db.core.transaction(async tx => {
      const channel = (await tx.locales.getChannel('default', 'web'))!;
      await tx.locales.updateChannel('default', 'web', {
        ...channel,
        templates: [{ target_field: 'headline', template: 'Item[ {title}]', locale_templates: {} }]
      });
    });
    const { cookie } = await userWith('technical', [{ role: 'editor', attribute_groups: [tech] }]);
    const response = await call('GET', `${base}/channels/web/export?locale=en`, undefined, cookie);
    const text = await response.text();
    expect(text).toContain('"headline":"Item"');
    expect(text).not.toContain('Chair');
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

describe('grants combining locales and attribute groups', () => {
  /** In the tech group and localizable, the counterpart of title in the copy group */
  let note: string;
  let cookie: string;

  const read = async <T>(url: string, as = cookie) => {
    const response = await call('GET', `${base}${url}`, undefined, as);
    expect(response.status).toBe(200);
    return (await response.json()) as T;
  };

  type Value = {
    attribute_id: string;
    value: string;
    fallback: { locale: string } | null;
    precedence: { candidates: { locale: string }[] };
  };
  const valuesAt = async (locale: string, entity = swe) =>
    new Map(
      (await read<Value[]>(`/entities/${entity}/values?locale=${locale}&channel=*`)).map(value => [
        value.attribute_id,
        value
      ])
    );

  /** Title at en and note at sv-SE are covered; title at sv-SE and note at en are not */
  const expectCovered = (addresses: string[]) => {
    expect(addresses).toContain(`${title}@en`);
    expect(addresses).toContain(`${note}@sv-SE`);
    expect(addresses).not.toContain(`${title}@sv-SE`);
    expect(addresses).not.toContain(`${note}@en`);
  };

  beforeEach(async () => {
    const response = await call('POST', `${base}/attributes`, {
      code: 'note',
      label: 'Note',
      type: 'text',
      config: {},
      localizable: true,
      group_ids: [tech]
    });
    note = ((await response.json()) as { id: string }).id;
    for (const locale of ['en', 'sv-SE']) {
      await call('PUT', path(swe, note, locale), { value: `Note ${locale}` });
    }
    ({ cookie } = await userWith('mixed', [
      { role: 'editor', locales: ['sv-SE'], attribute_groups: [tech] },
      { role: 'viewer', locales: ['en'], attribute_groups: [copy] }
    ]));
  });

  it('lists only the candidates one grant covers', async () => {
    const candidates = await read<{ attribute_id: string; locale: string }[]>(
      `/entities/${swe}/value-candidates`
    );
    expectCovered(candidates.map(c => `${c.attribute_id}@${c.locale}`));
  });

  it('resolves from covered values only, falling back to those that are', async () => {
    const swedish = await valuesAt('sv-SE');
    expect(swedish.get(title)).toMatchObject({ value: 'Chair', fallback: { locale: 'en' } });
    expect(swedish.get(title)?.precedence.candidates.map(c => c.locale)).not.toContain('sv-SE');
    expect(swedish.get(note)).toMatchObject({ value: 'Note sv-SE', fallback: null });

    const english = await valuesAt('en');
    expect(english.get(title)?.value).toBe('Chair');
    expect(english.has(note)).toBe(false);
  });

  it('refuses a single value no one grant covers', async () => {
    const get = (attribute: string, locale: string) =>
      call('GET', path(swe, attribute, locale), undefined, cookie);
    expect((await get(title, 'en')).status).toBe(200);
    expect((await get(title, 'sv-SE')).status).toBe(403);
    expect((await get(note, 'sv-SE')).status).toBe(200);
    expect((await get(note, 'en')).status).toBe(403);
  });

  it('exports a channel with covered values only', async () => {
    const exported = async (locale: string) =>
      (await call('GET', `${base}/channels/web/export?locale=${locale}`, undefined, cookie)).text();
    const swedish = await exported('sv-SE');
    expect(swedish).toContain('"Chair"');
    expect(swedish).not.toContain('Chair sv');
    expect(swedish).toContain('Note sv-SE');
    expect(await exported('en')).not.toContain('Note en');
  });

  it('returns covered values in bulk reads and history', async () => {
    const { items } = await read<{
      items: { id: string; values: { attribute_id: string; locale: string }[] }[];
    }>('/records');
    expectCovered(
      items.find(item => item.id === swe)!.values.map(v => `${v.attribute_id}@${v.locale}`)
    );

    const versions = await read<{ items: { sequence: number }[] }>(`/entities/${swe}/history`);
    const targets: string[] = [];
    for (const { sequence } of versions.items) {
      const version = await read<{ changes: { kind: string; target_key: string }[] }>(
        `/entities/${swe}/history/${sequence}`
      );
      for (const change of version.changes.filter(c => c.kind === 'value')) {
        const [attribute, locale] = change.target_key.split('|');
        targets.push(`${attribute}@${locale}`);
      }
    }
    expectCovered(targets);
  });

  it('keeps the grants of different catalogs apart', async () => {
    const split = await userWith('split', [
      { role: 'editor', catalogs: ['sweden'], attribute_groups: [tech] },
      { role: 'viewer', catalogs: ['norway'], attribute_groups: [copy] }
    ]);
    cookie = split.cookie;
    const inSweden = await valuesAt('en', swe);
    expect([inSweden.has(weight), inSweden.has(title)]).toEqual([true, false]);
    const inNorway = await valuesAt('en', nor);
    expect([inNorway.has(weight), inNorway.has(title)]).toEqual([false, true]);
  });
});
