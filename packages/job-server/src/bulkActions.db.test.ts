import { randomUUID } from 'node:crypto';
import { createApp } from '@hyllahq/server/app';
import { argon2PasswordHasher } from '@hyllahq/server/auth/argon2PasswordHasher';
import { createAuthProvider } from '@hyllahq/server/auth/authProviderRegistry';
import { createJwtTokenService } from '@hyllahq/server/auth/jwtTokenService';
import { loadServerConfig } from '@hyllahq/server/config';
import { createTestDatabase } from '@hyllahq/server/db/contract-tests/createTestDatabase';
import type { DatabaseAdapter } from '@hyllahq/server/db/database';
import { createAdminUser } from '@hyllahq/server/domain/auth/createAdminUser';
import { PermanentJobError } from '@hyllahq/server/domain/jobs/jobRetry';
import { createBulkActionJobs } from '@hyllahq/server/domain/bulkActions/bulkJobs';
import type { AnyJobDefinition } from '@hyllahq/server/domain/jobs/jobDefinition';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createJobServer } from './worker';

const config = loadServerConfig({ JWT_SECRET: 'x'.repeat(32) });
const password = 'correct horse';
const base = '/workspaces/default';
const now = new Date();

let db: DatabaseAdapter;
let app: ReturnType<typeof createApp>;
let cookie: string;
let limited: string;
let typeId: string;
let name: string;
let season: string;
let note: string;
let code: string;
let size: string;
let body: string;
let description: string;
/** A tree with two variants and two records without variants. */
let jacket: string;
let small: string;
let large: string;
let boot: string;
let hat: string;

type Body = Record<string, unknown>;
type Run = {
  id: string;
  status: string;
  name: string;
  progress: {
    total: number;
    done: number;
    changed: number;
    failed: number;
    unchanged: number;
    proposed: number;
  };
  can_undo: boolean;
  can_resume: boolean;
  undo_of: string | null;
  undo_run_id: string | null;
};
type Preview = {
  selected: number;
  records: number;
  values: number;
  failed: number;
  skipped: Record<string, number>;
  samples: Body[];
  skip_samples: { reason: string }[];
};

const call = (method: string, path: string, body?: unknown, as = cookie) =>
  app.request(`/api${path}`, {
    method,
    headers: { 'content-type': 'application/json', cookie: as },
    body: body === undefined ? undefined : JSON.stringify(body)
  });

const json = async <T = Body>(response: Response | Promise<Response>) => {
  const resolved = await response;
  const parsed = await resolved.json();
  if (!resolved.ok) throw new Error(`${resolved.status}: ${JSON.stringify(parsed)}`);
  return parsed as T;
};

const login = async (username: string) => {
  const response = await app.request('/api/auth/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ username, password })
  });
  return response.headers
    .getSetCookie()
    .map(c => c.split(';')[0])
    .join('; ');
};

/** Runs queued jobs to the end, as a job server would. */
const runJobs = async (definitions: AnyJobDefinition[] = createBulkActionJobs(db)) => {
  const server = createJobServer({
    db,
    definitions,
    id: 'worker',
    name: 'Worker',
    maxConcurrency: 1,
    pollIntervalMs: 5,
    leaseDurationMs: 60_000,
    heartbeatIntervalMs: 1_000,
    pingIntervalMs: 60_000,
    jobTimeoutMs: 60_000,
    shutdownTimeoutMs: 1_000
  });
  await server.poll();
  await server.idle();
};

const selection = (ids?: string[]) => ({
  entity_type_id: typeId,
  ...(ids ? { ids } : { filter: {} })
});
const setSeason = (value: string, extra: Body = {}) => ({
  type: 'set',
  attribute_id: season,
  value,
  ...extra
});

const preview = (action: Body, ids?: string[], as = cookie) =>
  json<Preview>(
    call('POST', `${base}/bulk-actions/preview`, { selection: selection(ids), action }, as)
  );
const run = (id: string) => json<Run>(call('GET', `${base}/transfers/runs/${id}`));
/** Starts an action, runs it and returns the finished run. */
const apply = async (action: Body, ids?: string[], as = cookie) => {
  const started = await json<Run>(
    call('POST', `${base}/bulk-actions`, { selection: selection(ids), action }, as)
  );
  await runJobs();
  return run(started.id);
};
const undo = async (id: string) => {
  const started = await json<Run>(call('POST', `${base}/bulk-actions/${id}/undo`));
  await runJobs();
  return run(started.id);
};

/** The value the record holds itself, or undefined. */
const own = async (entity: string, attribute: string, locale = '', channel = '', catalog = '') =>
  (
    await db.values.getCandidate({
      workspace_id: 'default',
      entity_id: entity,
      attribute_id: attribute,
      locale,
      catalog,
      channel,
      source: 'ui'
    })
  )?.value;

