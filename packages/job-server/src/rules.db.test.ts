import { createApp } from '@hyllahq/server/app';
import { argon2PasswordHasher } from '@hyllahq/server/auth/argon2PasswordHasher';
import { createAuthProvider } from '@hyllahq/server/auth/authProviderRegistry';
import { createJwtTokenService } from '@hyllahq/server/auth/jwtTokenService';
import { loadServerConfig } from '@hyllahq/server/config';
import { createTestDatabase } from '@hyllahq/server/db/contract-tests/createTestDatabase';
import type { DatabaseAdapter } from '@hyllahq/server/db/database';
import { createAdminUser } from '@hyllahq/server/domain/auth/createAdminUser';
import { ruleTotals } from '@hyllahq/server/domain/rules/ruleTotals';
import {
  createNightlyRulesJob,
  nightlyRulesSchedule
} from '@hyllahq/server/domain/rules/nightlyRulesJob';
import { APPLY_RULE } from '@hyllahq/server/domain/rules/queueRuleRun';
import { enqueueJob } from '@hyllahq/server/domain/jobs/enqueueJob';
import { createApplyRuleJob } from '@hyllahq/server/domain/rules/rulesJob';
import { ensureSystemSchedules, triggerSchedule } from '@hyllahq/server/domain/jobs/scheduling';
import { createRuleProposalEvaluator } from '@hyllahq/server/domain/rules/ruleProposalEvaluator';
import { createDecideRunJob } from '@hyllahq/server/domain/changeRequests/decideRunJob';
import { setValue } from '@hyllahq/server/domain/values/valueService';
import { createTransferJobs } from '@hyllahq/server/domain/transfers/transferJobs';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createJobServer } from './worker';

const config = loadServerConfig({ JWT_SECRET: 'x'.repeat(32) });
const password = 'correct horse';
const base = '/workspaces/default';
const now = new Date();

type Body = Record<string, unknown>;
type Created = Body & { id: string };

let db: DatabaseAdapter;
let app: ReturnType<typeof createApp>;
let cookie: string;
let group: string;
let typeId: string;
let familyId: string;
let brand: string;
let model: string;
let title: string;
let season: string;
let name: string;
let description: string;
let size: string;
let note: string;

const call = (method: string, path: string, body?: unknown) =>
  app.request(`/api${path}`, {
    method,
    headers: { 'content-type': 'application/json', cookie },
    body: body === undefined ? undefined : JSON.stringify(body)
  });

const json = async <T = Created>(method: string, path: string, body?: unknown) => {
  const response = await call(method, `${base}${path}`, body);
  const parsed = await response.json();
  if (!response.ok) throw new Error(`${response.status}: ${JSON.stringify(parsed)}`);
  return parsed as T;
};

