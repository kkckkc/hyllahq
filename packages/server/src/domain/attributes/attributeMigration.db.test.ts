import { randomUUID } from 'node:crypto';
import type { ChangeEvent } from '@hyllahq/api-types/eventsContract';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../app';
import { argon2PasswordHasher } from '../../auth/argon2PasswordHasher';
import { createAuthProvider } from '../../auth/authProviderRegistry';
import { createJwtTokenService } from '../../auth/jwtTokenService';
import { loadServerConfig } from '../../config';
import type { DatabaseAdapter } from '../../db/database';
import { createTestDatabase } from '../../db/contract-tests/createTestDatabase';
import { repositoryPrototype } from '../../db/contract-tests/repositoryPrototype';
import { createAdminUser } from '../auth/createAdminUser';
import { setValue } from '../values/valueService';
import { convertValue } from './attributeMigration';
import { conflictRevision } from '../conflicts/conflictRevision';
import type { ConflictDb } from '../conflicts/db/conflictsDatabase';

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

type Report = {
  applied?: boolean;
  blocking: boolean;
  value_count: number;
  convert_count: number;
  problems: {
    kind: string;
    entity_id?: string;
    locale?: string;
    message: string;
  }[];
};

const migrate = async (id: string, action: 'preview' | 'apply', body: Record<string, unknown>) => {
  const response = await call('POST', `${base}/attributes/${id}/${action}-migration`, body);
  expect(response.status).toBe(200);
  return (await response.json()) as Report;
};

const eventsAfter = async (after: number) => {
  const response = await call('GET', `${base}/events?after=${after}`);
  expect(response.status).toBe(200);
  return ((await response.json()) as { events: ChangeEvent[] }).events;
};

const setup = async (attribute: Record<string, unknown>) => {
  const group = await post('/attribute-groups', {
    code: 'general',
    label: 'General'
  });
  const created = await post('/attributes', {
    code: 'size',
    label: 'Size',
    group_ids: [group.id],
    ...attribute
  });
  const type = await post('/entity-types', {
    code: 'product',
    label: 'Product',
    base_group_ids: [group.id]
  });
  const entity = async () => (await post('/entities', { entity_type_id: type.id })).id;
  const set = async (entityId: string, value: unknown, locale = '*', channel = '*') =>
    expect(
      (
        await call(
          'PUT',
          `${base}/entities/${entityId}/values/${created.id}/${locale}/*/${channel}`,
          { value }
        )
      ).status
    ).toBe(200);
  const read = async () =>
    (await (await call('GET', `${base}/attributes/${created.id}`)).json()) as {
      type: string;
      localizable: boolean;
      config: unknown;
    };
  return { id: created.id, entity, set, read };
};

const setupLocalized = async () => {
  await db.locales.createLocale({
    workspace_id: 'default',
    code: 'sv',
    label: 'Swedish',
    fallback_code: null,
    enabled: true,
    created_at: new Date()
  });
  const { id, entity, set, read } = await setup({
    type: 'text',
    config: {},
    localizable: true
  });
  const record = await entity();
  await set(record, 'Shoes');
  await set(record, 'Skor', 'sv');
  return { id, record, read };
};

describe('convertValue', () => {
  it('converts between compatible types and refuses the rest', () => {
    expect(convertValue('text', 'number', '12.5')).toBe(12.5);
    expect(convertValue('text', 'number', 'twelve')).toBeUndefined();
    expect(convertValue('number', 'text', 7)).toBe('7');
    expect(convertValue('select', 'multi_select', 'red')).toEqual(['red']);
    expect(convertValue('multi_select', 'select', ['red', 'blue'])).toBeUndefined();
    expect(convertValue('multi_select', 'text', ['red', 'blue'])).toBe('red, blue');
    expect(convertValue('text', 'boolean', 'true')).toBe(true);
    expect(convertValue('price', 'text', { amount: 1 })).toBeUndefined();
  });
});