const errors = async (id: string) =>
  (
    await json<{ items: { entity_id: string; code: string }[] }>(
      call('GET', `${base}/transfers/runs/${id}/errors`)
    )
  ).items.map(({ entity_id, code }) => `${entity_id}:${code}`);

const inbox = async () =>
  (
    await json<{ items: { title: string; job_run_id: string }[] }>(
      call('GET', `${base}/notifications`)
    )
  ).items;

const setValue = (entity: string, attribute: string, value: unknown, locale = '*', channel = '*') =>
  json(
    call('PUT', `${base}/entities/${entity}/values/${attribute}/${locale}/*/${channel}`, { value })
  );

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
  cookie = await login('admin');

  await db.locales.createLocale({
    workspace_id: 'default',
    code: 'en',
    label: 'English',
    fallback_code: null,
    enabled: true,
    created_at: now
  });
  await db.locales.createLocale({
    workspace_id: 'default',
    code: 'en-GB',
    label: 'British English',
    fallback_code: 'en',
    enabled: true,
    created_at: now
  });
  await db.locales.createChannel({
    workspace_id: 'default',
    code: 'web',
    label: 'Web',
    catalog_code: null,
    locale_codes: ['en', 'en-GB'],
    category_trees: [],
    syndication_level: null,
    currency_codes: [],
    attribute_mappings: [],
    templates: [],
    created_at: now
  });
  await db.catalogs.createCatalog({
    workspace_id: 'default',
    code: 'se',
    label: 'Sweden',
    created_at: now
  });

  const create = async (path: string, value: Body) =>
    json<Body & { id: string }>(call('POST', `${base}${path}`, value));
  const group = await create('/attribute-groups', { code: 'general', label: 'General' });
  const attribute = async (attributeCode: string, extra: Body = {}) =>
    (
      await create('/attributes', {
        code: attributeCode,
        label: attributeCode,
        type: 'text',
        config: {},
        group_ids: [group.id],
        ...extra
      })
    ).id;
  name = await attribute('name', { localizable: true, scopable: true });
  season = await attribute('season', { config: { max_length: 10 } });
  note = await attribute('note', { overridable: true });
  code = await attribute('code', { config: { unique: true } });
  size = await attribute('size');
  body = await attribute('body', { type: 'rich_text' });
  description = await attribute('description', { scopable: true });
  const type = await create('/entity-types', {
    code: 'product',
    label: 'Product',
    base_group_ids: [group.id]
  });
  typeId = type.id;
  const definition = await create(`/families/${type['default_family_id']}/variant-definitions`, {
    code: 'sizes',
    label: 'Sizes',
    levels: [{ axes: [size], attributes: [] }]
  });

  const root = async (values: Body = {}) =>
    (await create('/entities', { entity_type_id: typeId, ...values })).id;
  jacket = await root({ variant_definition_id: definition.id });
  const variant = async (value: string) =>
    (
      await create('/entities', {
        entity_type_id: typeId,
        parent_id: jacket,
        axis_values: { [size]: value }
      })
    ).id;
  small = await variant('S');
  large = await variant('L');
  boot = await root({ catalog_codes: ['se'] });
  hat = await root();

  // May edit only the records of the Swedish catalog
  const user = await db.auth.createUser({
    id: randomUUID(),
    username: 'limited',
    email: null,
    display_name: 'limited',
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
    [
      { role_id: 'viewer', catalogs: [], locales: [], attribute_groups: [] },
      { role_id: 'editor', catalogs: ['se'], locales: [], attribute_groups: [] }
    ],
    now
  );
  limited = await login('limited');
});

afterEach(() => db.core.close());