const runJobs = async () => {
  const server = createJobServer({
    db,
    definitions: [
      createApplyRuleJob(db),
      createNightlyRulesJob(db),
      createDecideRunJob(db),
      ...createTransferJobs(db)
    ],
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

/** What the record shows at the address, with the source it came from. */
const shown = async (entity: string, attribute: string, locale = '*', channel = '*') => {
  const found = await json<{ value: unknown; from: { source: string }; outdated: boolean } | null>(
    'GET',
    `/entities/${entity}/values/${attribute}/${locale}/*/${channel}`
  ).catch(() => null);
  return found ? { value: found.value, source: found.from.source } : null;
};

/** The sources holding a value of the attribute on the record itself. */
const sources = async (entity: string, attribute: string) =>
  (await db.values.listCandidates('default', [entity]))
    .filter(candidate => candidate.attribute_id === attribute)
    .map(candidate => `${candidate.source}@${candidate.locale}/${candidate.channel}`)
    .toSorted();

const set = (entity: string, attribute: string, value: unknown, locale = '*', channel = '*') =>
  json('PUT', `/entities/${entity}/values/${attribute}/${locale}/*/${channel}`, { value });
const unset = (entity: string, attribute: string) =>
  json('DELETE', `/entities/${entity}/values/${attribute}/*/*/*`);

const rule = (
  target: string,
  action: Body,
  extra: { locales?: string[]; channels?: string[] } & Body = {}
) => {
  const { locales = ['*'], channels = ['*'], ...rest } = extra;
  return {
    name: 'Rule',
    enabled: true,
    family_ids: [],
    target: { attribute_id: target, locales, channels },
    action,
    ...rest
  };
};
const createRule = (code: string, definition: Body) =>
  json('POST', '/rules', { code, entity_type_id: typeId, rule: definition });
const refused = async (code: string, definition: Body) => {
  const response = await call('POST', `${base}/rules`, {
    code,
    entity_type_id: typeId,
    rule: definition
  });
  expect(response.status).toBe(400);
  return ((await response.json()) as { message: string }).message;
};

const product = async (values: Record<string, unknown> = {}, extra: Body = {}) =>
  (
    await json('POST', '/entities', {
      entity_type_id: typeId,
      values: Object.entries(values).map(([attribute_id, value]) => ({
        attribute_id,
        locale: '*',
        channel: '*',
        value
      })),
      ...extra
    })
  ).id;

const defaultSeason = () => createRule('season', rule(season, { kind: 'default', value: 'all' }));
const titleRule = (mode = 'keep_in_sync') =>
  createRule('title', rule(title, { kind: 'derive', template: '{brand} {model}', mode }));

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
    .map(c => c.split(';')[0])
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
  await db.locales.createChannel({
    workspace_id: 'default',
    code: 'web',
    label: 'Web',
    catalog_code: null,
    locale_codes: ['en', 'sv'],
    category_trees: [],
    syndication_level: null,
    currency_codes: [],
    attribute_mappings: [],
    templates: [],
    created_at: now
  });

  group = (await json('POST', '/attribute-groups', { code: 'general', label: 'General' })).id;
  const attribute = async (code: string, extra: Body = {}) =>
    (
      await json('POST', '/attributes', {
        code,
        label: code,
        type: 'text',
        config: {},
        group_ids: [group],
        ...extra
      })
    ).id;
  brand = await attribute('brand');
  model = await attribute('model');
  title = await attribute('title');
  season = await attribute('season', { config: { max_length: 10 } });
  name = await attribute('name', { localizable: true });
  description = await attribute('description', { scopable: true });
  size = await attribute('size');
  note = await attribute('note', { overridable: true });
  const type = await json('POST', '/entity-types', {
    code: 'product',
    label: 'Product',
    base_group_ids: [group],
    identifier_types: [{ code: 'erp', label: 'ERP', format: 'text' }]
  });
  typeId = type.id;
  familyId = type['default_family_id'] as string;
});

afterEach(() => db.core.close());

describe('default rules', () => {
  it('fill new records, and give way to any other source', async () => {
    await defaultSeason();
    const id = await product();
    expect(await shown(id, season)).toEqual({ value: 'all', source: 'rule:season' });

    await set(id, season, 'winter');
    expect(await shown(id, season)).toEqual({ value: 'winter', source: 'ui' });
    expect(await sources(id, season)).toEqual(['ui@/']);

    await unset(id, season);
    expect(await shown(id, season)).toEqual({ value: 'all', source: 'rule:season' });
  });

  it('leave a value given when the record is created', async () => {
    await defaultSeason();
    const id = await product({ [season]: 'summer' });
    expect(await sources(id, season)).toEqual(['ui@/']);
  });

  it('give way to an import, which would otherwise rank below a rule', async () => {
    await defaultSeason();
    await runJobs();
    const id = await product();
    await db.externalIdentifiers.add({
      workspace_id: 'default',
      entity_id: id,
      system: 'erp',
      id: 'E-1',
      created_at: now
    });

    const form = new FormData();
    form.append('file', new File(['ERP,Season\nE-1,spring\nE-2,\n'], 'a.csv'));
    const uploaded = await app.request(`/api${base}/transfers/files`, {
      method: 'POST',
      headers: { cookie },
      body: form
    });
    const file = (await uploaded.json()) as { id: string };
    const source = await json('POST', '/import-sources', {
      code: 'erp',
      name: 'ERP',
      match: { column: 'ERP', system: 'erp' },
      columns: [{ column: 'Season', attribute_id: season }],
      create: { entity_type_id: typeId, family_id: familyId, catalog_codes: [] }
    });
    await json('POST', '/transfers/imports', { file_id: file.id, source_id: source.id });
    await runJobs();

    expect(await shown(id, season)).toEqual({ value: 'spring', source: 'import:erp' });
    expect(await sources(id, season)).toEqual(['import:erp@/']);
    // A row that gives no value still gets the default
    const created = await json('GET', '/identifiers/erp/E-2');
    expect(await shown(created.id, season)).toEqual({ value: 'all', source: 'rule:season' });
  });
});

describe('copy and derive rules', () => {
  it('copies between locales, without taking a fallback for a value', async () => {
    await createRule(
      'swedish',
      rule(
        name,
        {
          kind: 'copy',
          from: { attribute_id: name, locale: 'en', channel: '*' },
          mode: 'fill_empty'
        },
        { locales: ['sv'] }
      )
    );
    const id = await product();
    expect(await sources(id, name)).toEqual([]);
    await set(id, name, 'Chair', 'en');
    expect(await shown(id, name, 'sv')).toEqual({ value: 'Chair', source: 'rule:swedish' });
    await set(id, name, 'Armchair', 'en');
    expect(await shown(id, name, 'sv')).toEqual({ value: 'Armchair', source: 'rule:swedish' });
    const own = await db.values.listCandidates('default', [id]);
    expect(own.find(c => c.source === 'rule:swedish')!.source_locale).toBeNull();

    await set(id, name, 'Fåtölj', 'sv');
    expect(await sources(id, name)).toEqual(['ui@en/', 'ui@sv/']);
  });

  it('builds bullets and search terms from lists, within a length', async () => {
    const attribute = async (code: string, type: string, config: Body) =>
      (await json('POST', '/attributes', { code, label: code, type, config, group_ids: [group] }))
        .id;
    const optionsOf = (...labels: string[]) => ({
      options: labels.map(label => ({ code: label.toLowerCase().replace('å', 'a'), label }))
    });
    const features = await attribute('features', 'table', {
      columns: [
        { code: 'name', label: 'Name', kind: 'text' },
        { code: 'text', label: 'Text', kind: 'text' }
      ]
    });
    const materials = await attribute('materials', 'multi_select', optionsOf('Cotton', 'Blå'));
    const uses = await attribute('uses', 'multi_select', optionsOf('Hiking', 'COTTON'));

    const derive = (attribute_id: string, template: string, limit?: Body) => ({
      kind: 'derive',
      attribute_id,
      template,
      ...(limit && { limit })
    });
    const several = (...actions: Body[]) => ({
      name: 'Listing',
      enabled: true,
      record_filter: { match: 'all', conditions: [] },
      locales: ['*'],
      channels: ['*'],
      mode: 'keep_in_sync',
      actions
    });
    const bullet = (row: number) => `{features[${row}].name}: {features[${row}].text}`;
    await createRule(
      'listing',
      several(
        derive(title, bullet(0), { max: 15, unit: 'characters' }),
        derive(note, bullet(1)),
        derive(size, '{join(materials, uses, " ")}', { max: 11, unit: 'bytes' })
      )
    );
    const id = await product({
      [features]: [{ name: 'Warm', text: 'soft brushed lining' }],
      [materials]: ['cotton', 'bla'],
      [uses]: ['cotton', 'hiking']
    });
    expect(await shown(id, title)).toEqual({ value: 'Warm: soft', source: 'rule:listing' });
    // There is no second row yet
    expect(await shown(id, note)).toBeNull();
    expect(await shown(id, size)).toEqual({ value: 'Cotton Blå', source: 'rule:listing' });

    await set(id, features, [
      { name: 'Warm', text: 'yes' },
      { name: 'Dry', text: 'always' }
    ]);
    expect((await shown(id, title))?.value).toBe('Warm: yes');
    expect((await shown(id, note))?.value).toBe('Dry: always');

    const problemWith = (template: string) => refused('b', several(derive(model, template)));
    expect(await problemWith('{features}')).toContain('name a row and a column');
    expect(await problemWith('{features[0].nope}')).toContain("no column 'nope'");
    expect(await problemWith('{brand[0]}')).toContain('several values');
    expect(await problemWith('a {join(materials)}')).toContain('at character');
  });

  it('copies into a channel', async () => {
    await createRule(
      'web_copy',
      rule(
        description,
        {
          kind: 'copy',
          from: { attribute_id: title, locale: '*', channel: '*' },
          mode: 'keep_in_sync'
        },
        { channels: ['web'] }
      )
    );
    const id = await product({ [title]: 'Chair' });
    expect(await shown(id, description, '*', 'web')).toEqual({
      value: 'Chair',
      source: 'rule:web_copy'
    });
    await unset(id, title);
    expect(await sources(id, description)).toEqual([]);
  });

  it('copies each language and channel from itself, or from the one that is named', async () => {
    const attribute = async (code: string) =>
      (
        await json('POST', '/attributes', {
          code,
          label: code,
          type: 'text',
          config: {},
          localizable: true,
          scopable: true,
          group_ids: [group]
        })
      ).id;
    const long = await attribute('long');
    const short = await attribute('short');
    const channel = (await db.locales.listChannels('default')).find(({ code }) => code === 'web')!;
    await db.locales.createChannel({ ...channel, code: 'print', label: 'Print' });
    const copy = (from: Body) =>
      rule(
        short,
        { kind: 'copy', from: { attribute_id: long, ...from }, mode: 'keep_in_sync' },
        { locales: ['en', 'sv'], channels: ['web', 'print'] }
      );
    const saved = await createRule('short', copy({}));
    expect((saved['action'] as { from: Body }).from).toEqual({ attribute_id: long });

    const id = await product();
    await set(id, long, 'Chair', 'en', 'web');
    // Swedish falls back to English, which is not copied
    expect(await sources(id, short)).toEqual(['rule:short@en/web']);
    await set(id, long, 'Stol', 'sv', 'print');
    expect(await sources(id, short)).toEqual(['rule:short@en/web', 'rule:short@sv/print']);
    expect(await shown(id, short, 'sv', 'print')).toEqual({ value: 'Stol', source: 'rule:short' });

    // From English into both languages, each channel from itself
    await json('PUT', `/rules/${saved.id}`, { rule: copy({ locale: 'en' }) });
    await runJobs();
    expect(await sources(id, short)).toEqual(['rule:short@en/web', 'rule:short@sv/web']);
    expect((await shown(id, short, 'sv', 'web'))?.value).toBe('Chair');
  });

  it('copies one rule into every language where a condition on the source holds', async () => {
    const summary = (
      await json('POST', '/attributes', {
        code: 'summary',
        label: 'summary',
        type: 'text',
        config: {},
        localizable: true,
        group_ids: [group]
      })
    ).id;
    await createRule('summary', {
      name: 'Summary',
      enabled: true,
      record_filter: {
        match: 'all',
        conditions: [{ field: 'attribute', attribute_id: name, op: 'is_not_empty' }]
      },
      target: { attribute_id: summary, locales: ['en', 'sv'], channels: ['*'] },
      action: { kind: 'copy', from: { attribute_id: name }, mode: 'fill_empty' }
    });
    const id = await product();
    await set(id, name, 'Chair', 'en');
    expect(await sources(id, summary)).toEqual(['rule:summary@en/']);
    await set(id, name, 'Stol', 'sv');
    expect((await shown(id, summary, 'en'))?.value).toBe('Chair');
    expect((await shown(id, summary, 'sv'))?.value).toBe('Stol');
  });

  it('builds on the value of another rule, whatever order they were made in', async () => {
    await titleRule();
    await createRule('brand', rule(brand, { kind: 'default', value: 'Acme' }));
    const id = await product({ [model]: 'One' });
    expect(await shown(id, title)).toEqual({ value: 'Acme One', source: 'rule:title' });

    await set(id, brand, 'Zed');
    expect((await shown(id, title))?.value).toBe('Zed One');
    await unset(id, brand);
    expect((await shown(id, title))?.value).toBe('Acme One');
    await unset(id, model);
    expect(await shown(id, title)).toBeNull();
  });
});

describe('what a rule may overwrite', () => {
  const derived = (mode: string, extra: Body = {}, template = '{brand} {model}') =>
    rule(title, { kind: 'derive', template, mode }, extra);
  const importSource = 'import:erp';
  const history = async (id: string) =>
    (await json<{ items: { sequence: number }[] }>('GET', `/entities/${id}/history`)).items;

  it('fills once, and then leaves the value', async () => {
    const conditions = [{ operator: 'is_not_empty', attribute_id: season }];
    const created = await createRule('title', derived('fill_once', { conditions }));
    const id = await product({ [brand]: 'Acme', [model]: 'One', [season]: 'all' });
    expect(await shown(id, title)).toEqual({ value: 'Acme One', source: 'rule:title' });
    await set(id, brand, 'Zed');
    await unset(id, season);
    await runJobs();
    expect((await shown(id, title))?.value).toBe('Acme One');

    await set(id, title, 'By hand');
    expect(await sources(id, title)).toEqual(['ui@/']);
    await set(id, season, 'all');
    await unset(id, title);
    expect((await shown(id, title))?.value).toBe('Zed One');

    await json('DELETE', `/rules/${created.id}`);
    await runJobs();
    expect(await shown(id, title)).toBeNull();
  });

  it('says in a dry run that it filled the value before', async () => {
    const created = await createRule('title', derived('fill_once'));
    const id = await product({ [brand]: 'Acme', [model]: 'One' });
    const { records } = await json<{ records: Body[] }>('POST', '/rules/preview', {
      entity_type_id: typeId,
      id: created.id,
      rule: derived('fill_once', {}, '{model}')
    });
    expect(records).toMatchObject([
      { entity_id: id, changes: [], skipped: [{ reason: 'already_filled' }] }
    ]);
  });

  it('replaces a hand edit when it is saved and when what it reads changes', async () => {
    await createRule(
      'note',
      rule(note, { kind: 'copy', from: { attribute_id: title }, mode: 'keep_in_sync' })
    );
    // One run at a time
    await runJobs();
    const id = await product({ [brand]: 'Acme', [model]: 'One', [title]: 'By hand' });
    const tried = await json<{ records: Body[] }>('POST', '/rules/preview', {
      entity_type_id: typeId,
      rule: derived('overwrite')
    });
    expect(tried.records).toMatchObject([
      { entity_id: id, changes: [{ before: 'By hand', after: 'Acme One' }], skipped: [] }
    ]);
    expect((await shown(id, title))?.value).toBe('By hand');

    await createRule('title', derived('overwrite'));
    await runJobs();
    expect(await shown(id, title)).toEqual({ value: 'Acme One', source: 'rule:title' });
    // As does what reads it
    expect((await shown(id, note))?.value).toBe('Acme One');

    await set(id, title, 'Again');
    expect((await shown(id, title))?.value).toBe('Again');
    await set(id, brand, 'Zed');
    expect((await shown(id, title))?.value).toBe('Zed One');
    expect((await shown(id, note))?.value).toBe('Zed One');
  });

  it('replaces what it already agrees with its own value about', async () => {
    await createRule('title', derived('overwrite', {}, '{brand}'));
    const id = await product({ [brand]: 'Acme' });
    await set(id, title, 'By hand');
    // The value of the rule stays the same, but the hand edit is in its way
    await set(id, brand, 'Acme');
    expect(await shown(id, title)).toEqual({ value: 'Acme', source: 'rule:title' });
  });

  it('replaces an import that ranks above rules', async () => {
    await json('PATCH', `/attributes/${title}`, { sources: [importSource, 'ui', 'rule:*'] });
    const id = await product({ [brand]: 'Acme', [model]: 'One' });
    const address = { entityId: id, attributeId: title, source: importSource };
    await setValue(db, { workspaceId: 'default' }, address, 'Imported');
    await createRule('title', derived('overwrite'));
    await runJobs();
    expect(await shown(id, title)).toEqual({ value: 'Acme One', source: 'rule:title' });
  });

  it('leaves the others when its own value is refused', async () => {
    await json('PATCH', `/attributes/${title}`, { config: { unique: true } });
    await product({ [title]: 'Acme One' });
    const id = await product({ [brand]: 'Acme', [model]: 'One', [title]: 'By hand' });
    await createRule('title', derived('overwrite'));
    await runJobs();
    expect(await shown(id, title)).toEqual({ value: 'By hand', source: 'ui' });
  });

  it('lets what it replaced be restored, until what it reads changes', async () => {
    const id = await product({ [brand]: 'Acme', [model]: 'One', [title]: 'By hand' });
    const before = (await history(id))[0]!.sequence;
    await createRule('title', derived('overwrite'));
    await runJobs();
    expect((await shown(id, title))?.value).toBe('Acme One');

    await json('POST', `/entities/${id}/history/${before}/restore`, {
      target: { kind: 'value', target_key: `${title}||||ui` }
    });
    expect(await shown(id, title)).toEqual({ value: 'By hand', source: 'ui' });
    await set(id, model, 'Two');
    expect((await shown(id, title))?.value).toBe('Acme Two');
  });

  it('is for those who manage members to widen to everything', async () => {
    const everything = await createRule('title', derived('overwrite'));
    const careful = await createRule(
      'note',
      rule(note, { kind: 'derive', template: '{brand}', mode: 'fill_empty' })
    );
    const role = await json('POST', '/roles', {
      label: 'Modeller',
      description: '',
      capabilities: ['workspace.view', 'data.view', 'schema.edit']
    });
    const user = await db.auth.createUser({
      id: 'modeller',
      username: 'modeller',
      email: null,
      display_name: 'Modeller',
      auth_provider: 'local',
      password_hash: await argon2PasswordHasher.hash(password),
      is_active: true,
      is_admin: false,
      created_at: now,
      updated_at: now
    });
    const grant = { role_id: role.id, catalogs: [], locales: [], attribute_groups: [] };
    await db.workspaces.setMemberGrants('default', user.id, [grant], now);
    const login = await call('POST', '/auth/login', { username: 'modeller', password });
    cookie = login.headers
      .getSetCookie()
      .map(c => c.split(';')[0])
      .join('; ');

    const status = async (method: string, path: string, body?: Body) =>
      (await call(method, `${base}/rules${path}`, body)).status;
    const wide = rule(season, { kind: 'copy', from: { attribute_id: brand }, mode: 'overwrite' });
    const type = { entity_type_id: typeId };
    expect(await status('POST', '', { ...type, code: 'x', rule: wide })).toBe(403);
    expect(await status('POST', '/preview', { ...type, rule: wide })).toBe(403);
    expect(await status('POST', '/preview/totals', { ...type, rule: wide })).toBe(403);
    expect(await status('PUT', `/${careful.id}`, { rule: wide })).toBe(403);
    expect(await status('PUT', `/${everything.id}`, { rule: derived('fill_empty') })).toBe(403);
    expect(await status('DELETE', `/${everything.id}`)).toBe(403);
    expect(await status('POST', `/${everything.id}/run`)).toBe(403);
    // Others are theirs to change
    expect(await status('DELETE', `/${careful.id}`)).toBe(200);
  });
});

describe('records that exist', () => {
  it('are updated when a rule is created, changed, disabled and deleted', async () => {
    const first = await product({ [brand]: 'Acme', [model]: 'One' });
    const second = await product({ [brand]: 'Acme', [model]: 'Two', [title]: 'By hand' });
    const created = await titleRule();
    expect(await shown(first, title)).toBeNull();
    await runJobs();
    expect(await shown(first, title)).toEqual({ value: 'Acme One', source: 'rule:title' });
    expect(await shown(second, title)).toEqual({ value: 'By hand', source: 'ui' });

    const update = (definition: Body) => json('PUT', `/rules/${created.id}`, { rule: definition });
    await update(
      rule(title, { kind: 'derive', template: '{model}[ by {brand}]', mode: 'fill_empty' })
    );
    await runJobs();
    expect((await shown(first, title))?.value).toBe('One by Acme');
    expect(await sources(second, title)).toEqual(['ui@/']);

    // Moving the rule to another attribute takes back what it wrote to the old one
    const moved = rule(season, { kind: 'default', value: 'all' });
    await update(moved);
    await runJobs();
    expect(await sources(first, title)).toEqual([]);
    expect((await shown(first, season))?.value).toBe('all');

    await update({ ...moved, enabled: false });
    await runJobs();
    expect(await sources(first, season)).toEqual([]);

    await update(moved);
    await runJobs();
    expect((await shown(first, season))?.value).toBe('all');
    await json('DELETE', `/rules/${created.id}`);
    await runJobs();
    expect(await sources(first, season)).toEqual([]);
  });

  it('follow a change of family', async () => {
    const other = await json('POST', `/entity-types/${typeId}/families`, {
      code: 'other',
      label: 'Other'
    });
    await createRule(
      'season',
      rule(season, { kind: 'default', value: 'all' }, { family_ids: [other.id] })
    );
    const id = await product();
    expect(await sources(id, season)).toEqual([]);
    await json('PATCH', `/entities/${id}`, { family_id: other.id });
    expect((await shown(id, season))?.value).toBe('all');
    await json('PATCH', `/entities/${id}`, { family_id: familyId });
    expect(await sources(id, season)).toEqual([]);
  });
});

describe('variants', () => {
  it('inherit what rules write above them, unless they have inputs of their own', async () => {
    const definition = await json('POST', `/families/${familyId}/variant-definitions`, {
      code: 'sizes',
      label: 'Sizes',
      levels: [{ axes: [size], attributes: [] }]
    });
    await createRule('season', rule(season, { kind: 'default', value: 'all' }));
    await createRule(
      'note',
      rule(note, {
        kind: 'derive',
        template: '{brand}',
        mode: 'keep_in_sync'
      })
    );
    const parent = await product({ [brand]: 'Acme' }, { variant_definition_id: definition.id });
    const child = await product({}, { parent_id: parent, axis_values: { [size]: 'S' } });
    expect(await shown(child, note)).toEqual({ value: 'Acme', source: 'rule:note' });
    expect(await sources(child, note)).toEqual([]);
    expect(await sources(child, season)).toEqual([]);

    await set(parent, brand, 'Zed');
    expect((await shown(child, note))?.value).toBe('Zed');
  });
});

describe('merged and moved records', () => {
  it('run the rules on the record that survives a merge', async () => {
    await titleRule();
    const survivor = await product({ [brand]: 'Acme' });
    const merged = await product({ [model]: 'One' });
    const { revision } = await json<{ revision: string }>(
      'POST',
      `/entities/${merged}/merge-preview`,
      { into: survivor }
    );
    await json('POST', `/entities/${merged}/merge`, { into: survivor, revision, choices: {} });
    expect((await shown(survivor, title))?.value).toBe('Acme One');
  });

  it('run the rules on a variant moved below another parent', async () => {
    const material = (
      await json('POST', '/attributes', {
        code: 'material',
        label: 'material',
        type: 'text',
        config: {},
        group_ids: [group]
      })
    ).id;
    const definition = await json('POST', `/families/${familyId}/variant-definitions`, {
      code: 'sizes',
      label: 'Sizes',
      levels: [
        { axes: [material], attributes: [] },
        { axes: [size], attributes: [note] }
      ]
    });
    await createRule(
      'note',
      rule(note, { kind: 'derive', template: '{material}', mode: 'keep_in_sync' })
    );
    const root = await product({}, { variant_definition_id: definition.id });
    const middle = (value: string) =>
      product({}, { parent_id: root, axis_values: { [material]: value } });
    const wool = await middle('wool');
    const silk = await middle('silk');
    const leaf = await product({}, { parent_id: wool, axis_values: { [size]: 'S' } });
    expect((await shown(leaf, note))?.value).toBe('wool');

    await json('POST', `/entities/${leaf}/move`, { parent_id: silk });
    expect((await shown(leaf, note))?.value).toBe('silk');
  });
});

describe('saving a rule', () => {
  const copy = (from: string, to: string) =>
    rule(to, {
      kind: 'copy',
      from: { attribute_id: from, locale: '*', channel: '*' },
      mode: 'keep_in_sync'
    });

  it('refuses what cannot be applied', async () => {
    await createRule('a', copy(brand, model));
    expect(await refused('b', copy(model, brand))).toContain('cycle');
    expect(await refused('b', copy(title, model))).toContain('already writes');
    expect(await refused('b', copy(title, title))).toContain('reads what it writes');
    expect(await refused('b', rule(name, { kind: 'default', value: 'x' }))).toContain(
      'varies by locale'
    );
    expect(
      await refused('b', rule(season, { kind: 'default', value: 'far too long a value' }))
    ).toContain('default value');
    expect(
      await refused('b', rule(title, { kind: 'derive', template: '{nope}', mode: 'fill_empty' }))
    ).toContain("'nope' not found");
    expect(
      await refused('b', rule(title, { kind: 'derive', template: '{name}', mode: 'fill_empty' }))
    ).toContain('varies by locale or channel');
    const follow = (from: string) => ({
      kind: 'copy',
      from: { attribute_id: from },
      mode: 'fill_empty'
    });
    expect(await refused('b', rule(title, follow(name)))).toContain('choose the locale');
    expect(await refused('b', rule(title, follow(description)))).toContain('choose the channel');
    await json('PATCH', `/attributes/${season}`, { sources: ['ui'] });
    expect(await refused('b', rule(season, { kind: 'default', value: 'x' }))).toContain(
      'source precedence'
    );
  });

  it('refuses a code that is taken', async () => {
    await createRule('a', copy(brand, model));
    const response = await call('POST', `${base}/rules`, {
      code: 'a',
      entity_type_id: typeId,
      rule: copy(brand, title)
    });
    expect(response.status).toBe(409);
  });

  it('tells what has become wrong with a rule', async () => {
    const created = await createRule('a', copy(brand, model));
    await json('PATCH', `/attributes/${brand}`, { archived: true });
    const [listed] = await json<{ problem: string }[]>('GET', '/rules');
    expect(listed!.problem).toContain('archived');
    // It can still be turned off
    await json('PUT', `/rules/${created.id}`, {
      rule: { ...copy(brand, model), enabled: false }
    });
  });
});

describe('calculated rules', () => {
  let cost: string;
  let price: string;
  let retail: string;
  let weightG: string;
  let weightKg: string;

  beforeEach(async () => {
    const attribute = async (code: string, type: string, config: Body) =>
      (
        await json('POST', '/attributes', {
          code,
          label: code,
          type,
          config,
          group_ids: [group]
        })
      ).id;
    cost = await attribute('cost', 'price', {});
    price = await attribute('sales_price', 'number', { decimals: 2 });
    retail = await attribute('retail', 'price', { currencies: ['EUR', 'JPY'] });
    weightG = await attribute('weight_g', 'measurement', { family: 'weight', default_unit: 'g' });
    weightKg = await attribute('weight_kg', 'measurement', {
      family: 'weight',
      default_unit: 'kg',
      decimals: 3
    });
  });

  const calculate = (target: string, formula: string, mode = 'keep_in_sync') =>
    rule(target, { kind: 'calculate', formula, mode });

  const calculatePrice = (currency: string, formula = '{cost:EUR} * 1.25') =>
    rule(retail, { kind: 'calculate', formula, currency, mode: 'keep_in_sync' });

  /** The record errors of the last rule run. */
  const runErrors = async () => {
    const { items } = await db.jobs.listRuns({ jobType: 'rules.apply', limit: 1, offset: 0 });
    return db.jobs.listRecordErrors(items[0]!.id, 0, 100);
  };

  it('works out a number from a price and keeps it in sync', async () => {
    await createRule('margin', calculate(price, '{cost:EUR} * 1.25'));
    const record = await product({ [cost]: [{ amount: '9.99', currency: 'EUR' }] });
    expect(await shown(record, price)).toEqual({ value: 12.49, source: 'rule:margin' });

    await set(record, cost, [{ amount: '20.00', currency: 'EUR' }]);
    expect((await shown(record, price))?.value).toBe(25);

    // Without the currency there is no value
    await set(record, cost, [{ amount: '20.00', currency: 'SEK' }]);
    expect(await shown(record, price)).toBeNull();
  });

  it('writes a price with the decimals of its currency', async () => {
    const created = await createRule('retail', calculatePrice('EUR'));
    const record = await product({ [cost]: [{ amount: '10', currency: 'EUR' }] });
    expect(await shown(record, retail)).toEqual({
      value: [{ amount: '12.50', currency: 'EUR' }],
      source: 'rule:retail'
    });
    await set(record, cost, [{ amount: '9.99', currency: 'EUR' }]);
    expect((await shown(record, retail))?.value).toEqual([{ amount: '12.49', currency: 'EUR' }]);

    await json('PUT', `/rules/${created.id}`, {
      rule: calculatePrice('JPY', '{cost:EUR} * 160')
    });
    await runJobs();
    expect((await shown(record, retail))?.value).toEqual([{ amount: '1598', currency: 'JPY' }]);

    await set(record, retail, [{ amount: '15.00', currency: 'EUR' }]);
    expect(await shown(record, retail)).toEqual({
      value: [{ amount: '15.00', currency: 'EUR' }],
      source: 'ui'
    });
    await unset(record, retail);
    await unset(record, cost);
    expect(await shown(record, retail)).toBeNull();
  });

  it('previews the price it would write', async () => {
    const record = await product({ [cost]: [{ amount: '10', currency: 'EUR' }] });
    const result = await json<{ records: { entity_id: string; changes: unknown[] }[] }>(
      'POST',
      '/rules/preview',
      { entity_type_id: typeId, rule: calculatePrice('EUR') }
    );
    expect(result.records.find(({ entity_id }) => entity_id === record)?.changes).toMatchObject([
      { attribute_id: retail, before: null, after: [{ amount: '12.50', currency: 'EUR' }] }
    ]);
  });

  it('refuses a currency the target does not accept', async () => {
    expect(await refused('b', calculate(retail, '1'))).toContain('choose the currency');
    expect(await refused('b', calculatePrice('SEK'))).toContain('does not accept prices in SEK');
    const number = { kind: 'calculate', formula: '1', currency: 'EUR', mode: 'keep_in_sync' };
    expect(await refused('b', rule(price, number))).toContain('takes no currency');

    const created = await createRule('retail', calculatePrice('JPY'));
    const response = await call('PUT', `${base}/rules/${created.id}`, {
      rule: calculatePrice('SEK')
    });
    expect(response.status).toBe(400);

    // A rule whose currency is no longer accepted says so
    await json('PATCH', `/attributes/${retail}`, { config: { currencies: ['EUR'] } });
    const [listed] = await json<{ problem: string }[]>('GET', '/rules');
    expect(listed!.problem).toContain('does not accept prices in JPY');
  });

  it('converts a measurement into the unit of the target', async () => {
    await createRule('in_kg', calculate(weightKg, '{weight_g}'));
    const record = await product({ [weightG]: { amount: 1234.5, unit: 'g' } });
    expect((await shown(record, weightKg))?.value).toEqual({ amount: 1.235, unit: 'kg' });
    // An input in another unit is read in the unit the formula names
    await runJobs();
    await createRule('back', calculate(price, '{weight_kg:g} / 1000'));
    await runJobs();
    expect((await shown(record, price))?.value).toBe(1.24);
  });

  it('builds on other rules', async () => {
    await createRule('double', calculate(price, '{cost:EUR} * 2'));
    await createRule('weight', calculate(weightKg, '{sales_price} / 10'));
    const record = await product({ [cost]: [{ amount: '5', currency: 'EUR' }] });
    expect((await shown(record, weightKg))?.value).toEqual({ amount: 1, unit: 'kg' });
  });

  it('lists the records it cannot work out a value for', async () => {
    const missing = await product();
    const zero = await product({ [cost]: [{ amount: '0', currency: 'EUR' }] });
    const fine = await product({ [cost]: [{ amount: '2', currency: 'EUR' }] });
    await createRule('ratio', calculate(price, '10 / {cost:EUR}'));
    await runJobs();
    expect((await shown(fine, price))?.value).toBe(5);
    expect(await shown(zero, price)).toBeNull();
    const errors = await runErrors();
    expect(errors.map(error => [error.entity_id, error.code, error.field]).toSorted()).toEqual(
      [
        [missing, 'missing_input', `${price}::`],
        [zero, 'division_by_zero', `${price}::`]
      ].toSorted()
    );
    expect(errors.find(error => error.entity_id === missing)?.message).toContain('{cost:EUR}');
    const [run] = (await db.jobs.listRuns({ jobType: 'rules.apply', limit: 1, offset: 0 })).items;
    expect(run!.progress_failed).toBe(2);
  });

  it('refuses what cannot be worked out', async () => {
    expect(await refused('b', calculate(title, '1 + 1'))).toContain(
      'a number, a measurement or a price'
    );
    expect(await refused('b', calculate(price, '{cost}'))).toContain('name the currency');
    expect(await refused('b', calculate(price, '{weight_g:m}'))).toContain('not a weight unit');
    expect(await refused('b', calculate(price, '{brand} * 2'))).toContain('not a number');
    expect(await refused('b', calculate(price, '2 +'))).toContain('ends too early');
    expect(await refused('b', calculate(price, '{sales_price} + 1'))).toContain('reads what');
  });
});

describe('previewing a rule', () => {
  const preview = (definition: Body, extra: Body = {}) =>
    json<{
      problem: string | null;
      records: {
        entity_id: string;
        name: string;
        changes: { attribute_id: string; before: unknown; after: unknown }[];
        errors: { code: string; message: string }[];
      }[];
    }>('POST', '/rules/preview', { entity_type_id: typeId, rule: definition, ...extra });

  it('shows what a rule would change on each record, and saves nothing', async () => {
    const first = await product({ [brand]: 'Acme', [model]: 'One' });
    const second = await product({ [brand]: 'Acme' });
    const result = await preview(
      rule(title, { kind: 'derive', template: '{brand} {model}', mode: 'keep_in_sync' })
    );
    expect(result.problem).toBeNull();
    const byId = new Map(result.records.map(record => [record.entity_id, record]));
    expect(byId.get(first)!.changes).toEqual([
      {
        attribute_id: title,
        locale: '*',
        channel: '*',
        catalog: '*',
        before: null,
        after: 'Acme One'
      }
    ]);
    expect(byId.get(second)!.changes).toEqual([]);

    expect(await shown(first, title)).toBeNull();
    expect(await json<unknown[]>('GET', '/rules')).toEqual([]);
    const { total } = await db.jobs.listRuns({ limit: 10, offset: 0 });
    expect(total).toBe(0);
  });

  it('shows the errors of a calculation and the changes to a saved rule', async () => {
    const number = (
      await json('POST', '/attributes', {
        code: 'amount',
        label: 'amount',
        type: 'number',
        config: { decimals: 2 },
        group_ids: [group]
      })
    ).id;
    const half = (
      await json('POST', '/attributes', {
        code: 'half',
        label: 'half',
        type: 'number',
        config: { decimals: 2 },
        group_ids: [group]
      })
    ).id;
    const zero = await product({ [number]: 0 });
    const four = await product({ [number]: 4 });
    const calculation = (formula: string) =>
      rule(half, { kind: 'calculate', formula, mode: 'keep_in_sync' });
    const saved = await createRule('half', calculation('{amount} / 2'));
    await runJobs();
    expect((await shown(four, half))?.value).toBe(2);

    const result = await preview(calculation('8 / {amount}'), { id: saved.id });
    const byId = new Map(result.records.map(record => [record.entity_id, record]));
    // 8 / 4 is still 2
    expect(byId.get(four)!.changes).toEqual([]);
    expect(byId.get(zero)!.errors.map(error => error.code)).toEqual(['division_by_zero']);
    expect(byId.get(zero)!.changes).toMatchObject([{ before: 0, after: null }]);
    // The saved rule is left as it was
    expect((await shown(four, half))?.value).toBe(2);

    expect((await preview(calculation('{nope}'))).problem).toContain("'nope' not found");
  });
});

describe('dry run', () => {
  type RuleTotals = Awaited<ReturnType<typeof ruleTotals>>;
  type Skip = {
    attribute_id: string;
    reason: string;
    message: string | null;
    provenance: { source: string; actor: { name: string } | null } | null;
  };
  type Tried = {
    entity_id: string;
    name: string;
    matches: boolean | null;
    unmet: { condition: number; places: { locale: string; channel: string }[] }[];
    changes: { attribute_id: string; before: unknown; after: unknown }[];
    errors: { code: string }[];
    skipped: Skip[];
  };
  type Preview = { restricted: boolean; records: Tried[] };
  const several = (actions: Body[], extra: Body = {}) => ({
    name: 'Rule',
    enabled: true,
    record_filter: { match: 'all', conditions: [] },
    locales: ['*'],
    channels: ['*'],
    mode: 'fill_empty',
    actions,
    ...extra
  });
  const fill = (attribute_id: string, value: unknown = 'x') => ({
    kind: 'default',
    attribute_id,
    value
  });
  const on = (attribute_id: string, op: string, rest: Body = {}) => ({
    field: 'attribute',
    attribute_id,
    op,
    ...rest
  });
  const preview = (definition: Body, extra: Body = {}) =>
    json<Preview>('POST', '/rules/preview', {
      entity_type_id: typeId,
      rule: definition,
      ...extra
    });
  const tryOne = async (id: string, definition: Body, extra: Body = {}) => {
    const { records } = await preview(definition, { entity_ids: [id], ...extra });
    expect(records.map(record => record.entity_id)).toEqual([id]);
    return records[0]!;
  };
  const totals = (definition: Body, extra: Body = {}) =>
    json<RuleTotals>('POST', '/rules/preview/totals', {
      entity_type_id: typeId,
      rule: definition,
      ...extra
    });

  it('says that another source has the value, and who set it', async () => {
    const id = await product({ [note]: 'mine' });
    const { skipped, changes, matches } = await tryOne(id, several([fill(note)]));
    expect({ changes, matches }).toEqual({ changes: [], matches: true });
    expect(skipped).toMatchObject([
      {
        attribute_id: note,
        reason: 'has_value',
        provenance: { source: 'ui', actor: { name: 'admin' } }
      }
    ]);
  });

  it('says when a value would be written but not shown', async () => {
    const id = await product({ [brand]: 'Acme', [title]: 'By hand' });
    const derive = { kind: 'derive', attribute_id: title, template: '{brand}' };
    const definition = several([derive], { mode: 'keep_in_sync' });
    const { skipped, changes } = await tryOne(id, definition);
    expect(changes).toEqual([]);
    expect(skipped).toMatchObject([{ reason: 'outranked', provenance: { source: 'ui' } }]);
    expect(await sources(id, title)).toEqual(['ui@/']);
  });

  it('says when there is nothing to write or the value is not accepted', async () => {
    const code = (
      await json('POST', '/attributes', {
        code: 'unique_code',
        label: 'code',
        type: 'text',
        config: { unique: true },
        group_ids: [group]
      })
    ).id;
    await product({ [code]: 'x' });
    const id = await product();
    const result = await tryOne(
      id,
      several([fill(code), { kind: 'derive', attribute_id: title, template: '{brand}' }])
    );
    expect(result.skipped).toMatchObject([
      { attribute_id: code, reason: 'not_accepted', message: expect.stringContaining('already') },
      { attribute_id: title, reason: 'no_result', provenance: null }
    ]);
  });

  it('says when the family has no such attribute', async () => {
    const other = (await json('POST', '/attribute-groups', { code: 'other', label: 'Other' })).id;
    const extra = (
      await json('POST', '/attributes', {
        code: 'extra',
        label: 'extra',
        type: 'text',
        config: {},
        group_ids: [other]
      })
    ).id;
    const { skipped } = await tryOne(await product(), several([fill(extra)]));
    expect(skipped).toMatchObject([{ attribute_id: extra, reason: 'not_in_family' }]);
  });

  it('tries a variant after its parent', async () => {
    const definition = await json('POST', `/families/${familyId}/variant-definitions`, {
      code: 'sizes',
      label: 'Sizes',
      levels: [{ axes: [size], attributes: [] }]
    });
    const parent = await product({}, { variant_definition_id: definition.id });
    const variant = await product({}, { parent_id: parent, axis_values: { [size]: 'S' } });
    const rule = several([fill(note)]);
    const tried = await tryOne(variant, rule);
    // The parent gets the value, which the variant shows
    expect(tried.changes).toMatchObject([{ before: null, after: 'x' }]);
    expect(tried.skipped).toMatchObject([{ reason: 'inherited' }]);
    expect(await totals(rule)).toMatchObject({
      total: 2,
      done: 2,
      matched: 2,
      set: 2,
      skipped: [{ reason: 'inherited', source: null, count: 1 }]
    });
  });

  it('says which condition fails, and where', async () => {
    const id = await product({ [brand]: 'Acme' });
    await set(id, name, 'Chair', 'en');
    const conditions = [on(brand, 'equals', { value: 'Zed' }), on(model, 'is_empty')];
    const where = (match: string, list: Body[]) =>
      several([fill(note)], { record_filter: { match, conditions: list } });
    const nowhere = [{ locale: '*', channel: '*' }];
    expect(await tryOne(id, where('all', conditions))).toMatchObject({
      matches: false,
      unmet: [{ condition: 0, places: nowhere }],
      changes: [],
      skipped: []
    });
    expect(await tryOne(id, where('any', conditions))).toMatchObject({ matches: true, unmet: [] });
    const neither = [conditions[0]!, on(model, 'is_not_empty')];
    expect((await tryOne(id, where('any', neither))).unmet.map(one => one.condition)).toEqual([
      0, 1
    ]);

    const blurb = (
      await json('POST', '/attributes', {
        code: 'blurb',
        label: 'blurb',
        type: 'text',
        config: {},
        localizable: true,
        group_ids: [group]
      })
    ).id;
    const perLocale = several([fill(blurb)], {
      locales: ['en', 'sv'],
      record_filter: { match: 'all', conditions: [on(name, 'is_not_empty')] }
    });
    expect(await tryOne(id, perLocale)).toMatchObject({
      matches: true,
      unmet: [{ condition: 0, places: [{ locale: 'sv', channel: '*' }] }],
      changes: [{ locale: 'en', after: 'x' }]
    });
  });

  it('counts what saving the rule then does, in several answers', async () => {
    for (let n = 0; n < 60; n++) {
      await product({
        ...(n % 3 === 0 ? { [brand]: 'Acme' } : {}),
        ...(n % 6 === 0 ? { [note]: 'mine' } : {})
      });
    }
    const definition = several([fill(note), fill(season)], {
      record_filter: { match: 'all', conditions: [on(brand, 'equals', { value: 'Acme' })] }
    });
    const whole = await totals(definition);
    expect(whole).toMatchObject({
      total: 60,
      done: 60,
      next: null,
      matched: 20,
      set: 30,
      removed: 0,
      errors: 0,
      skipped: [{ reason: 'has_value', source: 'ui', count: 10 }]
    });
    expect((await db.jobs.listRuns({ limit: 10, offset: 0 })).total).toBe(0);
    expect(await json<unknown[]>('GET', '/rules')).toEqual([]);

    const saved = await createRule('fill', definition);
    await runJobs();
    const written = async (attribute: string) =>
      (await db.values.listEntityIdsBySource('default', 'rule:fill')).length > 0
        ? (await db.values.listAttributeEntityIds('default', attribute)).length
        : 0;
    // Those by hand are among the notes
    expect([await written(note), await written(season)]).toEqual([20, 20]);

    // Without time for more, an answer is about one batch
    const existing = (await db.rules.getRule('default', saved.id))!;
    const fewer = {
      ...existing,
      definition: {
        ...existing.definition,
        actions: existing.definition.actions.slice(0, 1)
      }
    };
    const pages: RuleTotals[] = [];
    let after: string | undefined;
    do {
      const page = await ruleTotals(db, { isAdmin: true, grants: [] }, fewer, existing, after, 0);
      pages.push(page);
      after = page.next ?? undefined;
    } while (after !== undefined);
    expect(pages.length).toBeGreaterThan(1);
    const sum = (of: 'done' | 'matched' | 'set' | 'removed') =>
      pages.reduce((all, page) => all + page[of], 0);
    // The action taken away takes back its values
    expect([sum('done'), sum('matched'), sum('set'), sum('removed')]).toEqual([60, 20, 0, 20]);
  });

  it('keeps to what the user can read', async () => {
    const secret = (await json('POST', '/attribute-groups', { code: 'secret', label: 'Secret' }))
      .id;
    const cost = (
      await json('POST', '/attributes', {
        code: 'secret_cost',
        label: 'cost',
        type: 'text',
        config: {},
        group_ids: [secret]
      })
    ).id;
    typeId = (
      await json('POST', '/entity-types', {
        code: 'other',
        label: 'Other',
        base_group_ids: [group, secret],
        identifier_types: []
      })
    ).id;
    const id = await product({ [cost]: '10', [note]: 'mine' });
    const role = (
      await json('POST', '/roles', {
        label: 'Modeller',
        description: '',
        capabilities: ['workspace.view', 'schema.edit']
      })
    ).id;
    const user = await db.auth.createUser({
      id: 'limited',
      username: 'limited',
      email: null,
      display_name: 'Limited',
      auth_provider: 'local',
      password_hash: await argon2PasswordHasher.hash(password),
      is_active: true,
      is_admin: false,
      created_at: now,
      updated_at: now
    });
    const grant = (role_id: string, attribute_groups: string[] = []) => ({
      role_id,
      catalogs: [],
      locales: [],
      attribute_groups
    });
    const as = async (grants: ReturnType<typeof grant>[]) => {
      await db.workspaces.setMemberGrants('default', user.id, grants, now);
      const response = await app.request('/api/auth/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ username: 'limited', password })
      });
      cookie = response.headers
        .getSetCookie()
        .map(c => c.split(';')[0])
        .join('; ');
    };
    const onSecret = several([fill(season)], {
      record_filter: { match: 'all', conditions: [on(cost, 'equals', { value: '10' })] }
    });

    await as([grant(role), grant('viewer', [group])]);
    // Not even that it matches, which would tell the value
    expect(await preview(onSecret)).toMatchObject({ restricted: true, records: [] });
    expect(await tryOne(id, onSecret)).toMatchObject({
      matches: null,
      unmet: [],
      changes: [],
      skipped: []
    });
    expect(await totals(onSecret)).toMatchObject({
      restricted: true,
      total: 1,
      matched: 0,
      set: 0
    });
    // Nor what of it a table lacks
    const table = { kind: 'map', from: { attribute_id: cost }, pairs: [{ from: '9', to: 'x' }] };
    expect(await totals(several([{ ...table, attribute_id: season }]))).toMatchObject({
      restricted: true,
      errors: 0,
      unpaired: []
    });
    // The other action is still shown
    const both = await tryOne(id, several([fill(note), fill(cost)]));
    expect(both.skipped.map(skip => skip.attribute_id)).toEqual([note]);

    await as([grant(role)]);
    expect((await preview(several([fill(note)]), { entity_ids: [id] })).records).toEqual([]);
    expect(await totals(several([fill(note)]))).toMatchObject({ total: 0, done: 0, matched: 0 });
  });
});

