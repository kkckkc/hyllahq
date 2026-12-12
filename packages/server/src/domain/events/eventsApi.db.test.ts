import { randomUUID } from 'node:crypto';
import type { ChangeEvent, EventPage } from '@hyllahq/api-types/eventsContract';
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
const now = new Date();

let db: DatabaseAdapter;
let app: ReturnType<typeof createApp>;
let admin: string;
let typeId: string;
let name: string;
let price: string;
let pricing: string;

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

const call = (method: string, path: string, body?: unknown, cookie = admin) =>
  app.request(`/api${path}`, {
    method,
    headers: { 'content-type': 'application/json', cookie },
    body: body === undefined ? undefined : JSON.stringify(body)
  });

const base = '/workspaces/default';

type Held = {
  role: string;
  catalogs?: string[];
  locales?: string[];
  groups?: string[];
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
      attribute_groups: grant.groups ?? []
    })),
    now
  );
  return login(username);
};

const valuePath = (entity: string, attribute: string, locale: string) =>
  `${base}/entities/${entity}/values/${attribute}/${locale}/*`;

const put = async (entity: string, attribute: string, locale: string, value: unknown) =>
  expect((await call('PUT', valuePath(entity, attribute, locale), { value })).status).toBe(200);

const make = async (catalog_codes: string[]) => {
  const response = await call('POST', `${base}/entities`, {
    entity_type_id: typeId,
    catalog_codes
  });
  expect(response.status).toBe(201);
  return ((await response.json()) as { id: string }).id;
};

const head = async (cookie = admin) =>
  (
    (await (await call('GET', `${base}/events/head`, undefined, cookie)).json()) as {
      position: number;
    }
  ).position;

const page = async (query: string, cookie = admin) => {
  const response = await call('GET', `${base}/events${query}`, undefined, cookie);
  expect(response.status).toBe(200);
  return (await response.json()) as EventPage;
};

/** Every event after the position, a page at a time. */
const readAll = async (after: number, cookie = admin, limit = 100) => {
  const events: ChangeEvent[] = [];
  let position = after;
  for (;;) {
    const next = await page(`?after=${position}&limit=${limit}`, cookie);
    events.push(...next.events);
    position = next.position;
    if (!next.has_more) return { events, position };
  }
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
  for (const code of ['en', 'sv-SE']) {
    expect(
      (
        await call('POST', `${base}/locales`, {
          code,
          label: code,
          fallback_code: null
        })
      ).status
    ).toBe(201);
  }
  const group = async (code: string) =>
    (
      (await (await call('POST', `${base}/attribute-groups`, { code, label: code })).json()) as {
        id: string;
      }
    ).id;
  const copy = await group('copy');
  pricing = await group('pricing');
  const type = await call('POST', `${base}/entity-types`, {
    code: 'product',
    label: 'Product',
    base_group_ids: [copy, pricing]
  });
  typeId = ((await type.json()) as { id: string }).id;
  const attribute = async (body: Record<string, unknown>) =>
    (
      (await (await call('POST', `${base}/attributes`, { config: {}, ...body })).json()) as {
        id: string;
      }
    ).id;
  name = await attribute({
    code: 'name',
    label: 'Name',
    type: 'text',
    localizable: true,
    group_ids: [copy]
  });
  price = await attribute({
    code: 'cost',
    label: 'Cost',
    type: 'number',
    group_ids: [pricing]
  });
  for (const code of ['sweden', 'norway']) {
    expect((await call('POST', `${base}/catalogs`, { code, label: code })).status).toBe(201);
  }
});

afterEach(() => db.core.close());