describe('set value', () => {
  it('previews without saving, then writes what it showed at the owning level', async () => {
    await setValue(boot, season, 'AW26');
    const rehearsed = await preview(setSeason('SS27'));
    expect(rehearsed).toMatchObject({ selected: 3, records: 3, values: 3, failed: 0, skipped: {} });
    expect(rehearsed.samples).toContainEqual(
      expect.objectContaining({ entity_id: boot, before: 'AW26', after: 'SS27' })
    );
    expect(await own(boot, season)).toBe('AW26');

    const done = await apply(setSeason('SS27'));
    expect(done).toMatchObject({
      status: 'succeeded',
      name: 'Set season on 3 records',
      progress: { total: 3, done: 3, changed: 3, failed: 0, unchanged: 0 },
      can_undo: true
    });
    expect(await Promise.all([jacket, boot, hat].map(id => own(id, season)))).toEqual([
      'SS27',
      'SS27',
      'SS27'
    ]);
    // Variants inherit it
    expect(await own(small, season)).toBeUndefined();
    expect(await inbox()).toMatchObject([
      { title: 'Set season on 3 records: 3 records changed', job_run_id: done.id }
    ]);
  });

  it('keeps variant overrides unless every variant is set', async () => {
    await setValue(small, note, 'own');
    const action = { type: 'set', attribute_id: note, value: 'shared' };
    const kept = await apply(action, [jacket]);
    expect(await own(small, note)).toBe('own');
    expect(kept.progress).toMatchObject({ changed: 1, unchanged: 1 });
    expect(await errors(kept.id)).toEqual([`${small}:overridden`]);

    await apply({ ...action, include_overrides: true }, [jacket]);
    expect(await Promise.all([jacket, small, large].map(id => own(id, note)))).toEqual([
      'shared',
      'shared',
      'shared'
    ]);
  });

  it('skips a selected variant for an attribute of the level above', async () => {
    const done = await apply(setSeason('SS27'), [small]);
    expect(done.progress).toMatchObject({ changed: 0, unchanged: 1 });
    expect(await errors(done.id)).toEqual([`${small}:other_level`]);
  });

  it('skips attributes owned upstream', async () => {
    await json(call('PATCH', `${base}/attributes/${season}`, { sources: ['import:erp', 'ui'] }));
    expect(await preview(setSeason('SS27'))).toMatchObject({
      records: 0,
      skipped: { owned_upstream: 3 }
    });
  });

  it('skips records the user may not change', async () => {
    const action = { type: 'set', attribute_id: description, catalog: 'se', value: 'Swedish' };
    expect(await preview(action, undefined, limited)).toMatchObject({
      records: 1,
      skipped: { forbidden: 2 }
    });
    const done = await apply(action, undefined, limited);
    expect(done.progress).toMatchObject({ changed: 1, unchanged: 2 });
    expect(await own(boot, description, '', '', 'se')).toBe('Swedish');
    expect(await own(hat, description, '', '', 'se')).toBeUndefined();
  });

  it('leaves shared values alone for an editor limited to a catalog', async () => {
    expect(await preview(setSeason('SS27'), undefined, limited)).toMatchObject({
      records: 0,
      skipped: { forbidden: 3 }
    });
    const done = await apply(setSeason('SS27'), undefined, limited);
    expect(done.progress).toMatchObject({ changed: 0, unchanged: 3 });
    expect(await own(boot, season)).toBeUndefined();
  });

  it('reports records whose value is refused and saves the others', async () => {
    const action = { type: 'set', attribute_id: code, value: 'X' };
    expect(await preview(action, [boot, hat])).toMatchObject({ records: 2, failed: 0 });
    const done = await apply(action, [boot, hat]);
    expect(done.progress).toMatchObject({ changed: 1, failed: 1 });
  });

  it('refuses a value the attribute does not take', async () => {
    const response = await call('POST', `${base}/bulk-actions`, {
      selection: selection(),
      action: setSeason('much too long')
    });
    expect(response.status).toBe(400);
  });
});

describe('fill empty', () => {
  it('only writes where nothing shows', async () => {
    await setValue(boot, season, 'AW26');
    const done = await apply({ type: 'fill_empty', attribute_id: season, value: 'SS27' });
    expect(done.progress).toMatchObject({ changed: 2, unchanged: 1 });
    expect(await own(boot, season)).toBe('AW26');
    expect(await own(hat, season)).toBe('SS27');
    expect(await errors(done.id)).toEqual([`${boot}:has_value`]);
  });

  it.each([
    { fallback: 'locale', locale: 'en-GB', channel: '*', storedChannel: '' },
    { fallback: 'channel', locale: 'en', channel: 'web', storedChannel: 'web' }
  ])(
    'skips a displayed $fallback fallback in preview and apply',
    async ({ locale, channel, storedChannel }) => {
      await setValue(boot, name, 'Boot', 'en');
      const action = { type: 'fill_empty', attribute_id: name, locale, channel, value: 'New name' };
      const ids = [boot, hat];

      expect(await preview(action, ids)).toMatchObject({
        records: 1,
        values: 1,
        failed: 0,
        skipped: { has_value: 1 },
        samples: [
          { entity_id: hat, locale, catalog: '*', channel, before: null, after: 'New name' }
        ],
        skip_samples: [{ entity_id: boot, reason: 'has_value' }]
      });
      expect(await own(hat, name, locale, storedChannel)).toBeUndefined();

      const done = await apply(action, ids);
      expect(done).toMatchObject({
        status: 'succeeded',
        progress: { changed: 1, unchanged: 1, failed: 0 }
      });
      expect(await errors(done.id)).toEqual([`${boot}:has_value`]);
      expect(await own(boot, name, locale, storedChannel)).toBeUndefined();
      expect(await own(boot, name, 'en')).toBe('Boot');
      expect(await own(hat, name, locale, storedChannel)).toBe('New name');
    }
  );

  it('fills a locale when the editor cannot read its fallback', async () => {
    const user = (await db.auth.getUserByUsername('limited'))!;
    await db.workspaces.setMemberGrants(
      'default',
      user.id,
      [{ role_id: 'editor', catalogs: ['se'], locales: ['en-GB'], attribute_groups: [] }],
      now
    );
    await setValue(boot, name, 'Boot', 'en');
    const action = {
      type: 'fill_empty',
      attribute_id: name,
      locale: 'en-GB',
      catalog: 'se',
      value: 'British English name'
    };

    expect(await preview(action, [boot], limited)).toMatchObject({
      records: 1,
      values: 1,
      failed: 0,
      skipped: {},
      samples: [{ entity_id: boot, before: null, after: 'British English name' }]
    });
    const done = await apply(action, [boot], limited);
    expect(done.progress).toMatchObject({ changed: 1, unchanged: 0, failed: 0 });
    expect(await own(boot, name, 'en')).toBe('Boot');
    expect(await own(boot, name, 'en-GB', '', 'se')).toBe('British English name');
  });
});

