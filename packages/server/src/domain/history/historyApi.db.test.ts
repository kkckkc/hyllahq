import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../app';
import { argon2PasswordHasher } from '../../auth/argon2PasswordHasher';
import { createAuthProvider } from '../../auth/authProviderRegistry';
import { createJwtTokenService } from '../../auth/jwtTokenService';
import { loadServerConfig } from '../../config';
import { reconcileWorkspace } from '../categories/smartCategories';
import type { DatabaseAdapter } from '../../db/database';
import { createTestDatabase } from '../../db/contract-tests/createTestDatabase';
import { createAdminUser } from '../auth/createAdminUser';

const config = loadServerConfig({ JWT_SECRET: 'x'.repeat(32) });
const password = 'correct horse';

let db: DatabaseAdapter;
let app: ReturnType<typeof createApp>;
let admin: string;
let member: string;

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

beforeEach(async () => {
  db = await createTestDatabase();
  await createAdminUser(db, argon2PasswordHasher, {
    username: 'admin',
    password
  });
  const now = new Date();
  const memberUser = await db.auth.createUser({
    id: randomUUID(),
    username: 'member',
    email: null,
    display_name: 'member',
    auth_provider: 'local',
    password_hash: await argon2PasswordHasher.hash(password),
    is_active: true,
    is_admin: false,
    created_at: now,
    updated_at: now
  });
  await db.workspaces.setMemberRoles('default', memberUser.id, ['viewer'], new Date());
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
  member = await login('member');
});

afterEach(() => db.core.close());

const call = (method: string, path: string, body?: unknown, cookie = admin) =>
  app.request(`/api${path}`, {
    method,
    headers: { 'content-type': 'application/json', cookie },
    body: body === undefined ? undefined : JSON.stringify(body)
  });

const base = '/workspaces/default';

const post = async (path: string, body: unknown) => {
  const response = await call('POST', `${base}${path}`, body);
  expect(response.status).toBe(201);
  return (await response.json()) as { id: string };
};

type Version = {
  sequence: number;
  change_count: number;
  message: string | null;
};
type Change = {
  kind: string;
  target_key: string;
  old_value: unknown;
  new_value: unknown;
};

const versions = async (id: string, cookie = admin) => {
  const response = await call('GET', `${base}/entities/${id}/history`, undefined, cookie);
  expect(response.status).toBe(200);
  return ((await response.json()) as { items: Version[] }).items;
};

const setup = async () => {
  const group = await post('/attribute-groups', {
    code: 'general',
    label: 'General'
  });
  const title = await post('/attributes', {
    code: 'title',
    label: 'Title',
    type: 'text',
    config: {},
    group_ids: [group.id]
  });
  const type = await post('/entity-types', {
    code: 'product',
    label: 'Product',
    can_be_categorized: true,
    base_group_ids: [group.id],
    identifier_types: [
      { code: 'erp', label: 'ERP', format: 'text' },
      { code: 'gtin', label: 'GTIN', format: 'text' }
    ]
  });
  return { title, type };
};

const put = (entityId: string, attributeId: string, value: unknown) =>
  call('PUT', `${base}/entities/${entityId}/values/${attributeId}/*/*/*`, {
    value
  });