describe('conditions', () => {
  const equals = (attribute_id: string, value: unknown) => ({
    operator: 'equals',
    attribute_id,
    value
  });
  const isEmpty = (attribute_id: string) => ({ operator: 'is_empty', attribute_id });
  const isNotEmpty = (attribute_id: string) => ({ operator: 'is_not_empty', attribute_id });
  const noteWhere = (conditions: Body[], value = 'x', extra: Body = {}) =>
    rule(note, { kind: 'default', value }, { conditions, ...extra });

  it('give and take back the value as a record starts and stops matching', async () => {
    await createRule('note', noteWhere([equals(brand, 'Acme'), isEmpty(model)]));
    const id = await product({ [brand]: 'Acme' });
    expect(await shown(id, note)).toEqual({ value: 'x', source: 'rule:note' });

    await set(id, model, 'One');
    expect(await shown(id, note)).toBeNull();
    await unset(id, model);
    expect((await shown(id, note))?.value).toBe('x');
    await set(id, brand, 'Zed');
    expect(await sources(id, note)).toEqual([]);

    // A record without the attribute at all is empty there
    expect(await shown(await product(), note)).toBeNull();
  });

  it('leave a value set by hand alone', async () => {
    await createRule('note', noteWhere([isNotEmpty(brand)]));
    const id = await product({ [brand]: 'Acme' });
    await set(id, note, 'mine');
    expect((await shown(id, note))?.value).toBe('mine');
    await unset(id, brand);
    expect((await shown(id, note))?.value).toBe('mine');
  });

  it('limit copies and templates too', async () => {
    await createRule(
      'title',
      rule(
        title,
        { kind: 'derive', template: '{model}', mode: 'keep_in_sync' },
        { conditions: [equals(brand, 'Acme')] }
      )
    );
    const id = await product({ [brand]: 'Zed', [model]: 'One' });
    expect(await shown(id, title)).toBeNull();
    await set(id, brand, 'Acme');
    expect((await shown(id, title))?.value).toBe('One');
  });

  it('are applied to records that exist when they change', async () => {
    const acme = await product({ [brand]: 'Acme' });
    const zed = await product({ [brand]: 'Zed' });
    const created = await createRule('note', noteWhere([equals(brand, 'Acme')]));
    await runJobs();
    expect([(await shown(acme, note))?.value, await shown(zed, note)]).toEqual(['x', null]);

    await json('PUT', `/rules/${created.id}`, { rule: noteWhere([equals(brand, 'Zed')]) });
    await runJobs();
    expect([await shown(acme, note), (await shown(zed, note))?.value]).toEqual([null, 'x']);
  });

  it('read what other rules write, and refuse a cycle', async () => {
    await createRule('a_note', noteWhere([equals(title, 'Acme One')]));
    await titleRule();
    const id = await product({ [brand]: 'Acme', [model]: 'One' });
    expect((await shown(id, note))?.value).toBe('x');
    await set(id, model, 'Two');
    expect(await shown(id, note)).toBeNull();

    const circular = rule(brand, { kind: 'default', value: 'x' }, { conditions: [isEmpty(note)] });
    expect(await refused('circular', circular)).toContain('cycle');
    expect(await refused('own', noteWhere([isEmpty(note)]))).toBeTruthy();
  });

  it.each([
    ['a_summer', 'b_winter'],
    ['b_summer', 'a_winter']
  ])('let exclusive rules %s and %s share an attribute', async (summer, winter) => {
    await createRule(summer, noteWhere([equals(season, 'summer')], 'warm'));
    await createRule(winter, noteWhere([equals(season, 'winter')], 'cold'));
    const id = await product({ [season]: 'summer' });
    expect(await shown(id, note)).toEqual({ value: 'warm', source: `rule:${summer}` });
    await set(id, season, 'winter');
    expect(await shown(id, note)).toEqual({ value: 'cold', source: `rule:${winter}` });
    expect(await sources(id, note)).toEqual([`rule:${winter}@/`]);
    await set(id, season, 'summer');
    expect(await sources(id, note)).toEqual([`rule:${summer}@/`]);
  });

  it('refuse what cannot be tested, and rules that could both match', async () => {
    await createRule('first', noteWhere([equals(season, 'summer')]));
    expect(await refused('b', noteWhere([equals(brand, 'Acme')]))).toContain('already writes');
    expect(await refused('b', noteWhere([equals(name, 'x')]))).toContain('varies by locale');
    expect(await refused('b', noteWhere([equals(season, 'far too long a season')]))).toContain(
      'not accepted'
    );
    expect(await refused('b', noteWhere([equals(season, '')]))).toContain('Give the value');
    expect(await refused('b', noteWhere([isEmpty('nope')]))).toContain('gone or archived');
    const price = (
      await json('POST', '/attributes', {
        code: 'price',
        label: 'price',
        type: 'price',
        config: { currencies: ['EUR'] },
        group_ids: [group]
      })
    ).id;
    const amount = [{ amount: '1.00', currency: 'EUR' }];
    expect(await refused('b', noteWhere([equals(price, amount)]))).toContain('being empty');
  });

  it('read a localized attribute in the language written', async () => {
    await createRule(
      'name',
      rule(
        description,
        { kind: 'default', value: 'x' },
        { channels: ['web'], conditions: [isNotEmpty(brand)] }
      )
    );
    const summary = (
      await json('POST', '/attributes', {
        code: 'summary',
        label: 'summary',
        type: 'text',
        config: {},
        localizable: true,
        group_ids: [group]
      })
    ).id;
    await createRule(
      'summary',
      rule(
        summary,
        { kind: 'default', value: 'x' },
        { locales: ['en', 'sv'], conditions: [isNotEmpty(name)] }
      )
    );
    const id = await product({ [brand]: 'Acme' });
    await set(id, name, 'Jacket', 'en');
    expect((await shown(id, description, '*', 'web'))?.value).toBe('x');
    // Swedish falls back to English when shown, but the rule wrote nothing there
    expect(await sources(id, summary)).toEqual(['rule:summary@en/']);
  });

  it('are met by each variant on its own', async () => {
    const definition = await json('POST', `/families/${familyId}/variant-definitions`, {
      code: 'sizes',
      label: 'Sizes',
      levels: [{ axes: [size], attributes: [] }]
    });
    await createRule('note', noteWhere([equals(size, 'S')]));
    const parent = await product({}, { variant_definition_id: definition.id });
    const small = await product({}, { parent_id: parent, axis_values: { [size]: 'S' } });
    const large = await product({}, { parent_id: parent, axis_values: { [size]: 'L' } });
    expect(await shown(parent, note)).toBeNull();
    expect((await shown(small, note))?.value).toBe('x');
    expect(await shown(large, note)).toBeNull();
  });

  it('decide which records a preview tries, with those that lose the value', async () => {
    for (let n = 0; n < 11; n++) await product({ [brand]: 'Zed' });
    const acme = await product({ [brand]: 'Acme' });
    const saved = await createRule('note', noteWhere([equals(brand, 'Acme')]));
    await runJobs();
    type Preview = {
      truncated: boolean;
      records: { entity_id: string; changes: { before: unknown; after: unknown }[] }[];
    };
    const preview = (definition: Body, extra: Body = {}) =>
      json<Preview>('POST', '/rules/preview', {
        entity_type_id: typeId,
        rule: definition,
        ...extra
      });
    const only = await preview(
      rule(title, { kind: 'default', value: 'x' }, { conditions: [equals(brand, 'Acme')] })
    );
    expect(only.truncated).toBe(false);
    expect(only.records.map(record => record.entity_id)).toEqual([acme]);

    const lost = await preview(noteWhere([equals(brand, 'Other')]), { id: saved.id });
    expect(lost.records).toMatchObject([
      { entity_id: acme, changes: [{ before: 'x', after: null }] }
    ]);
  });
});