describe('find and replace', () => {
  it('replaces in every value a selected record or variant sets itself', async () => {
    await setValue(jacket, name, 'Goretex jacket', 'en');
    await setValue(small, note, 'goretex small');
    await setValue(boot, body, '<p class="goretex">Goretex</p>');
    const action = {
      type: 'find_replace',
      attribute_ids: [name, note, body],
      find: 'goretex',
      replace: 'GORE-TEX'
    };
    expect(await preview(action)).toMatchObject({ records: 3, values: 3 });
    const done = await apply(action);
    expect(done.progress).toMatchObject({ changed: 3, failed: 0 });
    expect(await own(jacket, name, 'en')).toBe('GORE-TEX jacket');
    expect(await own(small, note)).toBe('GORE-TEX small');
    expect(await own(boot, body)).toBe('<p class="goretex">GORE-TEX</p>');
  });

  it.each([
    { scope: 'all channels', channels: undefined, changed: ['*', 'web', 'print'] },
    { scope: 'shared values', channels: ['*'], changed: ['*'] },
    { scope: 'Web', channels: ['web'], changed: ['web'] },
    { scope: 'Web and shared values', channels: ['web', '*'], changed: ['web', '*'] }
  ])('previews and writes the matching addresses for $scope', async ({ channels, changed }) => {
    await json(call('POST', `${base}/channels`, { code: 'print', label: 'Print' }));
    const addresses = [
      { attribute: description, channel: '*', value: 'Old shared description' },
      { attribute: description, channel: 'web', value: 'Old web description' },
      { attribute: description, channel: 'print', value: 'Old print description' },
      { attribute: note, channel: '*', value: 'Old note' }
    ];
    for (const { attribute, channel, value } of addresses) {
      await setValue(boot, attribute, value, '*', channel);
    }
    const action = {
      type: 'find_replace',
      attribute_ids: [description, note],
      channels,
      find: 'Old',
      replace: 'New'
    };

    const expected = addresses
      .filter(({ attribute, channel }) => attribute === note || changed.includes(channel))
      .map(({ attribute, channel, value }) => ({
        entity_id: boot,
        attribute_id: attribute,
        locale: '*',
        catalog: '*',
        channel,
        before: value,
        after: value.replace('Old', 'New')
      }));
    const expectedChanges = expect.arrayContaining(
      expected.map(row => expect.objectContaining(row))
    );
    const plan = await preview(action, [boot]);
    expect(plan).toMatchObject({ records: 1, values: expected.length, failed: 0 });
    expect(plan.samples).toHaveLength(expected.length);
    expect(plan.samples).toEqual(expectedChanges);

    const done = await apply(action, [boot]);
    expect(done.progress).toMatchObject({ changed: 1, failed: 0 });
    const history = await json<{ items: Body[] }>(
      call('GET', `${base}/bulk-actions/${done.id}/changes`)
    );
    expect(history.items).toHaveLength(expected.length);
    expect(history.items).toEqual(expectedChanges);
    for (const { attribute, channel, value } of addresses) {
      expect(await own(boot, attribute, '', channel === '*' ? '' : channel)).toBe(
        attribute === note || changed.includes(channel) ? value.replace('Old', 'New') : value
      );
    }
  });

  it.each([
    { scope: 'the shared values', named: { channels: ['*'] }, changed: 'New shared' },
    { scope: 'a catalog', named: { catalogs: ['se'] }, changed: 'New Swedish' }
  ])('keeps the values of a catalog apart when naming $scope', async ({ named, changed }) => {
    await setValue(boot, description, 'Old shared');
    await json(
      call('PUT', `${base}/entities/${boot}/values/${description}/*/se/*`, { value: 'Old Swedish' })
    );
    const done = await apply(
      { type: 'find_replace', attribute_ids: [description], ...named, find: 'Old', replace: 'New' },
      [boot]
    );
    expect(done.progress).toMatchObject({ changed: 1, failed: 0 });
    const values = [await own(boot, description), await own(boot, description, '', '', 'se')];
    expect(values.filter(value => String(value).startsWith('New'))).toEqual([changed]);
  });

  it('leaves a shared fallback intact when the named channel has no value', async () => {
    await setValue(boot, description, 'Old shared description');
    const action = {
      type: 'find_replace',
      attribute_ids: [description],
      channels: ['web'],
      find: 'Old',
      replace: 'New'
    };
    expect(await preview(action, [boot])).toMatchObject({ values: 0, samples: [] });
    const done = await apply(action, [boot]);
    expect(done).toMatchObject({ status: 'succeeded', progress: { changed: 0, failed: 0 } });
    expect(await own(boot, description)).toBe('Old shared description');
    expect(await own(boot, description, '', 'web')).toBeUndefined();
  });
});