describe('attribute migration API', () => {
  it('requires the schema.edit capability', async () => {
    const { id } = await setup({ type: 'text', config: {} });
    const response = await call(
      'POST',
      `${base}/attributes/${id}/preview-migration`,
      { localizable: true },
      member
    );
    expect(response.status).toBe(403);
  });

  it('converts values to a new type, and discards only what the caller allows', async () => {
    const { id, entity, set, read } = await setup({ type: 'text', config: {} });
    const [first, second] = [await entity(), await entity()];
    const source = 'import:erp';
    await setValue(
      db,
      { workspaceId: 'default', job: 'run-1', rawRef: 'erp.csv row 2' },
      { entityId: first, attributeId: id, source },
      '12'
    );
    await set(second, 'twelve');
    const after = await db.events.headSequence('default');

    const request = { type: 'number', config: { decimals: 0 } };
    const preview = await migrate(id, 'preview', request);
    expect(preview).toMatchObject({
      blocking: false,
      value_count: 2,
      convert_count: 1
    });
    expect(preview.problems).toMatchObject([{ kind: 'incompatible_value', entity_id: second }]);
    expect((await read()).type).toBe('text');
    expect(await db.events.headSequence('default')).toBe(after);

    const refused = await migrate(id, 'apply', request);
    expect(refused.applied).toBe(false);
    expect((await read()).type).toBe('text');
    expect(await db.events.headSequence('default')).toBe(after);

    const applied = await migrate(id, 'apply', {
      ...request,
      discard_incompatible: true
    });
    expect(applied.applied).toBe(true);
    expect((await read()).type).toBe('number');

    const values = await (
      await call('GET', `${base}/entities/${first}/values?locale=*&channel=*`)
    ).json();
    expect(values).toMatchObject([{ attribute_id: id, value: 12 }]);
    expect(
      await (await call('GET', `${base}/entities/${second}/values?locale=*&channel=*`)).json()
    ).toEqual([]);
    expect(await db.values.listCandidates('default', [first])).toMatchObject([
      { source, state: 'active', value: 12, actor: null, job: 'run-1', raw_ref: 'erp.csv row 2' }
    ]);

    const events = await eventsAfter(after);
    const conversions = events.filter(
      event => event.type === 'record.values_changed' && event.subject.id === first
    );
    const change = {
      kind: 'value',
      target_key: `${id}||||${source}`,
      old_value: { state: 'active', value: '12' },
      new_value: { state: 'active', value: 12 }
    };
    expect(conversions).toMatchObject([
      {
        message: 'Attribute migration',
        changes: [{ ...change, attribute: id, locale: '*', channel: '*', value_source: source }]
      }
    ]);
    const sequence = conversions[0]!.sequence;
    expect(events).toContainEqual(
      expect.objectContaining({ type: 'attribute.migrated', sequence })
    );
    const history = await call('GET', `${base}/entities/${first}/history/${sequence}`);
    expect(history.status).toBe(200);
    expect(await history.json()).toMatchObject({
      version: { sequence, message: 'Attribute migration', change_count: 1 },
      changes: [change]
    });
    expect(await db.values.listChanges('default', sequence - 1, sequence)).toMatchObject([
      {
        entity_id: first,
        attribute_id: id,
        source,
        old_state: 'active',
        new_state: 'active',
        old_value: '12',
        new_value: 12
      }
    ]);

    const log = (await (
      await call('GET', `${base}/audit?target_id=${id}&action=migrate`)
    ).json()) as {
      items: {
        actor: string | null;
        message: string;
        schema_version: number;
        old_value: { type: string };
        new_value: {
          type: string;
          converted_values: number;
          discarded_values: number;
        };
      }[];
    };
    expect(log.items).toHaveLength(1);
    expect(log.items[0]).toMatchObject({
      message: 'Attribute migration',
      old_value: { type: 'text' },
      new_value: { type: 'number', converted_values: 1, discarded_values: 1 }
    });
    expect(log.items[0]!.actor).not.toBeNull();
  });

  it('rolls back a conversion and its events if recording history fails', async () => {
    const { id, entity, set, read } = await setup({ type: 'text', config: {} });
    const record = await entity();
    await set(record, '12');
    const after = await db.events.headSequence('default');
    const historyPath = `${base}/entities/${record}/history`;
    const before = await (await call('GET', historyPath)).json();
    const history = repositoryPrototype(db.history);
    const { insertChanges } = history;
    using historyWrite = vi.spyOn(history, 'insertChanges').mockImplementationOnce(async function (
      this: typeof history,
      rows
    ) {
      await insertChanges.call(this, rows);
      throw new Error('History write failed');
    });

    const request = { type: 'number', config: { decimals: 0 } };
    const failed = await call('POST', `${base}/attributes/${id}/apply-migration`, request);
    expect(failed.status).toBe(500);
    expect(historyWrite).toHaveBeenCalledOnce();
    expect((await read()).type).toBe('text');
    expect(await db.values.listCandidates('default', [record])).toMatchObject([{ value: '12' }]);
    expect(await db.values.getResolved('default', record)).toEqual({ [id]: { '||': '12' } });
    expect(await (await call('GET', historyPath)).json()).toEqual(before);
    expect(await db.events.headSequence('default')).toBe(after);
    expect(await eventsAfter(after)).toEqual([]);
    expect(await db.values.listChanges('default', after, after + 1)).toEqual([]);

    expect(await migrate(id, 'apply', request)).toMatchObject({ applied: true });
    expect((await eventsAfter(after)).map(event => event.type)).toEqual([
      'attribute.migrated',
      'record.values_changed'
    ]);
  });

  it('publishes the schema migration when converted values keep the same representation', async () => {
    const { id, entity, set } = await setup({ type: 'text', config: {} });
    const record = await entity();
    await set(record, 'same text');
    const after = await db.events.headSequence('default');

    expect(await migrate(id, 'apply', { type: 'rich_text', config: {} })).toMatchObject({
      applied: true,
      convert_count: 1
    });
    expect((await eventsAfter(after)).map(event => event.type)).toEqual(['attribute.migrated']);
    expect(await db.values.listChanges('default', after, after + 1)).toEqual([]);
  });

  describe('open value conflicts', () => {
    const raise = async (manual: string, upstream: string) => {
      const { id, entity, set } = await setup({ type: 'text', config: {} });
      const record = await entity();
      await set(record, manual);
      await setValue(
        db,
        { workspaceId: 'default', job: 'run-1' },
        { entityId: record, attributeId: id, source: 'import:erp' },
        upstream
      );
      const [conflict] = await db.conflicts.listConflicts('default', { status: 'open' });
      return { id, conflict: conflict! };
    };
    const toNumber = async (id: string) =>
      expect(
        await migrate(id, 'apply', {
          type: 'number',
          config: { decimals: 0 },
          discard_incompatible: true
        })
      ).toMatchObject({ applied: true });
    const resolve = (conflict: ConflictDb, resolution: string) =>
      call('POST', `${base}/conflicts/${conflict.id}/resolve`, {
        resolution,
        revision: conflictRevision(conflict.manual_value, conflict.upstream_value)
      });
    const statusOf = async (id: string) => (await db.conflicts.getConflict('default', id))?.status;
    const openConflicts = () => db.conflicts.listConflicts('default', { status: 'open' });

    it('keeps a conflict that still holds reviewable, in the new type', async () => {
      const { id, conflict } = await raise('10', '20');
      await toNumber(id);

      expect(await openConflicts()).toMatchObject([
        {
          id: conflict.id,
          manual_value: 10,
          upstream_value: 20,
          job: 'run-1',
          created_at: conflict.created_at
        }
      ]);
      // The values were converted, so what was shown before is no longer what would be accepted
      expect((await resolve(conflict, 'accept')).status).toBe(409);
      expect((await resolve((await openConflicts())[0]!, 'accept')).status).toBe(200);
    });

    it.each([
      { reason: 'the converted values are equal', manual: '10', upstream: '10.0' },
      { reason: 'the value set by hand is discarded', manual: 'ten', upstream: '20' },
      { reason: 'the upstream value is discarded', manual: '10', upstream: 'twenty' }
    ])('supersedes a conflict when $reason', async ({ manual, upstream }) => {
      const { id, conflict } = await raise(manual, upstream);
      await toNumber(id);

      expect(await openConflicts()).toEqual([]);
      expect(await statusOf(conflict.id)).toBe('superseded');
    });

    it('does not reopen a dismissed conflict', async () => {
      const { id, conflict } = await raise('10', '20');
      expect((await resolve(conflict, 'dismiss')).status).toBe(200);
      await toNumber(id);

      expect(await openConflicts()).toEqual([]);
      expect(await statusOf(conflict.id)).toBe('dismissed');
    });
  });

  it('blocks a type change without the settings of the new type, and a change that is none', async () => {
    const { id } = await setup({ type: 'text', config: {} });
    expect(await migrate(id, 'preview', { type: 'number' })).toMatchObject({
      blocking: true
    });
    expect(await migrate(id, 'preview', { localizable: false })).toMatchObject({
      blocking: true
    });
    expect(await migrate(id, 'apply', { type: 'number' })).toMatchObject({
      applied: false
    });
  });

  it('blocks a measurement family change during a locale migration', async () => {
    const config = { family: 'length', default_unit: 'cm' };
    const { id, entity, set, read } = await setup({ type: 'measurement', config });
    const record = await entity();
    const value = { amount: 10, unit: 'cm' };
    await set(record, value);

    const state = async () => ({
      definition: await read(),
      candidates: await db.values.listCandidates('default', [record]),
      resolved: await db.values.getResolved('default', record),
      eventSequence: await db.events.headSequence('default')
    });
    const before = await state();
    expect(before.candidates).toMatchObject([{ value, number: 0.1 }]);
    expect(before.resolved).toEqual({ [id]: { '||': value } });

    const request = { localizable: true, config: { family: 'weight', default_unit: 'kg' } };
    const report = {
      blocking: true,
      value_count: 1,
      convert_count: 0,
      problems: [{ kind: 'blocked', message: 'The unit family cannot be changed' }]
    };
    expect(await migrate(id, 'preview', request)).toEqual(report);
    expect(await state()).toEqual(before);
    expect(await migrate(id, 'apply', { ...request, discard_incompatible: true })).toEqual({
      ...report,
      applied: false
    });
    expect(await state()).toEqual(before);

    const allowed = { localizable: true, config: { ...config, default_unit: 'm' } };
    const preview = await migrate(id, 'preview', allowed);
    expect(preview).toEqual({ blocking: false, value_count: 1, convert_count: 0, problems: [] });
    expect(await migrate(id, 'apply', allowed)).toEqual({ ...preview, applied: true });
    expect(await read()).toMatchObject({ localizable: true, config: allowed.config });
    expect(await db.values.listCandidates('default', [record])).toEqual(before.candidates);
    expect(await db.values.getResolved('default', record)).toEqual(before.resolved);
  });

  const red = { code: 'red', label: 'Red' };
  const blue = { code: 'blue', label: 'Blue' };
  const width = { code: 'width', label: 'Width', kind: 'integer' };
  const height = { code: 'height', label: 'Height', kind: 'integer' };

  it.each([
    {
      type: 'select',
      current: { options: [red, blue] },
      next: { options: [blue] },
      message: 'Options cannot be removed, retire them instead: red'
    },
    {
      type: 'multi_select',
      current: { options: [red, blue] },
      next: { options: [blue] },
      message: 'Options cannot be removed, retire them instead: red'
    },
    {
      type: 'table',
      current: { columns: [width, height] },
      next: { columns: [height] },
      message: "Column 'width' cannot be removed"
    },
    {
      type: 'table',
      current: { columns: [width] },
      next: { columns: [{ ...width, kind: 'decimal' }] },
      message: "The kind of column 'width' cannot be changed"
    },
    {
      type: 'entity_reference',
      current: { entity_types: ['brand'], multiple: false },
      next: { entity_types: ['brand'], multiple: true },
      message: 'Whether several entities can be linked cannot be changed'
    },
    {
      type: 'entity_reference',
      current: { entity_types: ['brand'], multiple: false },
      next: { entity_types: ['missing'], multiple: false },
      message: "Entity type 'missing' not found"
    }
  ])('blocks channel migrations for $type: $message', async ({ type, current, next, message }) => {
    if (type === 'entity_reference') {
      await post('/entity-types', { code: 'brand', label: 'Brand' });
    }
    const { id, read } = await setup({ type, config: current });
    const before = await read();

    const patch = await call('PATCH', `${base}/attributes/${id}`, { config: next });
    expect(patch.status).toBe(400);
    expect(await patch.json()).toMatchObject({ message });

    const request = { type, scopable: true, config: next };
    const report = {
      blocking: true,
      value_count: 0,
      convert_count: 0,
      problems: [{ kind: 'blocked', message }]
    };
    expect(await migrate(id, 'preview', request)).toEqual(report);
    expect(await migrate(id, 'apply', request)).toEqual({ ...report, applied: false });
    expect(await read()).toEqual(before);
  });

  it('guards turning off locale settings, and lets localisation on without losing values', async () => {
    const { id, record, read } = await setupLocalized();

    const preview = await migrate(id, 'preview', { localizable: false });
    expect(preview.problems).toMatchObject([{ kind: 'misplaced_value', locale: 'sv' }]);
    expect((await migrate(id, 'apply', { localizable: false })).applied).toBe(false);
    expect((await read()).localizable).toBe(true);

    expect(
      (
        await migrate(id, 'apply', {
          localizable: false,
          discard_incompatible: true
        })
      ).applied
    ).toBe(true);
    expect((await read()).localizable).toBe(false);
    const remaining = (await (
      await call('GET', `${base}/entities/${record}/value-candidates`)
    ).json()) as { locale: string }[];
    expect(remaining.map(candidate => candidate.locale)).toEqual(['*']);

    const widen = await migrate(id, 'apply', { localizable: true });
    expect(widen).toMatchObject({ applied: true, problems: [] });
    expect((await read()).localizable).toBe(true);
  });

  it('keeps the original definition and values when a confirmed save fails validation', async () => {
    const { id, record, read } = await setupLocalized();
    const target = { localizable: false };
    const confirm = { migration: { discard_incompatible: true } };
    const patch = (body: unknown) => call('PATCH', `${base}/attributes/${id}`, body);
    const candidates = () => db.values.listCandidates('default', [record]);

    expect(await migrate(id, 'preview', target)).toMatchObject({
      blocking: false,
      problems: [{ kind: 'misplaced_value', locale: 'sv' }]
    });
    expect((await patch({ ...target, label: 'Product name' })).status).toBe(400);
    expect(
      (
        await patch({
          ...target,
          label: 'Product name',
          migration: { discard_incompatible: false }
        })
      ).status
    ).toBe(409);
    expect((await patch({ ...target, ...confirm, label: 'a'.repeat(201) })).status).toBe(400);

    expect(await read()).toMatchObject({ label: 'Size', localizable: true });
    expect(await candidates()).toEqual(
      expect.arrayContaining([expect.objectContaining({ locale: 'sv', value: 'Skor' })])
    );

    const saved = await patch({ ...target, ...confirm, label: 'Product name' });
    expect(saved.status).toBe(200);
    expect(await saved.json()).toMatchObject({ label: 'Product name', localizable: false });
    expect(await read()).toMatchObject({ label: 'Product name', localizable: false });
    expect(await candidates()).toMatchObject([{ locale: '', value: 'Shoes' }]);
  });

  it('rolls back migration writes when saving the rest of the definition fails', async () => {
    const { id, record, read } = await setupLocalized();
    const target = { localizable: false };
    expect(await migrate(id, 'preview', target)).toMatchObject({
      problems: [{ kind: 'misplaced_value', locale: 'sv' }]
    });
    const state = async () => ({
      definition: await read(),
      candidates: await db.values.listCandidates('default', [record]),
      projection: await db.values.getResolved('default', record),
      audit: await db.audit.listEntries({
        workspaceId: 'default',
        targetId: id,
        limit: 50,
        offset: 0
      })
    });
    const before = await state();

    using setGroups = vi
      .spyOn(repositoryPrototype(db.attributes), 'setAttributeGroups')
      .mockRejectedValueOnce(new Error('Group membership write failed'));
    const response = await call('PATCH', `${base}/attributes/${id}`, {
      ...target,
      migration: { discard_incompatible: true },
      label: 'Product name',
      group_ids: []
    });

    expect(response.status).toBe(500);
    expect(setGroups).toHaveBeenCalledWith('default', id, []);
    expect(await state()).toEqual(before);
  });
});