describe('filters', () => {
  const on = (attribute_id: string, op: string, rest: Body = {}) => ({
    field: 'attribute',
    attribute_id,
    op,
    ...rest
  });
  const filtered = (match: string, conditions: Body[], value = 'x', target = note) => {
    const { family_ids: _, ...rest } = rule(target, { kind: 'default', value });
    return { ...rest, record_filter: { match, conditions } };
  };
  const family = async (code: string) =>
    (await json('POST', `/entity-types/${typeId}/families`, { code, label: code })).id;
  const attribute = async (code: string, type: string, config: Body = {}) =>
    (await json('POST', '/attributes', { code, label: code, type, config, group_ids: [group] })).id;
  const options = {
    options: ['red', 'blue', 'green'].map(code => ({ code, label: code, retired: false }))
  };

  it('take every test a type has, and run when what they read changes', async () => {
    const colours = await attribute('colours', 'multi_select', options);
    const width = await attribute('width', 'number', { decimals: 0 });
    await createRule(
      'note',
      filtered('all', [
        on(colours, 'any_of', { values: ['red', 'blue'] }),
        on(colours, 'none_of', { values: ['green'] }),
        on(width, 'range', { min: '10', max: '20' }),
        on(brand, 'not_equals', { value: 'Acme' })
      ])
    );
    const id = await product({ [colours]: ['red'], [width]: 10 });
    expect((await shown(id, note))?.value).toBe('x');
    for (const [changed, no, yes] of [
      [width, 21, 20],
      [colours, ['red', 'green'], ['blue']],
      [brand, 'Acme', 'Zed']
    ] as const) {
      await set(id, changed, no);
      expect(await shown(id, note)).toBeNull();
      await set(id, changed, yes);
      expect((await shown(id, note))?.value).toBe('x');
    }
  });

  it('look for text and count values, where a record without values has at most any number', async () => {
    const colours = await attribute('colours', 'multi_select', options);
    const care = await attribute('care', 'rich_text');
    await createRule(
      'note',
      filtered('all', [
        on(care, 'contains', { text: 'MERINO wool' }),
        on(brand, 'not_contains', { text: 'tbd' }),
        on(colours, 'at_most', { count: 2 })
      ])
    );
    const id = await product({ [care]: '<p>Pure <b>merino</b> wool</p>' });
    expect((await shown(id, note))?.value).toBe('x');
    for (const [changed, no, yes] of [
      [care, '<p class="merino wool">Cotton</p>', '<p>Merino wool</p>'],
      [brand, 'Brand TBD', 'Zed'],
      [colours, ['red', 'blue', 'green'], ['red', 'blue']]
    ] as const) {
      await set(id, changed, no);
      expect(await shown(id, note)).toBeNull();
      await set(id, changed, yes);
      expect((await shown(id, note))?.value).toBe('x');
    }
    // Another can write the same where the two cannot both hold
    await createRule('many', filtered('all', [on(colours, 'at_least', { count: 3 })], 'many'));
    expect(
      await refused('two', filtered('all', [on(colours, 'at_least', { count: 2 })]))
    ).toContain('already writes');
  });

  it('can match any of families and attributes', async () => {
    const shoes = await family('shoes');
    const created = await createRule(
      'note',
      filtered('any', [
        { field: 'family', op: 'any_of', values: [shoes] },
        on(brand, 'equals', { value: 'Acme' })
      ])
    );
    // The old form cannot say it
    expect(created).not.toHaveProperty('family_ids');
    expect(created).not.toHaveProperty('conditions');
    const shoe = await product({}, { family_id: shoes });
    const acme = await product({ [brand]: 'Acme' });
    const neither = await product();
    expect((await shown(shoe, note))?.value).toBe('x');
    expect((await shown(acme, note))?.value).toBe('x');
    expect(await shown(neither, note)).toBeNull();

    const { records } = await json<{ records: { entity_id: string }[] }>('POST', '/rules/preview', {
      entity_type_id: typeId,
      rule: filtered(
        'any',
        [
          { field: 'family', op: 'any_of', values: [shoes] },
          on(brand, 'equals', { value: 'Acme' })
        ],
        'y'
      ),
      id: created.id
    });
    expect(records.map(one => one.entity_id).toSorted()).toEqual([shoe, acme].toSorted());
  });

  it('are returned in both forms when the old one says the same, and taken back', async () => {
    const created = await createRule(
      'note',
      filtered('all', [
        { field: 'family', op: 'any_of', values: [familyId] },
        on(brand, 'is_empty')
      ])
    );
    expect(created).toMatchObject({
      family_ids: [familyId],
      conditions: [{ operator: 'is_empty', attribute_id: brand }]
    });
    const { id, code: _, entity_type_id: __, problem: ___, ...sent } = created;
    expect(await json('PUT', `/rules/${id}`, { rule: sent })).toEqual({
      ...created,
      updated_at: expect.any(String)
    });
  });

  it('read the locale written, without its fallback', async () => {
    const summary = (
      await json('POST', '/attributes', {
        code: 'summary',
        label: 'summary',
        type: 'text',
        config: {},
        localizable: true,
        group_ids: [group]
      })
    ).id;
    await createRule('summary', {
      ...filtered('all', [on(name, 'is_empty')]),
      target: { attribute_id: summary, locales: ['en', 'sv'], channels: ['*'] }
    });
    const id = await product();
    await set(id, name, 'Jacket', 'en');
    expect(await sources(id, summary)).toEqual(['rule:summary@sv/']);
  });

  it('refuse what a rule cannot ask', async () => {
    const colour = await attribute('colour', 'select', options);
    const width = await attribute('width', 'number', { decimals: 0 });
    const made = await attribute('made', 'date');
    const why = (condition: Body) => refused('a', filtered('all', [condition]));
    await why({ field: 'status', op: 'any_of', values: ['draft'] });
    await why(on(brand, 'is_empty', { locale: 'en' }));
    await why(on(brand, 'is_empty', { channel: 'web' }));
    expect(await why(on(brand, 'any_of', { values: ['x'] }))).toContain('cannot be tested');
    expect(await why(on(brand, 'at_least', { count: 1 }))).toContain('cannot be tested');
    expect(await why(on(colour, 'contains', { text: 'red' }))).toContain('cannot be tested');
    const care = await attribute('care', 'rich_text');
    expect(await why(on(care, 'equals', { value: 'x' }))).toContain('cannot be tested');
    await why(on(brand, 'contains', { text: ' ab ' }));
    expect(await why(on(colour, 'any_of', { values: [] }))).toContain('Give the values');
    expect(await why(on(colour, 'none_of', { values: ['pink'] }))).toContain('does not exist');
    expect(await why(on(width, 'range', { min: 'wide' }))).toContain('must be numbers');
    expect(await why(on(made, 'range', { min: '10' }))).toContain('not accepted');
  });

  it('compare assets and long texts, which a search cannot look up', async () => {
    const long = 'x'.repeat(300);
    await createRule('note', filtered('all', [on(brand, 'equals', { value: long })]));
    expect((await shown(await product({ [brand]: long }), note))?.value).toBe('x');
    expect(await shown(await product({ [brand]: `${long}y` }), note)).toBeNull();
  });

  it('do not apply once a family is gone, and say why', async () => {
    const shoes = await family('shoes');
    await createRule(
      'note',
      filtered('all', [{ field: 'family', op: 'any_of', values: [shoes, familyId] }])
    );
    expect((await shown(await product(), note))?.value).toBe('x');
    await json('DELETE', `/families/${shoes}`);
    expect(await shown(await product(), note)).toBeNull();
    expect(await json<Body[]>('GET', '/rules')).toMatchObject([
      { problem: 'A family of the rule is gone' }
    ]);
  });

  it('let rules share an attribute only when they exclude each other', async () => {
    const colour = await attribute('colour', 'select', options);
    const is = (...values: string[]) => on(colour, 'any_of', { values });
    await createRule('warm', filtered('all', [is('red')], 'warm'));
    expect(await refused('b', filtered('all', [is('red', 'blue')]))).toContain('already writes');
    expect(await refused('b', filtered('any', [is('blue'), on(brand, 'is_empty')]))).toContain(
      'already writes'
    );
    await createRule('cold', filtered('any', [is('blue'), on(colour, 'is_empty')], 'cold'));
    const id = await product({ [colour]: 'red' });
    expect((await shown(id, note))?.value).toBe('warm');
    await set(id, colour, 'blue');
    expect((await shown(id, note))?.value).toBe('cold');
    await unset(id, colour);
    expect(await sources(id, note)).toEqual(['rule:cold@/']);
  });
});