describe('version history API', () => {
  it('needs data.view in the workspace and a known record', async () => {
    const { type } = await setup();
    const entity = await post('/entities', { entity_type_id: type.id });
    const path = `${base}/entities/${entity.id}/history`;
    expect((await call('GET', path, undefined, '')).status).toBe(401);
    expect((await call('GET', path, undefined, member)).status).toBe(200);
    expect((await call('POST', `${path}/1/restore`, undefined, member)).status).toBe(403);
  });

  it('makes a create with its first values one version', async () => {
    const { title, type } = await setup();
    const entity = await post('/entities', {
      entity_type_id: type.id,
      values: [{ attribute_id: title.id, locale: '*', channel: '*', value: 'Shoe' }]
    });
    const list = await versions(entity.id);
    expect(list).toHaveLength(1);
    expect(list[0]!.change_count).toBeGreaterThan(1);
  });

  it('versions each change, and compares two versions as a net change', async () => {
    const { title, type } = await setup();
    const entity = await post('/entities', { entity_type_id: type.id });
    expect((await put(entity.id, title.id, 'Shoe')).status).toBe(200);
    expect((await put(entity.id, title.id, 'Boot')).status).toBe(200);
    expect((await put(entity.id, title.id, 'Sandal')).status).toBe(200);
    expect(
      (
        await call('PATCH', `${base}/entities/${entity.id}`, {
          status: 'archived'
        })
      ).status
    ).toBe(200);

    const list = await versions(entity.id);
    expect(list).toHaveLength(5);
    const [archived, sandal, boot, shoe, created] = list as [
      Version,
      Version,
      Version,
      Version,
      Version
    ];

    const compared = await call(
      'GET',
      `${base}/entities/${entity.id}/history-compare?from=${shoe.sequence}&to=${sandal.sequence}`
    );
    const { changes } = (await compared.json()) as { changes: Change[] };
    expect(changes).toEqual([
      expect.objectContaining({
        kind: 'value',
        old_value: { state: 'active', value: 'Shoe' },
        new_value: { state: 'active', value: 'Sandal' }
      })
    ]);

    const one = await call('GET', `${base}/entities/${entity.id}/history/${archived.sequence}`);
    const detail = (await one.json()) as { changes: Change[] };
    expect(detail.changes).toEqual([
      {
        kind: 'field',
        target_key: 'status',
        old_value: 'draft',
        new_value: 'archived'
      }
    ]);
    expect(boot.sequence).toBeGreaterThan(created.sequence);
    expect((await call('GET', `${base}/entities/${entity.id}/history/9999`)).status).toBe(404);
  });

  it('restores a version as a new version and keeps the earlier ones', async () => {
    const { title, type } = await setup();
    const entity = await post('/entities', { entity_type_id: type.id });
    expect((await put(entity.id, title.id, 'Shoe')).status).toBe(200);
    const [shoe] = await versions(entity.id);
    expect((await put(entity.id, title.id, 'Boot')).status).toBe(200);
    expect(
      (
        await call('PATCH', `${base}/entities/${entity.id}`, {
          status: 'archived'
        })
      ).status
    ).toBe(200);

    const restored = await call(
      'POST',
      `${base}/entities/${entity.id}/history/${shoe!.sequence}/restore`
    );
    expect(restored.status).toBe(200);
    const { sequence } = (await restored.json()) as { sequence: number };

    const list = await versions(entity.id);
    expect(list).toHaveLength(5);
    expect(list[0]).toMatchObject({
      sequence,
      message: `Restored version ${shoe!.sequence}`
    });

    const values = await call('GET', `${base}/entities/${entity.id}/values?locale=*&channel=*`);
    expect(await values.json()).toEqual([expect.objectContaining({ value: 'Shoe' })]);
    const current = await call('GET', `${base}/entities/${entity.id}`);
    expect(await current.json()).toMatchObject({ status: 'draft' });

    // Nothing differs now
    const again = await call('POST', `${base}/entities/${entity.id}/history/${sequence}/restore`);
    expect(await again.json()).toEqual({ sequence: null });
  });

  it('refuses to restore to before the record existed', async () => {
    const { type } = await setup();
    const entity = await post('/entities', { entity_type_id: type.id });
    expect(
      (
        await call('PATCH', `${base}/entities/${entity.id}`, {
          status: 'archived'
        })
      ).status
    ).toBe(200);
    const response = await call('POST', `${base}/entities/${entity.id}/history/1/restore`);
    expect(response.status).toBe(400);
  });

  it('refuses to restore an identifier whose type is gone', async () => {
    const { type } = await setup();
    const { id } = await post('/entities', { entity_type_id: type.id });
    const identifiers = `${base}/entities/${id}/identifiers`;
    await call('POST', identifiers, { system: 'erp', identifier: '42' });
    const held = (await versions(id))[0]!;
    await call('DELETE', `${identifiers}/erp/42`);
    const erp = `${base}/entity-types/${type.id}/identifier-types/erp`;
    expect((await call('DELETE', erp)).status).toBe(200);

    const restore = () => call('POST', `${base}/entities/${id}/history/${held.sequence}/restore`);
    const refused = await restore();
    expect(refused.status).toBe(400);
    expect(await refused.text()).toContain('cannot have erp identifiers');
    await post(`/entity-types/${type.id}/identifier-types`, {
      code: 'erp',
      label: 'ERP',
      format: 'text'
    });
    expect((await restore()).status).toBe(200);
    expect(await (await call('GET', identifiers)).json()).toMatchObject([{ id: '42' }]);
  });

  it('versions relations, categories and identifiers on the records they concern', async () => {
    const { type } = await setup();
    const a = await post('/entities', { entity_type_id: type.id });
    const b = await post('/entities', { entity_type_id: type.id });
    await post('/relation-types', { code: 'related', label: 'Related' });
    const relation = await post('/relations', {
      type_code: 'related',
      source_id: a.id,
      target_id: b.id
    });
    expect(
      (
        await call('POST', `${base}/entities/${a.id}/identifiers`, {
          system: 'erp',
          identifier: '42'
        })
      ).status
    ).toBe(200);

    const keys = async (id: string) => {
      const list = await versions(id);
      const out: Change[] = [];
      for (const version of list) {
        const detail = await call('GET', `${base}/entities/${id}/history/${version.sequence}`);
        out.push(...((await detail.json()) as { changes: Change[] }).changes);
      }
      return out;
    };
    expect((await keys(a.id)).map(c => c.kind)).toEqual(
      expect.arrayContaining(['relation', 'identifier'])
    );
    expect((await keys(b.id)).map(c => c.kind)).toContain('relation');

    // Restoring the version after creation removes both again
    const first = (await versions(a.id)).at(-1)!;
    expect(
      (await call('POST', `${base}/entities/${a.id}/history/${first.sequence}/restore`)).status
    ).toBe(200);
    expect((await call('GET', `${base}/entities/${a.id}/identifiers`)).status).toBe(200);
    expect(await db.relations.getRelation('default', relation.id)).toBeNull();
  });

  it('refuses to restore a relation that its type no longer allows', async () => {
    const { type } = await setup();
    const a = await post('/entities', { entity_type_id: type.id });
    const b = await post('/entities', { entity_type_id: type.id });
    await post('/relation-types', { code: 'related', label: 'Related' });
    const relation = await post('/relations', {
      type_code: 'related',
      source_id: a.id,
      target_id: b.id
    });
    const related = (await versions(a.id))[0]!;
    await call('DELETE', `${base}/relations/${relation.id}`);
    const change = (required: boolean) =>
      call('PATCH', `${base}/relation-types/related`, {
        fields: [{ key: 'note', label: 'Note', kind: 'text', required }]
      });
    const restore = () =>
      call('POST', `${base}/entities/${a.id}/history/${related.sequence}/restore`);

    expect((await change(true)).status).toBe(200);
    expect((await restore()).status).toBe(400);
    expect(await db.relations.getRelation('default', relation.id)).toBeNull();
    expect((await change(false)).status).toBe(200);
    expect((await restore()).status).toBe(200);
    expect(await db.relations.getRelation('default', relation.id)).not.toBeNull();
  });

  it('restores the state of a smart category from its criteria', async () => {
    const { type } = await setup();
    const entity = await post('/entities', { entity_type_id: type.id });
    await post('/category-trees', { code: 'master', label: 'Master', kind: 'master' });
    const category = await post('/category-trees/master/categories', {
      code: 'drafts',
      label: 'Drafts',
      rule: { entity_type_id: type.id, status: 'draft' }
    });
    const placed = async () => (await db.categories.listForEntity('default', entity.id)).length;
    const override = async () =>
      (await db.categories.getOverride('default', category.id, entity.id))?.kind ?? null;
    expect(await placed()).toBe(1);
    const [draft] = await versions(entity.id);
    await call('PATCH', `${base}/entities/${entity.id}`, { status: 'active' });
    await reconcileWorkspace(db, 'default');
    expect(await placed()).toBe(0);

    const restore = () =>
      call('POST', `${base}/entities/${entity.id}/history/${draft!.sequence}/restore`);
    expect((await restore()).status).toBe(200);
    expect(await placed()).toBe(1);
    // The status is what brought it back
    expect(await override()).toBeNull();

    expect(
      (await call('DELETE', `${base}/entities/${entity.id}/categories/${category.id}`)).status
    ).toBe(200);
    expect(await override()).toBe('exclude');
    expect((await restore()).status).toBe(200);
    expect(await override()).toBeNull();
    expect(await placed()).toBe(1);
  });

  /** A record with a title and a note, each edited once after a first version that sets both. */
  const twoValues = async () => {
    const { title, type } = await setup();
    const [group] = (await (await call('GET', `${base}/attribute-groups`)).json()) as {
      id: string;
    }[];
    const note = await post('/attributes', {
      code: 'note',
      label: 'Note',
      type: 'text',
      config: {},
      group_ids: [group!.id]
    });
    const entity = await post('/entities', {
      entity_type_id: type.id,
      values: [{ attribute_id: title.id, locale: '*', channel: '*', value: 'Shoe' }]
    });
    expect((await put(entity.id, title.id, 'Boot')).status).toBe(200);
    expect((await put(entity.id, note.id, 'New')).status).toBe(200);
    const [, , first] = await versions(entity.id);
    const path = `${base}/entities/${entity.id}`;
    const valuesNow = async () =>
      Object.fromEntries(
        (
          (await (await call('GET', `${path}/values?locale=*&channel=*`)).json()) as {
            attribute_id: string;
            value: unknown;
          }[]
        ).map(item => [item.attribute_id, item.value])
      );
    const restoreValue = (attributeId: string, sequence = first!.sequence, cookie = admin) =>
      call(
        'POST',
        `${path}/history/${sequence}/restore`,
        { target: { kind: 'value', target_key: `${attributeId}||||ui` } },
        cookie
      );
    return { title, note, entity, first: first!, path, valuesNow, restoreValue };
  };

  it('restores one value and leaves everything else', async () => {
    const { title, note, entity, first, valuesNow, restoreValue } = await twoValues();
    expect((await restoreValue(title.id, first.sequence, member)).status).toBe(403);

    const restored = await restoreValue(title.id);
    expect(restored.status, await restored.clone().text()).toBe(200);
    const { sequence } = (await restored.json()) as { sequence: number };
    expect(await valuesNow()).toEqual({ [title.id]: 'Shoe', [note.id]: 'New' });
    const list = await versions(entity.id);
    expect(list).toHaveLength(4);
    expect(list[0]).toMatchObject({
      sequence,
      change_count: 1,
      message: `Restored one value from version ${first.sequence}`
    });

    // As it was already, so there is no new version
    expect(await (await restoreValue(title.id)).json()).toEqual({ sequence: null });
    // It was not set then
    expect((await restoreValue(note.id)).status).toBe(200);
    expect(await valuesNow()).toEqual({ [title.id]: 'Shoe' });
  });

  it('summarizes versions, compares with now and shows the state of a version', async () => {
    const { title, note, first, path } = await twoValues();
    const list = (await (await call('GET', `${path}/history`)).json()) as {
      items: { summary: unknown[] }[];
    };
    expect(list.items.map(item => item.summary.length)).toEqual([1, 1, 3]);
    expect(list.items[0]!.summary).toEqual([
      { kind: 'value', target_key: `${note.id}||||ui`, action: 'added' }
    ]);
    expect(list.items[1]!.summary).toEqual([
      { kind: 'value', target_key: `${title.id}||||ui`, action: 'changed' }
    ]);

    const compared = await call('GET', `${path}/history-compare?from=${first.sequence}`);
    const { changes } = (await compared.json()) as { changes: Change[] };
    expect(changes.map(change => [change.target_key, change.old_value])).toEqual([
      [`${title.id}||||ui`, { state: 'active', value: 'Shoe' }],
      [`${note.id}||||ui`, null]
    ]);

    const state = await call('GET', `${path}/history/${first.sequence}/state`);
    expect(state.status, await state.clone().text()).toBe(200);
    const body = (await state.json()) as {
      complete: boolean;
      version: Version;
      items: { kind: string; target_key: string; value: unknown }[];
    };
    expect(body).toMatchObject({ complete: true, version: { sequence: first.sequence } });
    expect(body.items.filter(item => item.kind === 'value')).toEqual([
      {
        kind: 'value',
        target_key: `${title.id}||||ui`,
        value: { state: 'active', value: 'Shoe' }
      }
    ]);
    expect(body.items).toContainEqual({ kind: 'field', target_key: 'status', value: 'draft' });
    expect((await call('GET', `${path}/history/9999/state`)).status).toBe(404);
  });

  const read = async <T>(path: string, cookie = admin) => {
    const response = await call('GET', path, undefined, cookie);
    expect(response.status, await response.clone().text()).toBe(200);
    return (await response.json()) as T;
  };
  type Page = { items: (Version & { summary: unknown[] })[]; total: number };

  it('filters versions, their changes and comparisons by field', async () => {
    const { title, note, first, path } = await twoValues();
    const byTitle = await read<Page>(`${path}/history?field=TITL`);
    expect(byTitle.total).toBe(2);
    expect(byTitle.items.map(item => [item.change_count, item.summary])).toEqual([
      [1, [{ kind: 'value', target_key: `${title.id}||||ui`, action: 'changed' }]],
      [1, [{ kind: 'value', target_key: `${title.id}||||ui`, action: 'added' }]]
    ]);
    const second = await read<Page>(`${path}/history?field=title&limit=1&offset=1`);
    expect(second.total).toBe(2);
    expect(second.items.map(item => item.sequence)).toEqual([first.sequence]);

    const version = await read<{ version: Version; changes: Change[] }>(
      `${path}/history/${first.sequence}?field=title`
    );
    expect(version.version.change_count).toBe(1);
    expect(version.changes.map(change => change.target_key)).toEqual([`${title.id}||||ui`]);

    const compared = await read<{ changes: Change[] }>(
      `${path}/history-compare?from=${first.sequence}&field=note`
    );
    expect(compared.changes.map(change => change.target_key)).toEqual([`${note.id}||||ui`]);

    const status = await read<Page>(`${path}/history?field=tillstånd&field_kinds=field:status`);
    expect(status.items.map(item => item.sequence)).toEqual([first.sequence]);
    expect(await read<Page>(`${path}/history?field=nothing`)).toEqual({
      items: [],
      total: 0,
      releases: []
    });
  });

  it('filters by source, also within one version', async () => {
    const { title, note, entity, path } = await twoValues();
    const sequence = await db.values.nextSequence('default');
    const writer = { workspace_id: 'default', token: null, job: null, message: null };
    await db.values.createChangeSet({
      ...writer,
      id: 'mixed',
      sequence,
      actor: 'someone',
      source: 'ui',
      created_at: new Date()
    });
    const change = {
      change_set_id: 'mixed',
      workspace_id: 'default',
      entity_id: entity.id,
      kind: 'value' as const,
      old_value: null,
      new_value: { state: 'active', value: 'x' }
    };
    await db.history.insertChanges([
      { ...change, ordinal: 0, target_key: `${title.id}|en|||ui` },
      { ...change, ordinal: 1, target_key: `${note.id}||||rule:copy` }
    ]);

    const rules = await read<Page>(`${path}/history?source=rule`);
    expect(rules).toMatchObject({ total: 1, items: [{ sequence, change_count: 1 }] });
    const people = await read<Page>(`${path}/history?source=person`);
    expect(people.total).toBe(4);
    expect(people.items[0]).toMatchObject({ sequence, change_count: 1 });
    expect(await read<Page>(`${path}/history?source=import`)).toMatchObject({ total: 0 });
    const both = await read<Page>(`${path}/history?source=rule&field=title`);
    expect(both.total).toBe(0);
    const compared = await read<{ changes: Change[] }>(
      `${path}/history-compare?from=${sequence - 1}&source=rule`
    );
    expect(compared.changes.map(item => item.target_key)).toEqual([`${note.id}||||rule:copy`]);
    expect((await call('GET', `${path}/history?source=nobody`)).status).toBe(400);
  });

  it('exports what the filters leave, naming others only to who manages members', async () => {
    const { title, first, path } = await twoValues();
    const file = async (query: string, cookie = admin) => {
      const response = await call('GET', `${path}/history-export?${query}`, undefined, cookie);
      expect(response.status, await response.clone().text()).toBe(200);
      return response;
    };
    const csv = await file('format=csv&field=title');
    expect(csv.headers.get('content-type')).toContain('text/csv');
    expect(csv.headers.get('content-disposition')).toMatch(/history-.+\.csv/);
    const [header, ...lines] = (await csv.text()).trim().split('\r\n');
    expect(header).toContain('created_at,version,record_id,actor,actor_name');
    expect(lines).toHaveLength(2);

    const rows = async (cookie: string) =>
      (await (await file('format=jsonl', cookie)).text())
        .trim()
        .split('\n')
        .map(line => JSON.parse(line) as Record<string, unknown>);
    const all = await rows(admin);
    expect(all[1]).toMatchObject({
      field: 'Title',
      target_key: `${title.id}||||ui`,
      action: 'changed',
      old_value: { value: 'Shoe' },
      new_value: { value: 'Boot' }
    });
    expect(all.at(-1)).toMatchObject({ version: first.sequence });
    expect(all[0]!['actor_name']).toEqual(expect.any(String));
    const seen = await rows(member);
    expect(seen).toHaveLength(all.length);
    expect(seen.every(row => row['actor_name'] === null)).toBe(true);
    expect((await call('GET', `${path}/history-export?format=csv`, undefined, '')).status).toBe(
      401
    );
  });
});