describe('runs', () => {
  it('continues a cancelled run without applying a record twice', async () => {
    const started = await json<Run>(
      call('POST', `${base}/bulk-actions`, { selection: selection(), action: setSeason('SS27') })
    );
    await json(call('POST', `${base}/transfers/runs/${started.id}/cancel`));
    await runJobs();
    expect(await run(started.id)).toMatchObject({ status: 'cancelled', can_resume: true });

    await json(call('POST', `${base}/transfers/runs/${started.id}/resume`));
    await runJobs();
    expect(await run(started.id)).toMatchObject({
      status: 'succeeded',
      progress: { done: 3, changed: 3 }
    });
  });

  it('tells the user when a run fails for good', async () => {
    const started = await json<Run>(
      call('POST', `${base}/bulk-actions`, { selection: selection(), action: setSeason('SS27') })
    );
    const admin = (await db.auth.getUserByUsername('admin'))!;
    await db.auth.updateUser(admin.id, { is_active: false }, now);
    await runJobs();
    expect((await db.jobs.getRun(started.id))?.status).toBe('failed');
    const { items } = await db.notifications.listNotifications('default', admin.id, {
      unreadOnly: false,
      limit: 10,
      offset: 0
    });
    expect(items.map(item => item.title)).toEqual([
      'Set season on 3 records stopped before it finished'
    ]);
  });
});

describe('review and undo', () => {
  it('lists what a run changed', async () => {
    await setValue(boot, season, 'AW26');
    const done = await apply(setSeason('SS27'));
    type Page = { items: Body[]; next: string | null };
    const first = await json<Page>(call('GET', `${base}/bulk-actions/${done.id}/changes?limit=2`));
    const rest = await json<Page>(
      call('GET', `${base}/bulk-actions/${done.id}/changes?limit=2&after=${first.next}`)
    );
    expect(rest.next).toBeNull();
    expect([...first.items, ...rest.items]).toContainEqual(
      expect.objectContaining({ entity_id: boot, before: 'AW26', after: 'SS27' })
    );
    expect(first.items.length + rest.items.length).toBe(3);
  });

  it('puts values back, but keeps the ones changed since', async () => {
    await setValue(boot, season, 'AW26');
    const done = await apply(setSeason('SS27'));
    await setValue(hat, season, 'later');

    const undone = await undo(done.id);
    expect(undone).toMatchObject({
      status: 'succeeded',
      undo_of: done.id,
      can_undo: false,
      progress: { total: 3, done: 3, changed: 2, unchanged: 1 }
    });
    expect(await own(boot, season)).toBe('AW26');
    expect(await own(jacket, season)).toBeUndefined();
    expect(await own(hat, season)).toBe('later');
    expect(await errors(undone.id)).toEqual([`${hat}:changed_since`]);
    expect(await run(done.id)).toMatchObject({ can_undo: false, undo_run_id: undone.id });
    expect((await call('POST', `${base}/bulk-actions/${done.id}/undo`)).status).toBe(409);
  });

  it('keeps a later edit that returns to the value the bulk action wrote', async () => {
    await setValue(hat, season, 'AW26');
    const done = await apply(setSeason('SS27'), [hat]);
    await setValue(hat, season, 'AW27');
    await setValue(hat, season, 'SS27');

    const undone = await undo(done.id);
    expect(undone).toMatchObject({
      status: 'succeeded',
      progress: { changed: 0, unchanged: 1 }
    });
    expect(await own(hat, season)).toBe('SS27');
    expect(await errors(undone.id)).toEqual([`${hat}:changed_since`]);
  });

  it('restores a removed value only when the removal is still the latest change', async () => {
    await setValue(boot, season, 'AW26');
    await setValue(hat, season, 'AW26');
    const done = await apply(
      { type: 'find_replace', attribute_ids: [season], find: 'AW26', replace: '' },
      [boot, hat]
    );
    expect(done.progress.changed).toBe(2);
    expect(await own(boot, season)).toBeUndefined();
    expect(await own(hat, season)).toBeUndefined();
    await setValue(hat, season, 'AW27');
    await json(call('DELETE', `${base}/entities/${hat}/values/${season}/*/*/*`));

    const undone = await undo(done.id);
    expect(undone).toMatchObject({
      status: 'succeeded',
      progress: { changed: 1, unchanged: 1 }
    });
    expect(await own(boot, season)).toBe('AW26');
    expect(await own(hat, season)).toBeUndefined();
    expect(await errors(undone.id)).toEqual([`${hat}:changed_since`]);
  });
});