describe('several actions', () => {
  const several = (actions: Body[], extra: Body = {}) => ({
    name: 'Rule',
    enabled: true,
    record_filter: { match: 'all', conditions: [] },
    locales: ['*'],
    channels: ['*'],
    mode: 'keep_in_sync',
    actions,
    ...extra
  });
  const derive = (attribute_id: string, template: string) => ({
    kind: 'derive',
    attribute_id,
    template
  });
  const preset = (attribute_id: string, value: unknown) => ({
    kind: 'default',
    attribute_id,
    value
  });
  type Listed = Created & { problem: string | null; actions: { problem: string | null }[] };
  const problemsOf = async (definition: Body) => {
    const response = await call('POST', `${base}/rules`, {
      code: 'refused',
      entity_type_id: typeId,
      rule: definition
    });
    expect(response.status).toBe(400);
    const body = (await response.json()) as {
      message: string;
      data: { action_problems: { action: number; message: string }[] };
    };
    return { message: body.message, problems: body.data.action_problems };
  };

  it('write under the same conditions, and are taken back together', async () => {
    const created = await createRule(
      'both',
      several([derive(title, '{brand}'), preset(season, 'all')], {
        record_filter: {
          match: 'all',
          conditions: [{ field: 'attribute', attribute_id: model, op: 'is_not_empty' }]
        }
      })
    );
    // The old form cannot say it
    expect(created).not.toHaveProperty('target');
    expect(created).not.toHaveProperty('action');
    const id = await product({ [brand]: 'Acme', [model]: 'One' });
    expect(await shown(id, title)).toEqual({ value: 'Acme', source: 'rule:both' });
    expect(await shown(id, season)).toEqual({ value: 'all', source: 'rule:both' });
    await unset(id, model);
    expect(await shown(id, title)).toBeNull();
    expect(await shown(id, season)).toBeNull();
  });

  it('can read what one above writes, and not what one below does', async () => {
    const first = derive(title, '{brand} {model}');
    const second = derive(note, '{title}!');
    expect(await problemsOf(several([second, first]))).toEqual({
      message: "Action 1: It reads 'title', which action 2 writes; move it below that action",
      problems: [{ action: 0, message: expect.stringContaining('move it below') }]
    });
    await createRule('chain', several([first, second]));
    const id = await product({ [brand]: 'Acme', [model]: 'One' });
    expect((await shown(id, note))?.value).toBe('Acme One!');
    await set(id, model, 'Two');
    expect((await shown(id, note))?.value).toBe('Acme Two!');
  });

  it('can write an attribute with languages and one without', async () => {
    const scopes = { locales: ['en', 'sv'] };
    await createRule('mixed', several([preset(name, 'Chair'), preset(season, 'all')], scopes));
    const id = await product();
    expect((await shown(id, name, 'en'))?.value).toBe('Chair');
    expect((await shown(id, name, 'sv'))?.value).toBe('Chair');
    expect(await sources(id, season)).toEqual(['rule:mixed@/']);
    expect((await problemsOf(several([preset(season, 'x')], scopes))).message).toContain(
      'does not vary by locale'
    );
  });

  it('report a condition only on those that cannot read it', async () => {
    const { problems } = await problemsOf(
      several([preset(name, 'Chair'), preset(season, 'all')], {
        locales: ['en'],
        record_filter: {
          match: 'all',
          conditions: [{ field: 'attribute', attribute_id: description, op: 'is_not_empty' }]
        }
      })
    );
    expect(problems.map(({ action }) => action)).toContain(1);
  });

  it('are found to clash one by one', async () => {
    await createRule('taken', rule(season, { kind: 'default', value: 'x' }));
    await createRule(
      'reader',
      rule(size, { kind: 'derive', template: '{note}', mode: 'keep_in_sync' })
    );
    const { problems } = await problemsOf(
      several([
        derive(title, '{brand}'),
        preset(season, 'all'),
        derive(title, '{model}'),
        derive(note, '{size}')
      ])
    );
    expect(problems).toEqual([
      { action: 1, message: expect.stringContaining("Rule 'taken' already writes") },
      { action: 2, message: expect.stringContaining("Action 1 already writes 'title'") },
      { action: 3, message: expect.stringContaining('cycle') }
    ]);
  });

  it('go on without one that has become wrong, which is told on it', async () => {
    await createRule('both', several([derive(title, '{brand}'), derive(note, '{model}')]));
    await json('PATCH', `/attributes/${model}`, { archived: true });
    const [listed] = await json<Listed[]>('GET', '/rules');
    expect(listed!.problem).toBeNull();
    expect(listed!.actions.map(({ problem }) => problem)).toEqual([
      null,
      expect.stringContaining("'model' not found")
    ]);
    const id = await product({ [brand]: 'Acme' });
    expect((await shown(id, title))?.value).toBe('Acme');
  });

  it('take back what one that is removed wrote', async () => {
    const actions = [derive(title, '{brand}'), preset(season, 'all')];
    const created = await createRule('both', several(actions));
    const id = await product({ [brand]: 'Acme' });
    await json('PUT', `/rules/${created.id}`, { rule: several(actions.slice(0, 1)) });
    await runJobs();
    expect(await shown(id, season)).toBeNull();
    expect((await shown(id, title))?.value).toBe('Acme');
  });

  it('are previewed without those that cannot be applied, or that fail on a record', async () => {
    const amount = async (code: string) =>
      (
        await json('POST', '/attributes', {
          code,
          label: code,
          type: 'number',
          config: { decimals: 2 },
          group_ids: [group]
        })
      ).id;
    await amount('amount');
    const half = await amount('half');
    const id = await product({ [brand]: 'Acme' });
    const result = await json<{
      problem: string | null;
      action_problems: { action: number; message: string }[];
      records: {
        changes: { attribute_id: string; after: unknown }[];
        errors: { attribute_id: string; code: string }[];
      }[];
    }>('POST', '/rules/preview', {
      entity_type_id: typeId,
      entity_ids: [id],
      rule: several([
        derive(note, '{nope}'),
        { kind: 'calculate', attribute_id: half, formula: '{amount} / 2' },
        derive(title, '{brand}')
      ])
    });
    expect(result.problem).toBeNull();
    expect(result.action_problems).toEqual([
      { action: 0, message: expect.stringContaining("'nope' not found") }
    ]);
    expect(result.records).toMatchObject([
      {
        changes: [{ attribute_id: title, after: 'Acme' }],
        errors: [{ attribute_id: half, code: 'missing_input' }]
      }
    ]);
  });

  it('are taken back in the form they were returned in, beside the old one for one action', async () => {
    const created = await createRule('one', several([derive(title, '{brand}')]));
    expect(created).toMatchObject({
      target: { attribute_id: title, locales: ['*'], channels: ['*'] },
      action: { kind: 'derive', template: '{brand}', mode: 'keep_in_sync' }
    });
    const { id, code: _, entity_type_id: __, problem: ___, ...sent } = created;
    expect(await json('PUT', `/rules/${id}`, { rule: sent })).toEqual({
      ...created,
      updated_at: expect.any(String)
    });
    const other = { ...sent, action: { kind: 'default', value: 'x' } };
    expect((await call('PUT', `${base}/rules/${id}`, { rule: other })).status).toBe(400);
  });
});

describe('tables', () => {
  type Pairs = Record<string, unknown>;
  let materials: string;
  let care: string;
  const option = (code: string, retired = false) => ({ code, label: code, retired });

  beforeEach(async () => {
    const list = async (code: string, options: Body[]) =>
      (
        await json('POST', '/attributes', {
          code,
          label: code,
          type: 'multi_select',
          config: { options, min_items: 1 },
          group_ids: [group]
        })
      ).id;
    materials = await list('materials', [option('cotton'), option('wool'), option('silk')]);
    care = await list('care', [option('cold'), option('hand'), option('dry')]);
  });

  const several = (actions: Body[], extra: Body = {}) => ({
    name: 'Rule',
    status: 'active',
    record_filter: { match: 'all', conditions: [] },
    locales: ['*'],
    channels: ['*'],
    mode: 'fill_empty',
    actions,
    ...extra
  });
  const table = (from: string | Body, to: string, pairs: Pairs, extra: Body = {}) => ({
    kind: 'map',
    attribute_id: to,
    from: typeof from === 'string' ? { attribute_id: from } : from,
    pairs: Object.entries(pairs).map(([value, written]) => ({ from: value, to: written })),
    ...extra
  });
  const brands = { Acme: 'Summer', Zed: 'Winter' };
  const seasons = (extra: Body = {}) => table(brand, season, brands, extra);

  it('write what a value stands for, and follow it', async () => {
    await createRule('season', several([seasons()]));
    const record = await product({ [brand]: 'Acme' });
    expect(await shown(record, season)).toEqual({ value: 'Summer', source: 'rule:season' });
    // However it is written
    await set(record, brand, '  zED ');
    expect((await shown(record, season))?.value).toBe('Winter');
    await set(record, brand, 'Other');
    expect(await shown(record, season)).toBeNull();
    await set(record, brand, 'acme');
    await unset(record, brand);
    expect(await shown(record, season)).toBeNull();
  });

  it('write the value for the rest, but nothing where there is no value', async () => {
    await createRule('season', several([seasons({ otherwise: 'All year' })]));
    const record = await product({ [brand]: 'Other' });
    expect((await shown(record, season))?.value).toBe('All year');
    await unset(record, brand);
    expect(await shown(record, season)).toBeNull();
  });

  it('look up each option of a list, and report those they lack', async () => {
    const made = await createRule(
      'care',
      several([table(materials, care, { cotton: ['cold'], wool: ['cold', 'hand'] })])
    );
    const record = await product({ [materials]: ['wool', 'silk', 'cotton'] });
    expect((await shown(record, care))?.value).toEqual(['cold', 'hand']);
    await runJobs();
    const errors = await json<{ items: Body[] }>('GET', `/rules/${made.id}/run-errors`);
    expect(errors.items).toMatchObject([
      { entity_id: record, code: 'no_pair', message: "The table has no pair for 'silk'" }
    ]);
    expect((await shown(record, care))?.value).toEqual(['cold', 'hand']);
  });

  it('list the values without a pair for all records', async () => {
    for (const value of ['Other', 'other ', 'Third', 'Acme']) await product({ [brand]: value });
    await product();
    const definition = several([seasons()]);
    const body = { entity_type_id: typeId, rule: definition };
    expect(await json<Body>('POST', '/rules/preview/totals', body)).toMatchObject({
      set: 1,
      errors: 3,
      unpaired: [
        { attribute_id: season, value: expect.stringMatching(/^other ?$/i), count: 2 },
        { attribute_id: season, value: 'Third', count: 1 }
      ],
      unpaired_truncated: false,
      // The record without a brand
      skipped: [{ reason: 'no_result', count: 1 }]
    });
    const { records } = await json<{ records: { errors: { code: string }[] }[] }>(
      'POST',
      '/rules/preview',
      body
    );
    expect(records.flatMap(({ errors }) => errors.map(({ code }) => code))).toEqual([
      'no_pair',
      'no_pair',
      'no_pair'
    ]);
    const rest = several([seasons({ otherwise: 'x' })]);
    expect(
      await json<Body>('POST', '/rules/preview/totals', { entity_type_id: typeId, rule: rest })
    ).toMatchObject({ set: 4, errors: 0, unpaired: [] });
  });

  it('read the language written, or the one that is named', async () => {
    const same = await createRule(
      'greeting',
      several([table(name, name, { Hi: 'x' })], { locales: ['sv'] })
    ).catch((error: Error) => error);
    expect(same).toBeInstanceOf(Error);
    const target = (
      await json('POST', '/attributes', {
        code: 'slogan',
        label: 'slogan',
        type: 'text',
        config: {},
        localizable: true,
        group_ids: [group]
      })
    ).id;
    const pairs = { Shoe: 'Walk', Sko: 'Vandra' };
    const locales = { locales: ['en', 'sv'] };
    const made = await createRule('slogan', several([table(name, target, pairs)], locales));
    const record = await product();
    await set(record, name, 'Shoe', 'en');
    await set(record, name, 'Sko', 'sv');
    expect((await shown(record, target, 'en'))?.value).toBe('Walk');
    expect((await shown(record, target, 'sv'))?.value).toBe('Vandra');
    const english = table({ attribute_id: name, locale: 'en' }, target, pairs);
    await json('PUT', `/rules/${made.id}`, { rule: several([english], locales) });
    await runJobs();
    expect((await shown(record, target, 'sv'))?.value).toBe('Walk');
  });

  it('are proposed like other values', async () => {
    const record = await product({ [brand]: 'Acme' });
    await createRule('season', several([seasons()], { output: 'propose' }));
    await runJobs();
    expect(await shown(record, season)).toBeNull();
    const requests = JSON.stringify(await json('GET', '/change-requests'));
    expect(requests).toContain('season');
  });

  it('refuse what they cannot turn into the attribute', async () => {
    const refuse = (action: Body) => refused('b', several([action]));
    const twice = await refuse(table(brand, season, { Acme: 'x', ' ACME': 'y' }));
    expect(twice).toContain('Pair 2: pair 1 is for');
    expect(await refuse(table(brand, season, { Acme: 'much too long' }))).toContain('Pair 1:');
    expect(await refuse(table(brand, season, { ' ': 'x' }))).toContain('the value to look up');
    expect(await refuse(table(brand, season, { Acme: '' }))).toContain('the value to write');
    expect(await refuse(seasons({ otherwise: 'much too long' }))).toContain('for the rest');
    expect(await refuse(table(materials, season, { cotton: 'x' }))).toContain('is a multi-select');
    expect(await refuse(table(materials, care, { linen: ['cold'] }))).toContain("'linen'");
    expect(await refuse(table('gone', season, brands))).toContain('gone or archived');
    expect(await refuse(table(name, season, brands))).toContain('choose the locale');
  });

  it('still look up an option that has been retired', async () => {
    const cotton = table(materials, care, { cotton: ['cold'] });
    await createRule('care', several([cotton]));
    const record = await product({ [materials]: ['cotton'] });
    await json('PATCH', `/attributes/${materials}`, {
      config: { options: [option('cotton', true), option('wool'), option('silk')], min_items: 1 }
    });
    const [listed] = await json<{ problem: string | null }[]>('GET', '/rules');
    expect(listed!.problem).toBeNull();
    expect((await shown(record, care))?.value).toEqual(['cold']);
  });
});