describe('change feed API', () => {
  it('needs a signed in user who can enter the workspace', async () => {
    expect((await call('GET', `${base}/events`, undefined, '')).status).toBe(401);
    expect((await call('GET', '/workspaces/nope/events')).status).toBe(404);
    const outsider = await userWith('outsider', []);
    expect((await call('GET', `${base}/events`, undefined, outsider)).status).toBe(403);
  });

  it('lists record, value and configuration events in order, and resumes after a position', async () => {
    const start = await head();
    const id = await make(['sweden']);
    await put(id, name, 'en', 'Chair');
    expect((await call('PATCH', `${base}/catalogs/sweden`, { label: 'Sverige' })).status).toBe(200);
    const middle = await head();
    expect((await call('PATCH', `${base}/entities/${id}`, { status: 'archived' })).status).toBe(
      200
    );
    expect((await call('DELETE', `${base}/entities/${id}`)).status).toBe(200);

    const { events, position } = await readAll(start);
    expect(position).toBe(await head());
    expect(events.map(event => event.type)).toEqual([
      'record.created',
      'record.values_changed',
      'catalog.updated',
      'record.updated',
      'record.deleted'
    ]);
    const sequences = events.map(event => event.sequence);
    expect(sequences).toEqual([...sequences].sort((a, b) => a - b));
    expect(new Set(events.map(event => event.id)).size).toBe(events.length);

    const [created, values, catalog] = events;
    expect(created).toMatchObject({
      topic: 'records',
      subject: { kind: 'record', id }
    });
    expect(created!.changes).toContainEqual(
      expect.objectContaining({
        kind: 'catalog',
        target_key: 'sweden',
        new_value: true
      })
    );
    expect(values).toMatchObject({
      topic: 'values',
      changes: [
        expect.objectContaining({
          attribute: name,
          locale: 'en',
          channel: '*',
          value_source: 'ui',
          old_value: null
        })
      ]
    });
    expect(catalog).toMatchObject({
      topic: 'configuration',
      subject: { kind: 'catalog', id: 'sweden', label: 'Sverige' },
      changes: [
        expect.objectContaining({
          old_value: expect.objectContaining({ label: 'sweden' })
        })
      ]
    });

    // Resuming after a position gives what came after it, and nothing after the head
    const resumed = await readAll(middle);
    expect(resumed.events.map(event => event.type)).toEqual(['record.updated', 'record.deleted']);
    expect((await page(`?after=${position}`)).events).toEqual([]);
  });

  it('pages by whole change sets and reports whether there is more', async () => {
    const start = await head();
    // One request that makes a record with two values is one change set
    const response = await call('POST', `${base}/entities`, {
      entity_type_id: typeId,
      values: [
        { attribute_id: name, locale: 'en', channel: '*', value: 'Chair' },
        { attribute_id: price, locale: '*', channel: '*', value: 10 }
      ]
    });
    expect(response.status).toBe(201);
    expect((await call('PATCH', `${base}/catalogs/norway`, { label: 'Norge' })).status).toBe(200);

    const first = await page(`?after=${start}&limit=1`);
    expect(first.has_more).toBe(true);
    expect(first.events.map(event => event.type)).toEqual([
      'record.created',
      'record.values_changed'
    ]);
    expect(first.events[1]!.changes).toHaveLength(2);
    expect(new Set(first.events.map(event => event.sequence)).size).toBe(1);

    const second = await page(`?after=${first.position}&limit=1`);
    expect(second.has_more).toBe(false);
    expect(second.events.map(event => event.type)).toEqual(['catalog.updated']);
  });

  it('covers every kind of configuration and leaves out members and roles', async () => {
    const start = await head();
    expect(
      (
        await call('POST', `${base}/channels`, {
          code: 'web',
          label: 'Web',
          locale_codes: ['en']
        })
      ).status
    ).toBe(201);
    expect(
      (
        await call('POST', `${base}/category-trees`, {
          code: 'nav',
          label: 'Navigation',
          kind: 'channel',
          catalog_code: null
        })
      ).status
    ).toBe(201);
    expect((await call('PATCH', `${base}/attributes/${price}`, { label: 'Price' })).status).toBe(
      200
    );
    await userWith('someone', [{ role: 'viewer' }]);
    expect(
      (
        await call('POST', `${base}/roles`, {
          label: 'Reader',
          capabilities: ['workspace.view', 'data.view']
        })
      ).status
    ).toBe(201);

    const types = (await readAll(start)).events.map(event => event.type);
    expect(types).toEqual(['channel.created', 'category_tree.created', 'attribute.updated']);
  });

  it('shows a member only what they may see', async () => {
    const swe = await make(['sweden']);
    const nor = await make(['norway']);
    const start = await head();
    for (const id of [swe, nor]) {
      await put(id, name, 'en', 'Chair');
      await put(id, name, 'sv-SE', 'Stol');
      await put(id, price, '*', 10);
    }
    expect((await call('PATCH', `${base}/catalogs/sweden`, { label: 'Sverige' })).status).toBe(200);

    const changed = (events: ChangeEvent[]) =>
      events.flatMap(event =>
        event.topic === 'values'
          ? event.changes.map(
              change =>
                `${event.subject.id === swe ? 'swe' : 'nor'}:${change.attribute === name ? 'name' : 'price'}:${change.locale}`
            )
          : [event.type]
      );

    const sweden = await userWith('sweden', [{ role: 'viewer', catalogs: ['sweden'] }]);
    expect(changed((await readAll(start, sweden)).events)).toEqual([
      'swe:name:en',
      'swe:name:sv-SE',
      'swe:price:*',
      'catalog.updated'
    ]);

    const translator = await userWith('translator', [{ role: 'viewer', locales: ['sv-SE'] }]);
    expect(changed((await readAll(start, translator)).events)).toEqual([
      'swe:name:sv-SE',
      'swe:price:*',
      'nor:name:sv-SE',
      'nor:price:*',
      'catalog.updated'
    ]);

    const marketing = await userWith('marketing', [
      { role: 'viewer', catalogs: ['norway'], groups: [pricing] }
    ]);
    expect(changed((await readAll(start, marketing)).events)).toEqual([
      'nor:price:*',
      'catalog.updated'
    ]);

    // Without data.view only configuration is left, and the position still moves on
    const role = await call('POST', `${base}/roles`, {
      label: 'Enter only',
      capabilities: ['workspace.view']
    });
    expect(role.status).toBe(201);
    const reader = await userWith('reader', [{ role: ((await role.json()) as { id: string }).id }]);
    const onlyConfig = await readAll(start, reader);
    expect(changed(onlyConfig.events)).toEqual(['catalog.updated']);
    expect(onlyConfig.position).toBe(await head());
  });

  it('keeps showing a deleted record to a member of the catalogs it was in', async () => {
    const swe = await make(['sweden']);
    const start = await head();
    expect((await call('DELETE', `${base}/entities/${swe}`)).status).toBe(200);
    const sweden = await userWith('sweden', [{ role: 'viewer', catalogs: ['sweden'] }]);
    const norway = await userWith('norway', [{ role: 'viewer', catalogs: ['norway'] }]);
    expect((await readAll(start, sweden)).events.map(event => event.type)).toEqual([
      'record.deleted'
    ]);
    expect((await readAll(start, norway)).events).toEqual([]);
  });
});