const reachCheckpoint = (checkpoint: Promise<void>, request: Promise<Response>) =>
  Promise.race([
    checkpoint,
    request.then(response => {
      throw new Error(
        `Request returned ${response.status} before reaching its transaction checkpoint`
      );
    })
  ]);

describe('concurrent resume and undo', () => {
  it.each([
    { winner: 'resume', stopped: 'cancelled' },
    { winner: 'undo', stopped: 'failed' }
  ] as const)(
    'lets $winner win for a partially applied $stopped run',
    async ({ winner, stopped }) => {
      const { id } = await json<Run>(
        call('POST', `${base}/bulk-actions`, {
          selection: selection([boot, hat]),
          action: setSeason('SS27')
        })
      );
      const at = new Date();
      const leaseToken = randomUUID();
      await db.core.transaction(async tx => {
        await tx.jobs.claimRun({
          jobTypes: ['bulk.apply'],
          workerId: 'worker',
          leaseToken,
          now: at,
          leaseExpiresAt: new Date(at.getTime() + 60_000)
        });
        await tx.jobs.saveProgress(
          id,
          leaseToken,
          at,
          {
            total: 2,
            done: 1,
            changed: 1,
            failed: 0,
            unchanged: 0,
            proposed: 0,
            checkpoint: { index: 1 }
          },
          []
        );
        await tx.jobs.settleRun(id, leaseToken, at, { status: stopped });
      });
      expect(await run(id)).toMatchObject({ status: stopped, can_resume: true, can_undo: true });

      const firstChecked = Promise.withResolvers<void>();
      const secondChecking = Promise.withResolvers<void>();
      const releaseFirst = Promise.withResolvers<void>();
      const transaction = db.core.transaction;
      let first = true;
      db.core.transaction = callback => {
        const isFirst = first;
        first = false;
        if (!isFirst && db.core.driver === 'sqlite') {
          // SQLite queues the second transaction before it can enter the callback.
          secondChecking.resolve();
          return transaction(callback);
        }
        return transaction(async tx => {
          const { getRunForUpdate, getRunByDedupeKey } = tx.jobs;
          if (!isFirst) {
            tx.jobs.getRunForUpdate = runId => {
              secondChecking.resolve();
              return getRunForUpdate.call(tx.jobs, runId);
            };
          }
          tx.jobs.getRunByDedupeKey = async (...args) => {
            const existing = await getRunByDedupeKey.apply(tx.jobs, args);
            if (isFirst) {
              // Hold the first request between checking for an Undo job and writing its result.
              firstChecked.resolve();
              await releaseFirst.promise;
            } else {
              // Without the lock, the second request reads the old state and both can succeed.
              secondChecking.resolve();
            }
            return existing;
          };
          try {
            return await callback(tx);
          } finally {
            tx.jobs.getRunForUpdate = getRunForUpdate;
            tx.jobs.getRunByDedupeKey = getRunByDedupeKey;
          }
        });
      };

      const resume = async () => call('POST', `${base}/transfers/runs/${id}/resume`);
      const undo = async () => call('POST', `${base}/bulk-actions/${id}/undo`);
      const firstRequest = winner === 'resume' ? resume() : undo();
      let secondRequest: Promise<Response> | undefined;
      try {
        await reachCheckpoint(firstChecked.promise, firstRequest);
        secondRequest = winner === 'resume' ? undo() : resume();
        await reachCheckpoint(secondChecking.promise, secondRequest);
        releaseFirst.resolve();
        const [success, conflict] = await Promise.all([firstRequest, secondRequest]);
        expect(success.status).toBe(200);
        expect(conflict.status).toBe(409);

        const original = await run(id);
        const undoRuns = await db.jobs.listRuns({
          workspaceId: 'default',
          jobTypePrefixes: ['bulk.undo'],
          limit: 10,
          offset: 0
        });
        if (winner === 'resume') {
          expect(original).toMatchObject({ status: 'queued', undo_run_id: null });
          expect(undoRuns.total).toBe(0);
        } else {
          const queuedUndo = (await success.json()) as Run;
          expect(original).toMatchObject({ status: stopped, undo_run_id: queuedUndo.id });
          expect(undoRuns.total).toBe(1);
          expect(undoRuns.items).toMatchObject([{ id: queuedUndo.id, status: 'queued' }]);
        }
      } finally {
        releaseFirst.resolve();
        await Promise.allSettled([firstRequest, secondRequest]);
        db.core.transaction = transaction;
      }
    }
  );
});