describe('defaults for each language', () => {
  const texts = (values: Body, locales = ['en', 'sv']) => ({
    name: 'Rule',
    status: 'active',
    record_filter: { match: 'all', conditions: [] },
    locales,
    channels: ['*'],
    mode: 'fill_empty',
    actions: [{ kind: 'default', attribute_id: name, values }]
  });

  it('are written in their language, and taken back when they are left out', async () => {
    const made = await createRule('name', texts({ en: 'New', sv: 'Ny' }));
    await runJobs();
    const record = await product();
    expect((await shown(record, name, 'en'))?.value).toBe('New');
    expect((await shown(record, name, 'sv'))?.value).toBe('Ny');

    await json('PUT', `/rules/${made.id}`, { rule: texts({ en: 'Newer' }) });
    await runJobs();
    expect(await sources(record, name)).toEqual(['rule:name@en/']);
    expect((await shown(record, name, 'en'))?.value).toBe('Newer');
    // Another rule can fill the language that has none
    await createRule('other', texts({ sv: 'Annan' }, ['sv']));
    await runJobs();
    expect((await shown(record, name, 'sv'))?.value).toBe('Annan');
  });

  it('are refused where the rule or the attribute has no such language', async () => {
    expect(await refused('b', texts({ sv: 'Ny' }, ['en']))).toContain("'sv', which the rule");
    expect(await refused('b', texts({}))).toContain('at least one locale');
    const both = texts({ en: 'New' });
    const [action] = both.actions;
    expect(await refused('b', { ...both, actions: [{ ...action, value: 'x' }] })).toContain(
      'not both'
    );
    const single = { ...both, locales: ['*'], actions: [{ ...action, attribute_id: note }] };
    expect(await refused('b', single)).toContain('does not vary by locale');
  });
});

describe('rules that propose', () => {
  type Item = { attribute_id: string; value: unknown; current_value: unknown; source: string };
  type Request = Created & {
    status: string;
    title: string;
    author: unknown;
    rule: { code: string; name: string } | null;
    entity: { id: string };
    items: Item[];
  };

  /** Runs the jobs, and then what works out proposals for the records that were marked */
  const settle = async () => {
    await runJobs();
    const evaluator = createRuleProposalEvaluator({ db, pollIntervalMs: 5 });
    while ((await evaluator.tick()) > 0);
  };
  const requests = async (query = 'status=pending') =>
    (await json<{ items: Request[] }>('GET', `/change-requests?${query}`)).items;
  const pendingOf = async (entity: string) => {
    const found = await requests(`status=pending&entity_id=${entity}`);
    expect(found.length).toBeLessThan(2);
    return found[0] ? json<Request>('GET', `/change-requests/${found[0].id}`) : null;
  };
  const proposedFor = async (entity: string) =>
    Object.fromEntries(
      ((await pendingOf(entity))?.items ?? []).map(item => [item.attribute_id, item.value])
    );
  const approve = async (entity: string) =>
    json('POST', `/change-requests/${(await pendingOf(entity))!.id}/approve`, {});
  const reject = async (entity: string) =>
    json('POST', `/change-requests/${(await pendingOf(entity))!.id}/reject`, { comment: 'No' });

  const definition = (actions: Body[], extra: Body = {}) => ({
    name: 'Proposing',
    enabled: true,
    record_filter: { match: 'all', conditions: [] },
    locales: ['*'],
    channels: ['*'],
    mode: 'fill_empty',
    output: 'propose',
    actions,
    ...extra
  });
  const where = (attribute_id: string, value: unknown) => ({
    record_filter: {
      match: 'all',
      conditions: [{ field: 'attribute', attribute_id, op: 'equals', value }]
    }
  });
  const titleOf = () => ({ kind: 'derive', attribute_id: title, template: '{brand} {model}' });

  it('writes unless it is told to propose, and stays as it is when that is left out', async () => {
    const { output: _, ...without } = definition([titleOf()]);
    expect((await createRule('writes', without))['output']).toBe('write');
    const proposing = await createRule(
      'proposes',
      definition([{ kind: 'default', attribute_id: note, value: 'x' }])
    );
    expect(proposing['output']).toBe('propose');
    const { output: __, ...renamed } = definition([
      { kind: 'default', attribute_id: note, value: 'y' }
    ]);
    const updated = await json('PUT', `/rules/${proposing.id}`, { rule: renamed });
    expect(updated['output']).toBe('propose');
  });

  it('proposes all of its actions in one request for each record, and follows the record', async () => {
    await createRule(
      'title',
      definition([titleOf(), { kind: 'derive', attribute_id: note, template: 'About {title}' }])
    );
    const id = await product({ [brand]: 'Acme', [model]: 'One' });
    const other = await product({ [brand]: 'Zed', [model]: 'Two' });
    await settle();
    expect(await shown(id, title)).toBeNull();
    const first = (await pendingOf(id))!;
    expect(first).toMatchObject({
      title: 'Proposing',
      author: null,
      rule: { code: 'title', name: 'Proposing' }
    });
    expect(first.items.every(({ source }) => source === 'rule:title')).toBe(true);
    // The second action builds on what the first proposes
    expect(await proposedFor(id)).toEqual({ [title]: 'Acme One', [note]: 'About Acme One' });
    expect(await requests()).toHaveLength(2);
    expect(await requests('rule=title')).toHaveLength(2);
    expect(await requests('without_runs=true')).toHaveLength(0);
    expect(await json('GET', '/change-requests/rules')).toMatchObject([
      { code: 'title', name: 'Proposing', pending: 2 }
    ]);

    // Something else changes, so the same request stays
    await set(id, season, 'all');
    await settle();
    expect((await pendingOf(id))!.id).toBe(first.id);

    await set(id, brand, 'Best');
    await set(id, model, 'Three');
    await settle();
    expect((await pendingOf(id))!.id).not.toBe(first.id);
    expect((await proposedFor(id))[title]).toBe('Best Three');
    // Both saves gave one new request, which replaced the first
    expect(await requests(`entity_id=${id}`)).toHaveLength(2);
    expect((await json<Request>('GET', `/change-requests/${first.id}`)).status).toBe('withdrawn');

    await unset(id, model);
    await settle();
    expect(await pendingOf(id)).toBeNull();
    expect(await pendingOf(other)).not.toBeNull();
  });

  it('keeps the rule as the source of what is approved, with who did, and runs other rules', async () => {
    await createRule('title', definition([titleOf()]));
    await createRule(
      'note',
      rule(note, { kind: 'derive', template: 'About {title}', mode: 'fill_empty' })
    );
    const id = await product({ [brand]: 'Acme', [model]: 'One' });
    await settle();
    // Other rules do not read what is only proposed
    expect(await shown(id, note)).toBeNull();

    await approve(id);
    expect(await shown(id, title)).toEqual({ value: 'Acme One', source: 'rule:title' });
    expect((await shown(id, note))?.value).toBe('About Acme One');
    const [candidate] = (await db.values.listCandidates('default', [id])).filter(
      ({ attribute_id }) => attribute_id === title
    );
    const user = await db.auth.getUser(candidate!.actor!);
    expect(user?.username).toBe('admin');
    await settle();
    expect(await pendingOf(id)).toBeNull();
  });

  it('proposes to take back an approved value, and leaves it behind a hand edit', async () => {
    await createRule(
      'note',
      definition([{ kind: 'default', attribute_id: note, value: 'x' }], where(brand, 'Acme'))
    );
    const id = await product({ [brand]: 'Acme' });
    await settle();
    await approve(id);

    await set(id, brand, 'Zed');
    await settle();
    expect((await shown(id, note))?.value).toBe('x');
    expect((await pendingOf(id))!.items).toMatchObject([{ value: null, current_value: 'x' }]);

    // Nothing would look different with the value of the rule gone
    await set(id, note, 'mine');
    await settle();
    expect(await pendingOf(id)).toBeNull();
    await unset(id, note);
    await settle();
    await approve(id);
    expect(await sources(id, note)).toEqual([]);
  });

  it('does not propose again what was rejected, until something it reads changes', async () => {
    await createRule(
      'note',
      definition([{ kind: 'default', attribute_id: note, value: 'x' }], where(brand, 'Acme'))
    );
    await createRule('title', definition([titleOf()]));
    const id = await product({ [brand]: 'Acme' });
    await settle();
    await reject(id);
    await set(id, season, 'all');
    await settle();
    expect(await pendingOf(id)).toBeNull();
    // Another record is not concerned
    const other = await product({ [brand]: 'Acme' });
    await settle();
    expect(await proposedFor(other)).toEqual({ [note]: 'x' });

    await set(id, model, 'One');
    await settle();
    expect(await proposedFor(id)).toEqual({ [title]: 'Acme One' });
    await reject(id);
    await set(id, model, 'Two');
    await settle();
    expect(await proposedFor(id)).toEqual({ [title]: 'Acme Two' });
  });

  it('is brought in line when it changes its output, is turned off or deleted', async () => {
    const preset = { kind: 'default', attribute_id: note, value: 'x' };
    const id = await product();
    const approved = await product();
    const created = await createRule('note', definition([preset]));
    await settle();
    await approve(approved);
    expect(await proposedFor(id)).toEqual({ [note]: 'x' });
    const run = (await db.jobs.listRuns({ jobType: 'rules.apply', limit: 1, offset: 0 })).items[0];
    expect(run).toMatchObject({ progress_proposed: 2, progress_changed: 0 });

    const update = (extra: Body) =>
      json('PUT', `/rules/${created.id}`, { rule: definition([preset], extra) });
    await update({ output: 'write' });
    await settle();
    expect(await pendingOf(id)).toBeNull();
    expect((await shown(id, note))?.value).toBe('x');

    // What it wrote stays, and only differences are proposed
    await json('PUT', `/rules/${created.id}`, {
      rule: definition([{ ...preset, value: 'y' }])
    });
    await settle();
    expect((await shown(id, note))?.value).toBe('x');
    expect(await proposedFor(id)).toEqual({ [note]: 'y' });

    await update({ enabled: false });
    await settle();
    expect(await pendingOf(id)).toBeNull();
    expect(await sources(approved, note)).toEqual([]);

    await update({ enabled: true });
    await settle();
    expect(await pendingOf(id)).not.toBeNull();
    await json('DELETE', `/rules/${created.id}`);
    await settle();
    expect(await requests()).toEqual([]);
  });

  it('shows an approved value over one set by hand when it overwrites', async () => {
    await createRule('title', definition([titleOf()], { mode: 'overwrite' }));
    const id = await product({ [brand]: 'Acme', [model]: 'One', [title]: 'By hand' });
    await settle();
    expect((await pendingOf(id))!.items).toMatchObject([
      { value: 'Acme One', current_value: 'By hand', stale: false }
    ]);
    expect((await shown(id, title))?.value).toBe('By hand');
    await approve(id);
    expect(await shown(id, title)).toEqual({ value: 'Acme One', source: 'rule:title' });
  });

  it('proposes nothing for an archived record, and again once it is back', async () => {
    await createRule('note', definition([{ kind: 'default', attribute_id: note, value: 'x' }]));
    const id = await product();
    await settle();
    const status = (to: string) => json('PATCH', `/entities/${id}`, { status: to });
    await status('archived');
    await settle();
    expect(await pendingOf(id)).toBeNull();
    await status('active');
    await settle();
    expect(await proposedFor(id)).toEqual({ [note]: 'x' });
  });

  it('is worked out again for the record that survives a merge', async () => {
    await createRule('note', definition([{ kind: 'default', attribute_id: note, value: 'x' }]));
    const survivor = await product();
    const merged = await product();
    await settle();
    const { revision } = await json<{ revision: string }>(
      'POST',
      `/entities/${merged}/merge-preview`,
      { into: survivor }
    );
    await json('POST', `/entities/${merged}/merge`, { into: survivor, revision, choices: {} });
    await settle();
    expect(await proposedFor(survivor)).toEqual({ [note]: 'x' });
    expect(await requests()).toHaveLength(1);
  });

  it('proposes a value for a parent and not for the variants that inherit it', async () => {
    const definitionOf = await json('POST', `/families/${familyId}/variant-definitions`, {
      code: 'by_size',
      label: 'By size',
      levels: [{ axes: [size], attributes: [] }]
    });
    await createRule('note', definition([{ kind: 'default', attribute_id: note, value: 'x' }]));
    const parent = await product({}, { variant_definition_id: definitionOf.id });
    const child = await product({}, { parent_id: parent, axis_values: { [size]: 'S' } });
    await settle();
    expect(await proposedFor(parent)).toEqual({ [note]: 'x' });
    expect(await pendingOf(child)).toBeNull();
    await approve(parent);
    await settle();
    expect((await shown(child, note))?.value).toBe('x');
    expect(await pendingOf(child)).toBeNull();
  });

  it('is decided as a whole, and told about once', async () => {
    const hash = await argon2PasswordHasher.hash(password);
    await db.auth.createUser({
      id: 'other-admin',
      username: 'other',
      email: null,
      display_name: 'Other',
      auth_provider: 'local',
      password_hash: hash,
      is_active: true,
      is_admin: false,
      created_at: now,
      updated_at: now
    });
    const role = await json('POST', '/roles', {
      label: 'Reviewer',
      description: '',
      capabilities: ['workspace.view', 'data.view', 'data.approve']
    });
    await json('PUT', '/members/other-admin', { roles: [role.id] });

    await createRule('note', definition([{ kind: 'default', attribute_id: note, value: 'x' }]));
    const ids = [await product(), await product(), await product()];
    await settle();
    const told = await db.notifications.listNotifications('default', 'other-admin', {
      unreadOnly: false,
      limit: 10,
      offset: 0
    });
    expect(told).toMatchObject({ items: [{ kind: 'change.submitted' }] });

    expect(
      (
        await call('POST', `${base}/change-requests/rules/gone/decision`, {
          decision: 'approve'
        })
      ).status
    ).toBe(404);
    expect(
      (
        await call('POST', `${base}/change-requests/rules/note/decision`, {
          decision: 'reject'
        })
      ).status
    ).toBe(400);
    await json('POST', '/change-requests/rules/note/decision', { decision: 'approve' });
    await runJobs();
    for (const id of ids) expect((await shown(id, note))?.value).toBe('x');
    expect(await json('GET', '/change-requests/rules')).toEqual([]);
  });

  it('leaves what an approver may not decide', async () => {
    const other = (await json('POST', '/attribute-groups', { code: 'other', label: 'Other' })).id;
    await createRule('note', definition([{ kind: 'default', attribute_id: note, value: 'x' }]));
    const id = await product();
    await settle();
    const role = await json('POST', '/roles', {
      label: 'Reviewer',
      description: '',
      capabilities: ['workspace.view', 'data.view', 'data.approve']
    });
    await db.auth.createUser({
      id: 'limited',
      username: 'limited',
      email: null,
      display_name: 'Limited',
      auth_provider: 'local',
      password_hash: await argon2PasswordHasher.hash(password),
      is_active: true,
      is_admin: false,
      created_at: now,
      updated_at: now
    });
    const as = async (attribute_groups: string[]) => {
      const grant = { role_id: role.id, catalogs: [], locales: [], attribute_groups };
      await db.workspaces.setMemberGrants('default', 'limited', [grant], now);
      const response = await app.request('/api/auth/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ username: 'limited', password })
      });
      cookie = response.headers
        .getSetCookie()
        .map(c => c.split(';')[0])
        .join('; ');
    };
    const decide = () =>
      call('POST', `${base}/change-requests/rules/note/decision`, { decision: 'approve' });

    await as([other]);
    expect(await json('GET', '/change-requests/rules')).toEqual([]);
    expect((await decide()).status).toBe(404);

    await as([group]);
    expect(await json('GET', '/change-requests/rules')).toMatchObject([
      { code: 'note', pending: 1 }
    ]);
    expect((await decide()).status).toBe(200);
    await runJobs();
    expect(await shown(id, note)).toEqual({ value: 'x', source: 'rule:note' });
  });

  it('is tried as if it wrote', async () => {
    const id = await product({ [brand]: 'Acme', [model]: 'One' });
    const preview = await json<{ records: { changes: Body[] }[] }>('POST', '/rules/preview', {
      entity_type_id: typeId,
      rule: definition([titleOf()]),
      entity_ids: [id]
    });
    expect(preview.records[0]!.changes).toMatchObject([{ attribute_id: title, after: 'Acme One' }]);
    await settle();
    expect(await requests()).toEqual([]);
  });
});

describe('drafts, pausing and the last run', () => {
  const unfinished = (extra: Body = {}) => ({
    name: 'Unfinished',
    record_filter: { match: 'all', conditions: [] },
    locales: ['*'],
    channels: ['*'],
    mode: 'fill_empty',
    output: 'write',
    actions: [],
    ...extra
  });
  const saveDraft = (code: string, draft: Body) =>
    json('POST', '/rules/drafts', { code, entity_type_id: typeId, draft });
  const setStatus = (id: string, status: string) => json('POST', `/rules/${id}/status`, { status });
  type Activity = {
    rule_id: string;
    values: number;
    last_run: { status: string; at: string; failed: number | null } | null;
  };
  const activityOf = async (id: string) =>
    (await json<Activity[]>('GET', '/rules/activity')).find(({ rule_id }) => rule_id === id)!;
  const copyBrand = (extra: Body = {}) =>
    rule(note, { kind: 'copy', from: { attribute_id: brand }, mode: 'fill_empty' }, extra);
  const proposed = () => db.changeRequests.listOpen('default', ids);
  let ids: string[] = [];

  it('saves a draft that is unfinished, which never writes until it is activated', async () => {
    const id = await product({ [brand]: 'Acme' });
    const draft = unfinished({
      record_filter: {
        match: 'all',
        conditions: [
          { field: null },
          { field: 'attribute', attribute_id: brand, op: 'equals' },
          { field: 'attribute', attribute_id: brand, op: 'is_not_empty' }
        ]
      },
      actions: [
        { kind: 'default', attribute_id: season, value: 'all' },
        { kind: 'default', attribute_id: size },
        { kind: 'derive', template: '' }
      ]
    });
    const saved = await saveDraft('later', draft);
    expect(saved).toMatchObject({
      status: 'draft',
      enabled: false,
      draft,
      updated_by: { name: expect.any(String) },
      record_filter: { conditions: [{ op: 'is_not_empty' }] },
      actions: [{ attribute_id: season }],
      problem: null
    });
    expect(await json('GET', '/rules')).toMatchObject([{ status: 'draft', draft }]);

    await set(id, brand, 'Other');
    await runJobs();
    expect(await sources(id, season)).toEqual([]);
    expect(await activityOf(saved.id)).toMatchObject({ values: 0, last_run: null });

    expect(
      (await call('POST', `${base}/rules/${saved.id}/status`, { status: 'active' })).status
    ).toBe(409);
    expect(
      (
        await call('PUT', `${base}/rules/${saved.id}`, {
          rule: { ...unfinished(), status: 'active' }
        })
      ).status
    ).toBe(400);

    await json('PUT', `/rules/${saved.id}/draft`, { draft: unfinished() });
    const { enabled: _, ...whole } = rule(season, { kind: 'default', value: 'all' });
    const active = await json('PUT', `/rules/${saved.id}`, {
      rule: { ...whole, status: 'active' }
    });
    expect(active).toMatchObject({ status: 'active', enabled: true, draft: null });
    await runJobs();
    expect(await sources(id, season)).toEqual(['rule:later@/']);
    expect(
      (await call('PUT', `${base}/rules/${saved.id}/draft`, { draft: unfinished() })).status
    ).toBe(409);
  });

  it('keeps the values of a paused rule until it is resumed or they are removed', async () => {
    const id = await product({ [brand]: 'Acme' });
    const { id: ruleId } = await createRule('noted', copyBrand());
    await runJobs();
    expect(await activityOf(ruleId)).toMatchObject({
      values: 1,
      last_run: { status: 'succeeded', failed: 0 }
    });
    expect((await call('POST', `${base}/rules/${ruleId}/remove-values`)).status).toBe(409);

    expect(await setStatus(ruleId, 'paused')).toMatchObject({ status: 'paused', enabled: false });
    await runJobs();
    await set(id, brand, 'Other');
    expect(await shown(id, note)).toEqual({ value: 'Acme', source: 'rule:noted' });

    await setStatus(ruleId, 'active');
    expect((await activityOf(ruleId)).last_run?.status).toBe('queued');
    await runJobs();
    expect(await shown(id, note)).toEqual({ value: 'Other', source: 'rule:noted' });

    await setStatus(ruleId, 'paused');
    await json('POST', `/rules/${ruleId}/remove-values`);
    await runJobs();
    expect(await shown(id, note)).toBeNull();
    expect((await activityOf(ruleId)).values).toBe(0);
    expect(await json('GET', '/rules')).toMatchObject([{ status: 'paused' }]);
  });

  it('goes by the status when the job runs, not when it was queued', async () => {
    const id = await product({ [brand]: 'Acme' });
    const { id: ruleId } = await createRule('noted', copyBrand());
    await runJobs();

    await json('PUT', `/rules/${ruleId}`, { rule: copyBrand({ name: 'Renamed' }) });
    await setStatus(ruleId, 'paused');
    await runJobs();
    expect(await shown(id, note)).toEqual({ value: 'Acme', source: 'rule:noted' });

    await json('POST', `/rules/${ruleId}/remove-values`);
    await setStatus(ruleId, 'active');
    await runJobs();
    expect(await shown(id, note)).toEqual({ value: 'Acme', source: 'rule:noted' });
  });

  it('removes the values of one that is turned off the old way, also by an old job', async () => {
    const id = await product({ [brand]: 'Acme' });
    const { id: ruleId } = await createRule('noted', copyBrand());
    await runJobs();
    expect(
      await json('PUT', `/rules/${ruleId}`, { rule: copyBrand({ enabled: false }) })
    ).toMatchObject({ status: 'paused' });
    await runJobs();
    expect(await shown(id, note)).toBeNull();

    await setStatus(ruleId, 'active');
    await runJobs();
    await setStatus(ruleId, 'paused');
    await db.core.transaction(tx =>
      tx.jobs.createRun({
        id: 'old',
        schedule_id: null,
        job_type: 'rules.apply',
        payload: { code: 'noted' },
        priority: 5,
        planned_at: new Date(),
        created_at: new Date(),
        max_attempts: 1,
        dedupe_key: null,
        workspace_id: 'default'
      })
    );
    await runJobs();
    expect(await shown(id, note)).toBeNull();
  });

  it('removes what a paused rule kept when it is deleted', async () => {
    const id = await product({ [brand]: 'Acme' });
    const { id: ruleId } = await createRule('noted', copyBrand());
    await runJobs();
    await setStatus(ruleId, 'paused');
    await json('DELETE', `/rules/${ruleId}`);
    await runJobs();
    expect(await shown(id, note)).toBeNull();
  });

  it('withdraws open proposals when it is paused, and keeps what was approved', async () => {
    const approved = await product({ [brand]: 'Acme' });
    const { id: ruleId } = await createRule('noted', copyBrand({ output: 'propose' }));
    await runJobs();
    ids = [approved];
    const [first] = await proposed();
    await json('POST', `/change-requests/${first!.id}/approve`, {});
    expect((await shown(approved, note))?.value).toBe('Acme');
    const open = await product({ [brand]: 'Bolt' });
    await json('PUT', `/rules/${ruleId}`, { rule: copyBrand({ output: 'propose' }) });
    await runJobs();
    ids = [open];
    expect(await proposed()).toHaveLength(1);

    await setStatus(ruleId, 'paused');
    await runJobs();
    expect(await proposed()).toEqual([]);
    expect((await shown(approved, note))?.value).toBe('Acme');

    await setStatus(ruleId, 'active');
    await runJobs();
    expect(await proposed()).toHaveLength(1);
  });

  it('is refused when it is resumed and another writes the same meanwhile', async () => {
    const { id: ruleId } = await createRule('noted', copyBrand());
    await setStatus(ruleId, 'paused');
    await createRule('other', rule(note, { kind: 'default', value: 'x' }));
    const response = await call('POST', `${base}/rules/${ruleId}/status`, { status: 'active' });
    expect(response.status).toBe(400);
    expect(((await response.json()) as { message: string }).message).toContain("Rule 'other'");
  });

  it('refuses a status and enabled that disagree', async () => {
    await refused('odd', copyBrand({ status: 'active', enabled: false }));
  });

  it('lists the records the last run had errors on', async () => {
    const id = await product({ [size]: 'x' });
    const width = (
      await json('POST', '/attributes', {
        code: 'width',
        label: 'Width',
        type: 'number',
        config: {},
        group_ids: [group]
      })
    ).id;
    const { id: ruleId } = await createRule(
      'half',
      rule(width, { kind: 'calculate', formula: '1 / 0', mode: 'fill_empty' })
    );
    await runJobs();
    expect((await activityOf(ruleId)).last_run).toMatchObject({ status: 'succeeded', failed: 1 });
    expect(await json('GET', `/rules/${ruleId}/run-errors`)).toMatchObject({
      items: [{ entity_id: id, attribute_id: width, code: 'division_by_zero' }],
      next: null,
      restricted: false
    });
    // One that is gone has no page to open
    await db.jobs.deleteFinishedRunsBefore(new Date(Date.now() + 60_000));
    expect((await activityOf(ruleId)).last_run).toMatchObject({ status: 'succeeded', failed: 1 });
    expect(await json('GET', `/rules/${ruleId}/run-errors`)).toMatchObject({ items: [] });
  });

  it('leaves out errors that depend on what the user cannot read', async () => {
    const hidden = (await json('POST', '/attribute-groups', { code: 'hidden', label: 'Hidden' }))
      .id;
    const number = async (code: string, group_id: string) =>
      (
        await json('POST', '/attributes', {
          code,
          label: code,
          type: 'number',
          config: {},
          group_ids: [group_id]
        })
      ).id;
    const cost = await number('cost', hidden);
    const ratio = await number('ratio', group);
    const plain = await number('plain', group);
    typeId = (
      await json('POST', '/entity-types', {
        code: 'other',
        label: 'Other',
        base_group_ids: [group, hidden],
        identifier_types: []
      })
    ).id;
    await product({ [cost]: 5 });
    const { id: ruleId } = await createRule('ratios', {
      name: 'Ratios',
      status: 'active',
      record_filter: { match: 'all', conditions: [] },
      locales: ['*'],
      channels: ['*'],
      mode: 'fill_empty',
      actions: [
        { kind: 'calculate', attribute_id: ratio, formula: '{cost} / 0' },
        { kind: 'calculate', attribute_id: plain, formula: '1 / 0' }
      ]
    });
    await runJobs();
    const errors = () =>
      json<{ items: { attribute_id: string }[]; restricted: boolean }>(
        'GET',
        `/rules/${ruleId}/run-errors`
      );
    expect((await errors()).items).toHaveLength(2);

    const role = (
      await json('POST', '/roles', {
        label: 'Modeller',
        description: '',
        capabilities: ['workspace.view', 'schema.edit']
      })
    ).id;
    const user = await db.auth.createUser({
      id: 'limited',
      username: 'limited',
      email: null,
      display_name: 'Limited',
      auth_provider: 'local',
      password_hash: await argon2PasswordHasher.hash(password),
      is_active: true,
      is_admin: false,
      created_at: now,
      updated_at: now
    });
    const grant = (role_id: string, attribute_groups: string[] = []) => ({
      role_id,
      catalogs: [],
      locales: [],
      attribute_groups
    });
    await db.workspaces.setMemberGrants(
      'default',
      user.id,
      [grant(role), grant('viewer', [group])],
      now
    );
    const login = await app.request('/api/auth/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username: 'limited', password })
    });
    cookie = login.headers
      .getSetCookie()
      .map(c => c.split(';')[0])
      .join('; ');
    expect(await errors()).toMatchObject({ items: [{ attribute_id: plain }], restricted: true });
  });
});