describe('proposals the change policy requires', () => {
  type Requests = {
    total: number;
    items: { id: string; job_run_id: string; status: string; entity: { id: string } }[];
  };
  let pricing: string;
  let priceNote: string;
  let approver: string;
  let editor: string;
  let editorId: string;

  const person = async (username: string, role: string) => {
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
    await db.workspaces.setMemberRoles('default', user.id, [role], now);
    return user.id;
  };
  const setPolicy = (policy: Body) =>
    json(
      call('PUT', `${base}/change-policy`, {
        role_ids: [],
        user_ids: [],
        attribute_group_ids: [],
        ...policy
      })
    );
  const requests = (query = '', as = cookie) =>
    json<Requests>(call('GET', `${base}/change-requests${query}`, undefined, as));
  const decide = async (id: string, body: Body, as = approver) => {
    const started = await json<Run>(
      call('POST', `${base}/change-requests/runs/${id}/decision`, body, as)
    );
    await runJobs();
    return json<Run>(call('GET', `${base}/transfers/runs/${started.id}`, undefined, as));
  };
  const titles = async (as: string) =>
    (
      await json<{ items: { title: string; kind: string }[] }>(
        call('GET', `${base}/notifications`, undefined, as)
      )
    ).items.map(({ kind, title }) => `${kind}: ${title}`);
  const replaceX = () => ({
    type: 'find_replace',
    attribute_ids: [season, priceNote],
    find: 'x',
    replace: 'y'
  });

  beforeEach(async () => {
    const [general] = await db.attributes.listGroups('default');
    pricing = (
      await json<{ id: string }>(
        call('POST', `${base}/attribute-groups`, { code: 'pricing', label: 'Pricing' })
      )
    ).id;
    await db.entities.setEntityTypeGroups('default', typeId, [general!.id, pricing]);
    priceNote = (
      await json<{ id: string }>(
        call('POST', `${base}/attributes`, {
          code: 'price_note',
          label: 'Price note',
          type: 'text',
          config: {},
          group_ids: [pricing]
        })
      )
    ).id;
    const role = await json<{ id: string }>(
      call('POST', `${base}/roles`, {
        label: 'Approver',
        capabilities: ['workspace.view', 'data.view', 'data.edit', 'data.approve']
      })
    );
    await person('approver', role.id);
    approver = await login('approver');
    editorId = await person('editor', 'editor');
    editor = await login('editor');
  });

  it('writes what is not covered and proposes the rest, as the preview said', async () => {
    for (const record of [boot, hat]) {
      await setValue(record, season, 'x1');
      await setValue(record, priceNote, 'x2');
    }
    await setPolicy({ attribute_group_ids: [pricing] });

    const rehearsed = await preview(replaceX(), [boot, hat], editor);
    expect(rehearsed).toMatchObject({
      records: 2,
      values: 2,
      proposed_records: 2,
      proposed_values: 2,
      failed: 0,
      skipped: {}
    });
    expect(rehearsed.samples).toContainEqual(
      expect.objectContaining({ entity_id: boot, attribute_id: priceNote, proposed: true })
    );

    const done = await apply(replaceX(), [boot, hat], editor);
    expect(done).toMatchObject({
      status: 'succeeded',
      progress: { done: 2, changed: 2, proposed: 2, failed: 0, unchanged: 0 }
    });
    expect(await own(boot, season)).toBe('y1');
    expect(await own(boot, priceNote)).toBe('x2');
    const waiting = await requests(`?job_run_id=${done.id}&awaiting_me=true`, approver);
    expect(waiting.items.map(({ entity }) => entity.id).sort()).toEqual([boot, hat].sort());
    // Listed as one run, not as a request for each record
    expect((await requests('?awaiting_me=true&without_runs=true', approver)).total).toBe(0);
    expect(
      await json(call('GET', `${base}/change-requests/runs`, undefined, approver))
    ).toMatchObject([{ job_run_id: done.id, pending: 2, author: { id: editorId } }]);
    expect((await titles(approver)).filter(title => title.startsWith('change.submitted'))).toEqual([
      'change.submitted: editor proposed changes to 2 records'
    ]);
  });

  it('proposes everything for a named user, and leaves out what would not change', async () => {
    await setValue(hat, season, 'SS27');
    await setPolicy({ user_ids: [editorId] });
    const done = await apply(setSeason('SS27'), [boot, hat], editor);
    expect(done.progress).toMatchObject({ changed: 0, proposed: 1, unchanged: 1, failed: 0 });
    expect(await own(boot, season)).toBeUndefined();
    expect((await requests(`?job_run_id=${done.id}`)).items.map(r => r.entity.id)).toEqual([boot]);
  });

  it('approves a run together, leaving what changed since to be reviewed', async () => {
    await setPolicy({ user_ids: [editorId] });
    const done = await apply(setSeason('SS27'), [boot, hat], editor);
    await setValue(hat, season, 'Other');

    const decided = await decide(done.id, { decision: 'approve' });
    expect(decided).toMatchObject({
      status: 'succeeded',
      progress: { done: 2, changed: 1, failed: 1 }
    });
    expect(await own(boot, season)).toBe('SS27');
    expect(await own(hat, season)).toBe('Other');
    const left = await requests(`?job_run_id=${done.id}&status=pending`);
    expect(left.items.map(({ entity }) => entity.id)).toEqual([hat]);
    expect((await titles(editor)).filter(title => title.startsWith('change.'))).toEqual([
      'change.approved: approver approved your changes to 1 record'
    ]);
  });

  it('rejects a run with a comment, and only for those who may approve', async () => {
    await setPolicy({ user_ids: [editorId] });
    const done = await apply(setSeason('SS27'), [boot, hat], editor);
    const path = `${base}/change-requests/runs/${done.id}/decision`;
    expect((await call('POST', path, { decision: 'approve' }, editor)).status).toBe(403);
    expect((await call('POST', path, { decision: 'reject' }, approver)).status).toBe(400);

    const decided = await decide(done.id, { decision: 'reject', comment: 'Wrong season' });
    expect(decided.progress).toMatchObject({ changed: 2, failed: 0 });
    expect((await requests(`?job_run_id=${done.id}&status=rejected`)).total).toBe(2);
    expect(await own(boot, season)).toBeUndefined();
    expect((await call('POST', path, { decision: 'approve' }, approver)).status).toBe(404);
  });

  it('decides only what an approver of some catalogs may approve', async () => {
    const role = (await db.workspaces.listRoles('default')).find(r => r.label === 'Approver')!;
    const id = await person('swede', role.id);
    await db.workspaces.setMemberGrants(
      'default',
      id,
      [
        { role_id: 'viewer', catalogs: [], locales: [], attribute_groups: [] },
        { role_id: role.id, catalogs: ['se'], locales: [], attribute_groups: [] }
      ],
      now
    );
    const swede = await login('swede');
    await setPolicy({ user_ids: [editorId] });
    const done = await apply(
      { type: 'set', attribute_id: description, catalog: 'se', value: 'Swedish' },
      [boot, hat],
      editor
    );

    const decided = await decide(done.id, { decision: 'approve' }, swede);
    expect(decided.progress).toMatchObject({ done: 1, changed: 1 });
    expect(await own(boot, description, '', '', 'se')).toBe('Swedish');
    expect(await own(hat, description, '', '', 'se')).toBeUndefined();
  });

  it('does not decide a run that is still going', async () => {
    await setPolicy({ user_ids: [editorId] });
    const started = await json<Run>(
      call(
        'POST',
        `${base}/bulk-actions`,
        { selection: selection([boot]), action: setSeason('SS27') },
        editor
      )
    );
    const response = await call(
      'POST',
      `${base}/change-requests/runs/${started.id}/decision`,
      { decision: 'approve' },
      approver
    );
    expect(response.status).toBe(409);
  });

  it('withdraws what waits when it is undone', async () => {
    await setPolicy({ user_ids: [editorId] });
    const done = await apply(setSeason('SS27'), [boot, hat], editor);
    expect(done.can_undo).toBe(true);
    const undone = await undo(done.id);
    expect(undone).toMatchObject({ status: 'succeeded', progress: { total: 2, changed: 2 } });
    expect((await requests(`?job_run_id=${done.id}&status=withdrawn`)).total).toBe(2);
  });

  it('proposes once for each record when a stopped run is resumed', async () => {
    await setPolicy({ user_ids: [editorId] });
    const started = await json<Run>(
      call(
        'POST',
        `${base}/bulk-actions`,
        { selection: selection([boot, hat]), action: setSeason('SS27') },
        editor
      )
    );
    // Stops the first attempt once its first chunk is saved
    const [bulk, ...rest] = createBulkActionJobs(db);
    await runJobs([
      {
        ...bulk!,
        handler: async context => {
          let chunks = 0;
          return bulk!.handler({
            ...context,
            commitChunk: async work => {
              await context.commitChunk(work);
              if (++chunks === 2) throw new PermanentJobError('Stopped');
            }
          });
        }
      },
      ...rest
    ]);
    const stopped = await db.jobs.getRun(started.id);
    expect(stopped).toMatchObject({ status: 'failed', progress_proposed: 2 });
    // Those who may approve hear of what waits although the run stopped
    expect((await titles(approver)).filter(title => title.startsWith('change.submitted'))).toEqual([
      'change.submitted: editor proposed changes to 2 records'
    ]);

    await db.core.transaction(tx => tx.jobs.resumeRun(started.id, new Date()));
    await runJobs();
    expect((await run(started.id)).status).toBe('succeeded');
    expect((await requests(`?job_run_id=${started.id}`)).total).toBe(2);
  });
});