describe('nightly and manual rules', () => {
  const copy = (target: string, from: string, extra: Body = {}, mode = 'fill_empty') =>
    rule(target, { kind: 'copy', from: { attribute_id: from }, mode }, extra);
  const runNow = (id: string) => call('POST', `${base}/rules/${id}/run`);
  /** Runs what is queued, and what that queues */
  const runAll = async () => {
    const queued = () => db.jobs.listRuns({ status: 'queued', limit: 1, offset: 0 });
    for (let left = 20; left > 0 && (await queued()).total > 0; left--) await runJobs();
    expect((await queued()).total).toBe(0);
  };
  const night = async () => {
    await ensureSystemSchedules(db, [nightlyRulesSchedule]);
    const { id } = (await db.jobs.getScheduleByName(nightlyRulesSchedule.name))!;
    await triggerSchedule(db, id);
    await runAll();
  };
  type Activity = {
    rule_id: string;
    last_run: { status: string; failed: number | null; progress: unknown } | null;
  };
  const lastRunOf = async (id: string) =>
    (await json<Activity[]>('GET', '/rules/activity')).find(({ rule_id }) => rule_id === id)!
      .last_run;
  const appliedInOrder = async () =>
    (await db.jobs.listRuns({ jobType: 'rules.apply', limit: 50, offset: 0 })).items
      .toSorted((a, b) => (a.started_at?.getTime() ?? 0) - (b.started_at?.getTime() ?? 0))
      .map(({ payload }) => payload['code']);

  it('run on change unless told otherwise, and stay as they are when that is left out', async () => {
    const { id } = await createRule('noted', copy(note, brand));
    expect(await json('GET', '/rules')).toMatchObject([{ runs: 'on_change' }]);
    await json('PUT', `/rules/${id}`, { rule: copy(note, brand, { runs: 'nightly' }) });
    await json('PUT', `/rules/${id}`, { rule: copy(note, brand, { name: 'Renamed' }) });
    expect(await json('GET', '/rules')).toMatchObject([{ name: 'Renamed', runs: 'nightly' }]);
  });

  it.each(['nightly', 'manual'])('do nothing when saved or when records change: %s', async runs => {
    const id = await product({ [brand]: 'Acme' });
    const { id: ruleId } = await createRule('noted', copy(note, brand, { runs }));
    await runAll();
    expect(await lastRunOf(ruleId)).toBeNull();
    await set(id, brand, 'Other');
    const later = await product({ [brand]: 'Later' });
    await json('POST', `/rules/${ruleId}/status`, { status: 'paused' });
    await json('POST', `/rules/${ruleId}/status`, { status: 'active' });
    await runAll();
    expect(await shown(id, note)).toBeNull();
    expect(await shown(later, note)).toBeNull();
  });

  it('are run by hand, one run at a time, with progress', async () => {
    const id = await product({ [brand]: 'Acme' });
    const { id: ruleId } = await createRule('noted', copy(note, brand, { runs: 'manual' }));
    expect((await runNow(ruleId)).status).toBe(200);
    expect(await lastRunOf(ruleId)).toMatchObject({
      status: 'queued',
      progress: { total: null, done: 0 }
    });
    expect((await runNow(ruleId)).status).toBe(409);
    await runAll();
    expect(await shown(id, note)).toEqual({ value: 'Acme', source: 'rule:noted' });
    expect(await lastRunOf(ruleId)).toMatchObject({
      status: 'succeeded',
      failed: 0,
      progress: null
    });

    // Its values wait for the next run
    await set(id, brand, 'Other');
    expect(await shown(id, note)).toEqual({ value: 'Acme', source: 'rule:noted' });
    expect((await runNow(ruleId)).status).toBe(200);
    await runAll();
    expect(await shown(id, note)).toEqual({ value: 'Other', source: 'rule:noted' });
  });

  it('can only be run by hand when active, applicable and not a check', async () => {
    await product({ [brand]: 'Acme' });
    const onChange = await createRule('noted', copy(note, brand));
    await runAll();
    expect((await runNow(onChange.id)).status).toBe(200);
    await runAll();
    await json('POST', `/rules/${onChange.id}/status`, { status: 'paused' });
    expect((await runNow(onChange.id)).status).toBe(409);
    expect((await runNow('gone')).status).toBe(404);

    const check = await json('POST', '/rules', {
      code: 'checked',
      entity_type_id: typeId,
      rule: {
        name: 'Checked',
        status: 'active',
        record_filter: { match: 'all', conditions: [] },
        locales: ['*'],
        channels: ['web'],
        check: {
          requirement: {
            match: 'all',
            conditions: [{ field: 'attribute', attribute_id: brand, op: 'is_not_empty' }]
          },
          severity: 'warning',
          message: 'Say which brand'
        }
      }
    });
    expect(check['runs']).toBe('on_change');
    expect((await runNow(check.id)).status).toBe(400);
  });

  it('keep the value of a record that stops matching until the next run', async () => {
    const id = await product({ [brand]: 'Acme', [season]: 'summer' });
    const { id: ruleId } = await createRule(
      'noted',
      copy(note, brand, {
        runs: 'manual',
        conditions: [{ operator: 'equals', attribute_id: season, value: 'summer' }]
      })
    );
    await runNow(ruleId);
    await runAll();
    await set(id, season, 'winter');
    expect(await shown(id, note)).toEqual({ value: 'Acme', source: 'rule:noted' });
    await runNow(ruleId);
    await runAll();
    expect(await shown(id, note)).toBeNull();
  });

  it('give way at once to another source where they fill what is empty', async () => {
    const id = await product({ [brand]: 'Acme' });
    const { id: ruleId } = await createRule('noted', copy(note, brand, { runs: 'manual' }));
    // Follows the rule, and what takes its place
    await createRule('titled', copy(title, note, {}, 'keep_in_sync'));
    await runNow(ruleId);
    await runAll();
    expect(await shown(id, title)).toEqual({ value: 'Acme', source: 'rule:titled' });

    const address = { entityId: id, attributeId: note, source: 'import:erp' };
    await setValue(db, { workspaceId: 'default' }, address, 'From ERP');
    expect(await shown(id, note)).toEqual({ value: 'From ERP', source: 'import:erp' });
    expect(await sources(id, note)).toEqual(['import:erp@/']);
    expect(await shown(id, title)).toEqual({ value: 'From ERP', source: 'rule:titled' });
  });

  it('run at night, each after those it reads, and are followed by rules on change', async () => {
    const id = await product({ [brand]: 'Acme' });
    // By code they would run the other way
    await createRule('a_last', copy(title, note, { runs: 'nightly' }, 'keep_in_sync'));
    await createRule('b_first', copy(note, brand, { runs: 'nightly' }, 'keep_in_sync'));
    await createRule('c_manual', copy(model, brand, { runs: 'manual' }));
    await createRule('d_follows', copy(size, title, {}, 'keep_in_sync'));
    await runAll();
    expect(await shown(id, note)).toBeNull();

    await night();
    expect(await shown(id, note)).toEqual({ value: 'Acme', source: 'rule:b_first' });
    expect(await shown(id, title)).toEqual({ value: 'Acme', source: 'rule:a_last' });
    expect(await shown(id, size)).toEqual({ value: 'Acme', source: 'rule:d_follows' });
    expect(await shown(id, model)).toBeNull();
    expect(await appliedInOrder()).toEqual(['d_follows', 'b_first', 'a_last']);
  });

  it('go on with the next rule when one of the night has failed', async () => {
    const id = await product({ [brand]: 'Acme' });
    await createRule('a_fails', copy(note, brand, { runs: 'nightly' }));
    await createRule(
      'b_paused',
      copy(size, brand, { runs: 'nightly', status: 'paused', enabled: false })
    );
    await createRule('c_runs', copy(title, brand, { runs: 'nightly' }));
    const nightly = { id: 'night', next: ['b_paused', 'c_runs'] };
    const run = await enqueueJob(
      db,
      APPLY_RULE,
      { code: 'a_fails', remove: false, nightly },
      { workspaceId: 'default' }
    );
    await db.jobs.cancelQueuedRun(run.id, new Date());
    await createApplyRuleJob(db).onFailed!(run);
    await runAll();
    expect(await shown(id, title)).toEqual({ value: 'Acme', source: 'rule:c_runs' });
    // Told of twice, as after a retry, the next still runs once
    await createApplyRuleJob(db).onFailed!(run);
    expect((await appliedInOrder()).filter(code => code === 'c_runs')).toHaveLength(1);
  });

  it('propose only when they run', async () => {
    const id = await product({ [brand]: 'Acme' });
    const proposed = () => db.changeRequests.listOpen('default', [id]);
    const evaluate = async () => {
      const evaluator = createRuleProposalEvaluator({ db, pollIntervalMs: 5 });
      while ((await evaluator.tick()) > 0);
    };
    const { id: ruleId } = await createRule(
      'noted',
      copy(note, brand, { runs: 'manual', output: 'propose' })
    );
    await set(id, brand, 'Other');
    await runAll();
    await evaluate();
    expect(await proposed()).toHaveLength(0);
    await runNow(ruleId);
    await runAll();
    expect(await proposed()).toHaveLength(1);
  });
});

describe('defaults for catalogs', () => {
  const inCatalogs = (catalogs: string[], extra: Body = {}, value: unknown = '30 days') => ({
    name: 'Returns',
    status: 'active',
    record_filter: { match: 'all', conditions: [] },
    locales: ['*'],
    channels: ['*'],
    catalogs,
    mode: 'fill_empty',
    actions: [{ kind: 'default', attribute_id: description, value }],
    ...extra
  });
  const catalogOf = (code: string, extra: Body = {}) =>
    json('POST', '/catalogs', { code, label: code, ...extra });
  const place = (id: string, catalog: string, mode: string) =>
    json('PUT', `/entities/${id}/catalogs/${catalog}`, { catalog, mode });
  const pathOf = (id: string, catalog: string) =>
    `/entities/${id}/values/${description}/*/${catalog}/*`;
  /** What the record shows for the catalog, with the source and catalog it came from */
  const inCatalog = async (id: string, catalog: string) => {
    const found = await json<{
      value: unknown;
      from: { source: string; catalog: string };
    } | null>('GET', pathOf(id, catalog)).catch(() => null);
    return found && [found.value, found.from.source, found.from.catalog];
  };
  const own = async (id: string) =>
    (await db.values.listCandidates('default', [id]))
      .filter(({ attribute_id }) => attribute_id === description)
      .map(({ source, catalog }) => `${source}@${catalog}`)
      .toSorted();
  const byDefault = ['30 days', 'rule:returns', 'germany'];
  const asks = (op: string, rest: Body = {}, attribute_id = description) => [
    {
      entity_type_id: typeId,
      record_filter: {
        match: 'all',
        conditions: [{ field: 'attribute', attribute_id, op, ...rest }]
      }
    }
  ];
  const sized = async () =>
    (
      await json('POST', `/families/${familyId}/variant-definitions`, {
        code: 'sizes',
        label: 'Sizes',
        levels: [{ axes: [size], attributes: [] }]
      })
    ).id;

  beforeEach(async () => {
    await json('PATCH', `/attributes/${description}`, { overridable: true });
    await catalogOf('germany');
    await catalogOf('norway');
  });

  it('are for the records in the catalogs, before the shared value', async () => {
    const both = await product(
      { [description]: 'shared' },
      { catalog_codes: ['germany', 'norway'] }
    );
    const outside = await product();
    await createRule('returns', inCatalogs(['germany', 'norway']));
    await runJobs();
    expect(await inCatalog(both, 'germany')).toEqual(byDefault);
    expect(await inCatalog(both, 'norway')).toEqual(['30 days', 'rule:returns', 'norway']);
    expect((await shown(both, description))?.value).toBe('shared');
    expect(await own(outside)).toEqual([]);

    const created = await product({}, { catalog_codes: ['germany'] });
    expect(await own(created)).toEqual(['rule:returns@germany']);
  });

  it('give way to a value set by hand, and come back without it', async () => {
    await createRule('returns', inCatalogs(['germany']));
    const id = await product({}, { catalog_codes: ['germany'] });
    await json('PUT', pathOf(id, 'germany'), { value: '14 days' });
    expect(await own(id)).toEqual(['ui@germany']);
    await runJobs();
    expect(await inCatalog(id, 'germany')).toEqual(['14 days', 'ui', 'germany']);
    await json('DELETE', pathOf(id, 'germany'));
    expect(await inCatalog(id, 'germany')).toEqual(byDefault);
  });

  it('come after the value of a channel', async () => {
    await createRule('returns', inCatalogs(['germany']));
    await json('PATCH', '/channels/web', { catalog_code: 'germany' });
    const id = await product({}, { catalog_codes: ['germany'] });
    expect(await shown(id, description, '*', 'web')).toEqual({
      value: '30 days',
      source: 'rule:returns'
    });
    await set(id, description, 'web only', '*', 'web');
    expect((await shown(id, description, '*', 'web'))?.value).toBe('web only');
  });

  it('do not hide the value of a product model on its variants', async () => {
    const root = await product(
      {},
      { variant_definition_id: await sized(), catalog_codes: ['germany'] }
    );
    const child = await product({}, { parent_id: root, axis_values: { [size]: 'S' } });
    await json('PUT', pathOf(root, 'germany'), { value: 'model' });
    await createRule('returns', inCatalogs(['germany']));
    await runJobs();
    expect(await own(child)).toEqual([]);
    expect(await inCatalog(child, 'germany')).toEqual(['model', 'ui', 'germany']);
  });

  it('follow a record in and out of the catalog', async () => {
    await createRule('returns', inCatalogs(['germany']));
    const id = await product();
    await place(id, 'germany', 'include');
    expect(await own(id)).toEqual(['rule:returns@germany']);
    const { items } = await json<{ items: { sequence: number }[] }>(
      'GET',
      `/entities/${id}/history`
    );
    await place(id, 'germany', 'exclude');
    expect(await own(id)).toEqual([]);

    await json('POST', `/entities/${id}/history/${items[0]!.sequence}/restore`, {});
    expect(await own(id)).toEqual(['rule:returns@germany']);
  });

  it('follow the variant that has a model in the catalog', async () => {
    await createRule('returns', inCatalogs(['germany']));
    const root = await product({}, { variant_definition_id: await sized() });
    const child = await product(
      {},
      { parent_id: root, axis_values: { [size]: 'S' }, catalog_codes: ['germany'] }
    );
    expect(await own(root)).toEqual(['rule:returns@germany']);
    expect(await own(child)).toEqual([]);
    await place(child, 'germany', 'exclude');
    expect(await own(root)).toEqual([]);
    await place(child, 'germany', 'include');
    expect(await own(root)).toEqual(['rule:returns@germany']);
    await json('DELETE', `/entities/${child}`);
    expect(await own(root)).toEqual([]);
  });

  it('follow the conditions of the catalog, also for many records at once', async () => {
    await createRule('returns', inCatalogs(['germany']));
    await runJobs();
    const few = await product({ [brand]: 'Few' });
    const many: string[] = [];
    for (let index = 0; index < 51; index++) many.push(await product({ [brand]: 'Many' }));
    const is = (value: string) => ({
      catalog: 'germany',
      criteria: asks('any_of', { values: [value] }, brand)
    });
    await json('PATCH', '/catalogs/germany', is('Few'));
    expect(await own(few)).toEqual(['rule:returns@germany']);

    await json('PATCH', '/catalogs/germany', is('Many'));
    await runJobs();
    expect(await own(few)).toEqual([]);
    for (const id of many) expect(await own(id)).toEqual(['rule:returns@germany']);
  });

  it('keep their values while paused, and can be moved to another catalog', async () => {
    const { id: ruleId } = await createRule('returns', inCatalogs(['germany']));
    const id = await product({}, { catalog_codes: ['germany', 'norway'] });
    await json('PUT', `/rules/${ruleId}`, { rule: inCatalogs(['norway']) });
    await runJobs();
    expect(await own(id)).toEqual(['rule:returns@norway']);

    await json('POST', `/rules/${ruleId}/status`, { status: 'paused' });
    await runJobs();
    expect(await own(id)).toEqual(['rule:returns@norway']);
    await json('POST', `/rules/${ruleId}/remove-values`);
    await runJobs();
    expect(await own(id)).toEqual([]);
  });

  it('keep the catalogs when a client from before them saves the rule', async () => {
    const { id } = await createRule('returns', inCatalogs(['germany']));
    const { catalogs: _left, ...older } = inCatalogs([]);
    expect((await json('PUT', `/rules/${id}`, { rule: older }))['catalogs']).toEqual(['germany']);
    const forChannel = { ...older, channels: ['web'] };
    expect((await json('PUT', `/rules/${id}`, { rule: forChannel }))['catalogs']).toEqual([]);
  });

  it('are previewed for the records in the catalog only', async () => {
    const inside = await product({}, { catalog_codes: ['germany'] });
    const outside = await product();
    const about = { entity_type_id: typeId, rule: inCatalogs(['germany']) };
    const { records } = await json<{ records: Body[] }>('POST', '/rules/preview', about);
    expect(records).toHaveLength(1);
    expect(records[0]).toMatchObject({
      entity_id: inside,
      matches: true,
      changes: [{ catalog: 'germany', channel: '*', before: null, after: '30 days' }]
    });
    const other = await json<{ records: Body[] }>('POST', '/rules/preview', {
      ...about,
      entity_ids: [outside]
    });
    expect(other.records[0]).toMatchObject({ matches: false, unmet: [], changes: [] });
    expect(await json('POST', '/rules/preview/totals', about)).toMatchObject({
      total: 2,
      matched: 1,
      set: 1,
      skipped: []
    });
    expect(await own(inside)).toEqual([]);
  });

  it('are proposed for review', async () => {
    const evaluator = createRuleProposalEvaluator({ db, pollIntervalMs: 5 });
    const propose = async () => {
      while ((await evaluator.tick()) > 0);
    };
    await createRule('returns', inCatalogs(['germany'], { output: 'propose' }));
    await runJobs();
    const id = await product();
    const pending = async () =>
      (await db.changeRequests.listOpen('default', [id])).filter(
        ({ status }) => status === 'pending'
      );
    await propose();
    expect(await pending()).toEqual([]);
    await place(id, 'germany', 'include');
    await propose();
    const [request] = await pending();
    expect(await db.changeRequests.listItems(request!.id)).toMatchObject([
      { catalog: 'germany', channel: '', value: '30 days' }
    ]);
    expect(await own(id)).toEqual([]);
    await json('POST', `/change-requests/${request!.id}/approve`, {});
    expect(await inCatalog(id, 'germany')).toEqual(byDefault);
  });

  it('are counted apart from the values set on records', async () => {
    await createRule('returns', inCatalogs(['germany']));
    await product({}, { catalog_codes: ['germany'] });
    const byHand = await product({}, { catalog_codes: ['germany'] });
    await json('PUT', pathOf(byHand, 'germany'), { value: '14 days' });
    const { attributes } = await json<{ attributes: Body[] }>('GET', '/catalogs/germany/overview');
    expect(attributes).toEqual([{ attribute_id: description, records: 1, defaulted: 1 }]);
  });

  it('refuse what a catalog cannot have, and what its conditions look at', async () => {
    const write = (attribute_id: string) => [{ kind: 'default', attribute_id, value: 'x' }];
    expect(await refused('bad', inCatalogs(['germany'], { actions: write(brand) }))).toBe(
      "Attribute 'brand' does not vary by catalog"
    );
    expect(await refused('bad', inCatalogs(['gone']))).toBe("Catalog 'gone' not found");
    await refused('bad', inCatalogs(['germany'], { channels: ['web'] }));
    await refused(
      'bad',
      inCatalogs(['germany'], {
        actions: [{ kind: 'derive', attribute_id: description, template: '{brand}' }]
      })
    );

    const criteria = asks('is_empty');
    await json('PATCH', '/catalogs/germany', { criteria });
    expect(await refused('returns', inCatalogs(['germany']))).toContain('entering and leaving');
    // What one catalog looks at does not depend on another
    await createRule('returns', inCatalogs(['norway']));
    const response = await call('PATCH', `${base}/catalogs/norway`, { criteria });
    expect(response.status).toBe(409);
    expect(((await response.json()) as { message: string }).message).toContain(
      'entering and leaving'
    );
  });

  it('refuse conditions that lead back through another catalog', async () => {
    await createRule('returns', inCatalogs(['germany']));
    await json('PATCH', '/catalogs/norway', { criteria: asks('is_empty') });
    const follows = {
      criteria: [
        {
          entity_type_id: typeId,
          record_filter: {
            match: 'all',
            conditions: [{ field: 'catalog', op: 'any_of', values: ['norway'] }]
          }
        }
      ]
    };
    expect((await call('PATCH', `${base}/catalogs/germany`, follows)).status).toBe(409);
  });
});
