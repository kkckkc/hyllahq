import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { QualityCell } from '@hyllahq/api-types/qualityContract';
import { createApp } from '../../app';
import { argon2PasswordHasher } from '../../auth/argon2PasswordHasher';
import { createAuthProvider } from '../../auth/authProviderRegistry';
import { createJwtTokenService } from '../../auth/jwtTokenService';
import { loadServerConfig } from '../../config';
import { createTestDatabase } from '../../db/contract-tests/createTestDatabase';
import type { DatabaseAdapter } from '../../db/database';
import type { SpellChecker } from '../../spellcheck/spellChecker';
import { createAdminUser } from '../auth/createAdminUser';
import { loadExternalConnectorConfig } from '../../config';
import type { ExternalConnectorEnv } from '../externalConnectors/externalConnector';
import { SandboxError } from '../externalConnectors/sandbox/protocol';
import type { SandboxRun } from '../externalConnectors/sandbox/sandboxRunner';
import { createQualityEvaluator } from './qualityEvaluator';

const config = loadServerConfig({ JWT_SECRET: 'x'.repeat(32) });
const password = 'correct horse';
const base = '/workspaces/default';
const now = new Date();

let db: DatabaseAdapter;
let app: ReturnType<typeof createApp>;
let admin: string;
let typeId: string;
let product: string;
let name: string;
let body: string;
let down: boolean;
let calls: number;
let clock: Date;
/** Runs inside a check, to change things while an entity is being scored. */
let during: (() => Promise<unknown>) | undefined;

let sandboxRuns: SandboxRun[];
let sandboxAnswer: () => unknown;
const externalEnv: ExternalConnectorEnv = {
  config: loadExternalConnectorConfig({}),
  run: async run => {
    sandboxRuns.push(run);
    return { page: sandboxAnswer(), logs: [] } as never;
  }
};

const installChecker = async (enabled = true) => {
  const bundleId = randomUUID();
  await db.externalConnectors.insertBundle({
    id: bundleId,
    workspace_id: 'default',
    code: 'words',
    version: '1',
    content_hash: randomUUID(),
    manifest: {
      manifest_version: 1,
      code: 'words',
      label: 'Words',
      version: '1',
      directions: ['spellcheck'],
      allowed_hosts: [],
      config_fields: []
    },
    source: 'globalThis.spellcheck = async () => ({});',
    created_at: now
  });
  await db.externalConnectors.saveInstallation({
    id: randomUUID(),
    workspace_id: 'default',
    code: 'words',
    bundle_id: bundleId,
    enabled,
    approved_hosts: [],
    config: {},
    credential_encrypted: null,
    created_at: now,
    updated_at: now
  });
};

const mistakes = ['teh', 'shrit', 'Hylla'];

const checker: SpellChecker = {
  code: 'fake',
  check: async (text, locale) => {
    if (down) throw new Error('unreachable');
    if (locale === 'da-DK') return { status: 'unsupported' };
    if (text.includes('OVERSIZED')) return { status: 'too_long' };
    calls += 1;
    await during?.();
    return {
      status: 'checked',
      issues: mistakes
        .filter(word => text.includes(word))
        .map(word => ({ word, suggestions: ['fix'] }))
    };
  }
};

const call = (method: string, path: string, payload?: unknown, cookie = admin) =>
  app.request(`/api${path}`, {
    method,
    headers: { 'content-type': 'application/json', cookie },
    body: payload === undefined ? undefined : JSON.stringify(payload)
  });

const json = async <T>(method: string, path: string, payload?: unknown, cookie = admin) => {
  const response = await call(method, path, payload, cookie);
  if (!response.ok)
    throw new Error(`${method} ${path}: ${response.status} ${await response.text()}`);
  return (await response.json()) as T;
};

const login = async (username: string) => {
  const response = await app.request('/api/auth/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ username, password })
  });
  return response.headers
    .getSetCookie()
    .map(cookie => cookie.split(';')[0])
    .join('; ');
};

const put = async (attribute: string, locale: string, value: string, entity = product) =>
  json('PUT', `${base}/entities/${entity}/values/${attribute}/${locale}/*/*`, { value });

const score = async () => {
  const evaluator = createQualityEvaluator({
    db,
    checker,
    external: externalEnv,
    pollIntervalMs: 10,
    now: () => clock
  });
  // Marks are due by the real clock, which the test clock must not fall behind
  if (clock < new Date()) clock = new Date();
  return evaluator.tick();
};

const quality = (entity = product, cookie = admin) =>
  json<{ pending: boolean; spell_checker: string; cells: QualityCell[] }>(
    'GET',
    `${base}/entities/${entity}/quality`,
    undefined,
    cookie
  );

const cell = async (locale: string, entity = product) =>
  (await quality(entity)).cells.find(c => c.locale === locale)!;

const addCriterion = (criterion: Record<string, unknown>) =>
  json<{ id: string }>('POST', `${base}/entity-types/${typeId}/quality-criteria`, {
    criterion: { weight: 1, channel: null, config: {}, ...criterion }
  });

const addSpelling = () => addCriterion({ kind: 'spelling', config: { attribute_ids: [] } });

/**
 * Signs in a new reader limited by each grant; a limit left out is none. A member holds one grant
 * per role, so the grants are of different roles that can view records.
 */
const reader = async (username: string, grants: { catalogs?: string[]; locales?: string[] }[]) => {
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
    grants.map((grant, index) => ({
      role_id: ['viewer', 'editor'][index]!,
      catalogs: grant.catalogs ?? [],
      locales: grant.locales ?? [],
      attribute_groups: []
    })),
    now
  );
  return login(username);
};

beforeEach(async () => {
  down = false;
  sandboxRuns = [];
  sandboxAnswer = () => ({ status: 'checked', issues: [] });
  calls = 0;
  clock = new Date();
  during = undefined;
  db = await createTestDatabase();
  await createAdminUser(db, argon2PasswordHasher, { username: 'admin', password });
  app = createApp({
    passwordHasher: argon2PasswordHasher,
    db,
    config,
    authProvider: createAuthProvider('local', { db, passwordHasher: argon2PasswordHasher }),
    tokenService: createJwtTokenService(config.jwt)
  });
  admin = await login('admin');

  for (const code of ['en', 'sv-SE', 'da-DK']) {
    await db.locales.createLocale({
      workspace_id: 'default',
      code,
      label: code,
      fallback_code: code === 'en' ? null : 'en',
      enabled: true,
      created_at: now
    });
  }
  await db.locales.createChannel({
    workspace_id: 'default',
    code: 'web',
    label: 'Web',
    locale_codes: ['en', 'sv-SE', 'da-DK'],
    catalog_code: null,
    category_trees: [],
    syndication_level: null,
    currency_codes: [],
    attribute_mappings: [],
    templates: [],
    created_at: now
  });

  typeId = (
    await json<{ id: string }>('POST', `${base}/entity-types`, { code: 'item', label: 'Item' })
  ).id;
  const group = randomUUID();
  await db.attributes.createGroup({
    id: group,
    workspace_id: 'default',
    code: 'copy',
    label: 'Copy',
    scope_kind: 'global',
    scope_id: null,
    sort_order: 0,
    sources: null,
    created_at: now,
    updated_at: now
  });
  await db.entities.setEntityTypeGroups('default', typeId, [group]);
  const attribute = async (payload: Record<string, unknown>) =>
    (
      await json<{ id: string }>('POST', `${base}/attributes`, {
        group_ids: [group],
        config: {},
        localizable: true,
        ...payload
      })
    ).id;
  name = await attribute({ code: 'name', label: 'Name', type: 'text' });
  body = await attribute({ code: 'body', label: 'Body', type: 'rich_text' });
  product = (await json<{ id: string }>('POST', `${base}/entities`, { entity_type_id: typeId })).id;
});

afterEach(() => db.core.close());

describe('quality API', () => {
  it('scores nothing until there are criteria', async () => {
    await put(name, 'en', 'teh');
    expect(await score()).toBe(0);
    expect(await quality()).toMatchObject({ pending: false, cells: [] });
  });

  it('weighs the criteria into a score per locale', async () => {
    await addCriterion({
      kind: 'text_length',
      weight: 3,
      config: { attribute_id: name, min: 2, unit: 'words' }
    });
    await addSpelling();
    await put(name, 'en', 'Blue shrit');
    await put(name, 'sv-SE', 'Skjorta');
    expect(await quality()).toMatchObject({ pending: true, spell_checker: 'none' });
    await score();

    expect(await cell('en')).toMatchObject({
      score: 75,
      spelling: [{ attribute_id: name, words: [{ word: 'shrit', suggestions: ['fix'] }] }]
    });
    // Spelling passes, the length does not
    expect(await cell('sv-SE')).toMatchObject({ score: 25, spelling: [] });
    // Nothing to spell check without a value, and Danish has no value either
    expect(await cell('da-DK')).toMatchObject({ score: 0 });
    expect((await quality()).pending).toBe(false);

    await put(name, 'en', 'Blue shirt');
    await score();
    expect(await cell('en')).toMatchObject({ score: 100, spelling: [] });
  });

  it('leaves out languages the checker does not know', async () => {
    await addSpelling();
    await put(name, 'da-DK', 'teh');
    await score();
    expect(await cell('da-DK')).toMatchObject({
      score: null,
      criteria: [{ status: 'unsupported' }]
    });
  });

  it('checks rich text without its markup, and only texts that changed', async () => {
    await addSpelling();
    await put(body, 'en', '<p>sh<b>rit</b></p>');
    await score();
    expect((await cell('en')).spelling[0]?.words[0]?.word).toBe('shrit');
    expect(calls).toBe(1);
    await json('POST', `${base}/quality/recheck`);
    await score();
    expect(calls).toBe(1);
  });

  it('judges variants on what they inherit', async () => {
    await addSpelling();
    const child = randomUUID();
    const parent = (await db.entities.getEntity('default', product))!;
    await db.entities.createEntity({ ...parent, id: child, parent_id: product });
    await put(name, 'en', 'teh');
    // The parent's value marks the variant too
    await score();
    expect(await cell('en', child)).toMatchObject({ score: 0 });
  });

  it('counts rule warnings and outdated translations', async () => {
    await addCriterion({ kind: 'translations_current' });
    await addCriterion({ kind: 'rule_warnings' });
    await json('PATCH', `${base}/attributes/${name}`, {
      config: { max_length: 3, severity: 'warning' }
    });
    await put(name, 'en', 'Hat');
    await put(name, 'sv-SE', 'Hatten');
    await score();
    expect(await cell('sv-SE')).toMatchObject({ score: 50 });
    await put(name, 'en', 'Cap');
    await score();
    expect(await cell('sv-SE')).toMatchObject({ score: 0 });
  });

  it('counts images and completeness', async () => {
    await addCriterion({ kind: 'image_count', config: { min: 1 } });
    await addCriterion({ kind: 'completeness' });
    await score();
    // Nothing is required, so completeness has nothing to judge
    expect(await cell('en')).toMatchObject({
      score: 0,
      // Criteria added in the same millisecond have no order of their own
      criteria: expect.arrayContaining([
        expect.objectContaining({ kind: 'image_count', fraction: 0 }),
        expect.objectContaining({ kind: 'completeness', status: 'not_applicable' })
      ])
    });
    await json('PUT', `${base}/entity-types/${typeId}/requirements`, {
      requirements: [{ channel: 'web', attribute_id: name }]
    });
    await put(name, 'en', 'Chair');
    await score();
    expect(await cell('en')).toMatchObject({ score: 50 });
  });

  it('scores the share of the required assets, also those that do not block', async () => {
    await json('PATCH', `${base}/entity-types/${typeId}`, {
      asset_roles: [
        { role: 'gallery', kinds: null },
        { role: 'certificate', kinds: null }
      ]
    });
    await addCriterion({ kind: 'asset_requirements' });
    await score();
    expect(await cell('en')).toMatchObject({ score: null });

    const image = { channel: 'web', role_code: 'gallery', kind: 'image', min_count: 1 };
    const certificate = { ...image, role_code: 'certificate', kind: 'document', blocking: true };
    await json('PUT', `${base}/entity-types/${typeId}/asset-requirements`, {
      requirements: [{ ...image, blocking: false }, certificate]
    });
    await score();
    expect(await cell('en')).toMatchObject({ score: 0 });

    const assetId = randomUUID();
    const at = new Date();
    await db.assets.createAsset({
      id: assetId,
      workspace_id: 'default',
      kind: 'image',
      name: 'chair.jpg',
      content_type: 'image/jpeg',
      size: 1,
      sha256: 'a'.repeat(64),
      file_key: randomUUID(),
      width: 1,
      height: 1,
      duration_ms: null,
      has_thumbnail: false,
      tags: [],
      source: 'uploaded',
      licence: 'owned',
      licence_holder: null,
      licence_note: null,
      expires_at: null,
      phash: null,
      duplicate_of: null,
      duplicate_kind: null,
      duplicate_dismissed: false,
      created_by: null,
      updated_by: null,
      created_at: at,
      updated_at: at
    });
    await json('POST', `${base}/entities/${product}/assets`, {
      asset_id: assetId,
      role: 'gallery'
    });
    await score();
    expect(await cell('en')).toMatchObject({ score: 50 });
  });

  it('keeps words that are ignored out of the findings', async () => {
    await addSpelling();
    await put(name, 'en', 'Hylla shelf');
    await score();
    expect(await cell('en')).toMatchObject({ score: 0 });
    const word = await json<{ id: string }>('POST', `${base}/quality/ignored-words`, {
      word: 'hylla',
      locale: 'en'
    });
    expect(
      (await call('POST', `${base}/quality/ignored-words`, { word: 'Hylla', locale: 'en' })).status
    ).toBe(409);
    await score();
    expect(await cell('en')).toMatchObject({ score: 100, spelling: [] });
    await json('DELETE', `${base}/quality/ignored-words/${word.id}`);
    await score();
    expect(await cell('en')).toMatchObject({ score: 0 });
  });

  it('saves the rest and tries again when the checker is down', async () => {
    await addSpelling();
    await addCriterion({
      kind: 'text_length',
      config: { attribute_id: name, min: 1, unit: 'characters' }
    });
    await put(name, 'en', 'teh');
    down = true;
    await score();
    expect(await cell('en')).toMatchObject({
      score: 100,
      criteria: expect.arrayContaining([
        expect.objectContaining({ kind: 'spelling', status: 'unavailable' }),
        expect.objectContaining({ kind: 'text_length', status: 'evaluated' })
      ])
    });
    expect((await quality()).pending).toBe(true);
    // Not due again until the delay has passed
    down = false;
    expect(await score()).toBe(0);
    clock = new Date(Date.now() + 60 * 60_000);
    expect(await score()).toBe(1);
    expect(await cell('en')).toMatchObject({ score: 50 });
    expect((await quality()).pending).toBe(false);
  });

  it('skips a text that is too long and checks the rest', async () => {
    await addSpelling();
    await put(name, 'en', 'OVERSIZED');
    await put(body, 'en', '<p>shrit</p>');
    await put(name, 'sv-SE', 'teh');
    expect(await score()).toBe(1);
    expect(await cell('en')).toMatchObject({
      score: 0,
      criteria: [
        {
          kind: 'spelling',
          status: 'evaluated',
          fraction: 0,
          attribute_ids: [body],
          skipped: [{ attribute_id: name, reason: 'too_long' }]
        }
      ],
      spelling: [{ attribute_id: body, words: [{ word: 'shrit' }] }]
    });
    expect(await cell('sv-SE')).toMatchObject({
      criteria: [{ kind: 'spelling', status: 'evaluated', fraction: 0 }],
      spelling: [{ attribute_id: name, words: [{ word: 'teh' }] }]
    });
    // A refused text is no outage, so the entity is not tried again
    expect((await quality()).pending).toBe(false);
    clock = new Date(Date.now() + 60 * 60_000);
    expect(await score()).toBe(0);
  });

  it('scores again what changed while it was being scored', async () => {
    await addSpelling();
    await put(name, 'en', 'teh');
    during = async () => {
      during = undefined;
      await put(name, 'en', 'the');
    };
    await score();
    expect((await quality()).pending).toBe(true);
    await score();
    expect(await cell('en')).toMatchObject({ score: 100 });
  });

  it('keeps the scores of a newer evaluation that finished first', async () => {
    await addSpelling();
    await put(name, 'en', 'teh');
    during = async () => {
      during = undefined;
      await put(name, 'en', 'the');
      expect(await score()).toBe(1);
    };
    await score();
    expect(await cell('en')).toMatchObject({ score: 100 });
    expect((await quality()).pending).toBe(false);
  });

  it('keeps the scores of an evaluation that took over an expired lease', async () => {
    await addSpelling();
    await put(name, 'en', 'teh');
    during = async () => {
      during = undefined;
      // The second evaluation is told the word is right, so that its scores can be told apart
      mistakes.splice(mistakes.indexOf('teh'), 1);
      try {
        clock = new Date(Date.now() + 11 * 60_000);
        expect(await score()).toBe(1);
      } finally {
        mistakes.unshift('teh');
      }
    };
    await score();
    expect(await cell('en')).toMatchObject({ score: 100 });
    expect((await quality()).pending).toBe(false);
  });

  it('saves no scores when the last criterion is removed during an evaluation', async () => {
    const criterion = await addSpelling();
    await put(name, 'en', 'teh');
    during = async () => {
      during = undefined;
      await json('DELETE', `${base}/quality-criteria/${criterion.id}`);
    };
    await score();
    expect(await quality()).toMatchObject({ pending: false, cells: [] });
  });

  it('gives the overview and the lowest records', async () => {
    await addSpelling();
    await put(name, 'en', 'teh');
    await score();
    expect(await json('GET', `${base}/quality`)).toEqual({
      cells: [{ channel: 'web', locale: 'en', entities: 1, below: 1, score: 0 }]
    });
    expect(await json('GET', `${base}/quality/lowest?channel=web&locale=en`)).toEqual({
      items: [{ entity_id: product, entity_type_id: typeId, title: 'teh', score: 0 }]
    });
  });

  it('names a variant without a title after its parent', async () => {
    await addCriterion({ kind: 'image_count', config: { min: 1 } });
    await put(name, 'en', 'Chair');
    const child = randomUUID();
    const parent = (await db.entities.getEntity('default', product))!;
    await db.entities.createEntity({ ...parent, id: child, parent_id: product });
    await json('POST', `${base}/quality/recheck`);
    await score();
    const { items } = await json<{ items: { entity_id: string; title: string }[] }>(
      'GET',
      `${base}/quality/lowest?channel=web&locale=en`
    );
    expect(items.map(item => [item.entity_id, item.title]).toSorted()).toEqual(
      [
        [child, 'Chair'],
        [product, 'Chair']
      ].toSorted()
    );
  });

  it('removes the scores with the last criterion', async () => {
    const criterion = await addSpelling();
    await put(name, 'en', 'teh');
    await score();
    await json('DELETE', `${base}/quality-criteria/${criterion.id}`);
    expect((await quality()).cells).toEqual([]);
  });

  it('refuses criteria that refer to nothing', async () => {
    const response = await call('POST', `${base}/entity-types/${typeId}/quality-criteria`, {
      criterion: {
        kind: 'text_length',
        weight: 1,
        channel: null,
        config: { attribute_id: 'missing', min: 1, unit: 'words' }
      }
    });
    expect(response.status).toBe(400);
  });

  it('shows a reader limited to a locale only that locale, and lets them change nothing', async () => {
    await addSpelling();
    await put(name, 'en', 'teh');
    await put(name, 'sv-SE', 'teh');
    await score();
    const cookie = await reader('sv', [{ locales: ['sv-SE'] }]);
    expect((await quality(product, cookie)).cells.map(c => c.locale)).toEqual(['sv-SE']);
    const overview = await json<{ cells: { locale: string }[] }>(
      'GET',
      `${base}/quality`,
      undefined,
      cookie
    );
    expect(overview.cells.map(c => c.locale)).toEqual(['sv-SE']);
    expect(
      (await call('POST', `${base}/quality/ignored-words`, { word: 'x' }, cookie)).status
    ).toBe(403);
  });

  describe('a reader limited to catalogs and locales', () => {
    let other: string;

    beforeEach(async () => {
      for (const code of ['shop', 'outlet']) {
        await db.catalogs.createCatalog({
          workspace_id: 'default',
          code,
          label: code,
          created_at: now
        });
      }
      other = (await json<{ id: string }>('POST', `${base}/entities`, { entity_type_id: typeId }))
        .id;
      await db.catalogs.addToCatalog('default', product, 'shop', now);
      await db.catalogs.addToCatalog('default', other, 'outlet', now);
      await addSpelling();
      for (const entity of [product, other]) {
        for (const locale of ['en', 'sv-SE']) await put(name, locale, 'teh', entity);
      }
      await score();
    });

    const overview = async (cookie: string) =>
      (
        await json<{ cells: { locale: string; entities: number }[] }>(
          'GET',
          `${base}/quality`,
          undefined,
          cookie
        )
      ).cells.map(c => [c.locale, c.entities]);
    const lowest = async (locale: string, cookie: string) =>
      (
        await json<{ items: { entity_id: string }[] }>(
          'GET',
          `${base}/quality/lowest?channel=web&locale=${locale}`,
          undefined,
          cookie
        )
      ).items
        .map(item => item.entity_id)
        .toSorted();

    it('sees only the pairs of catalog and locale one of their grants covers', async () => {
      const cookie = await reader('pairs', [
        { catalogs: ['shop'], locales: ['en'] },
        { catalogs: ['outlet'], locales: ['sv-SE'] }
      ]);
      expect(await overview(cookie)).toEqual([
        ['en', 1],
        ['sv-SE', 1]
      ]);
      expect(await lowest('en', cookie)).toEqual([product]);
      expect(await lowest('sv-SE', cookie)).toEqual([other]);
      // As the records themselves show it
      expect((await quality(product, cookie)).cells.map(c => c.locale)).toEqual(['en']);
    });

    it('sees one pair with a single grant', async () => {
      const cookie = await reader('single', [{ catalogs: ['shop'], locales: ['en'] }]);
      expect(await overview(cookie)).toEqual([['en', 1]]);
      expect(await lowest('en', cookie)).toEqual([product]);
      expect(await lowest('sv-SE', cookie)).toEqual([]);
    });

    it('leaves an unrestricted reader everything', async () => {
      const cookie = await reader('all', [{}]);
      expect(await overview(cookie)).toEqual([
        ['en', 2],
        ['sv-SE', 2]
      ]);
      expect(await lowest('en', cookie)).toEqual([product, other].toSorted());
      expect(await lowest('sv-SE', cookie)).toEqual([product, other].toSorted());
    });
  });

  describe('sandboxed spell checker', () => {
    it('lists the installed checkers and refuses others', async () => {
      expect(await json('GET', `${base}/quality/settings`)).toEqual({
        spell_checker: null,
        default_spell_checker: 'none',
        options: []
      });
      const refused = await call('PUT', `${base}/quality/settings`, {
        spell_checker: 'sandbox.words'
      });
      expect(refused.status).toBe(400);
      await installChecker();
      expect(await json('GET', `${base}/quality/settings`)).toMatchObject({
        options: [{ code: 'sandbox.words', label: 'Words' }]
      });
    });

    it('scores with the chosen checker, from the offsets it reports', async () => {
      await installChecker();
      await addSpelling();
      await put(name, 'en', 'Blue shrit');
      await score();
      expect((await quality()).spell_checker).toBe('none');
      const calledBefore = calls;

      sandboxAnswer = () => ({
        status: 'checked',
        issues: [{ offset: 5, length: 5, suggestions: ['shirt'] }]
      });
      await json('PUT', `${base}/quality/settings`, { spell_checker: 'sandbox.words' });
      expect((await quality()).pending).toBe(true);
      await score();

      expect(calls).toBe(calledBefore);
      expect(sandboxRuns[0]).toMatchObject({
        entry: 'spellcheck',
        input: { text: 'Blue shrit', locale: 'en' }
      });
      expect((await quality()).spell_checker).toBe('sandbox.words');
      expect(await cell('en')).toMatchObject({
        spelling: [{ words: [{ word: 'shrit', suggestions: ['shirt'] }] }]
      });
    });

    it('tries again after a crash and after an invalid answer, and never reports no issues', async () => {
      await installChecker();
      await addSpelling();
      await put(name, 'en', 'teh');
      await json('PUT', `${base}/quality/settings`, { spell_checker: 'sandbox.words' });
      sandboxAnswer = () => {
        throw new SandboxError('crashed', 'The sandbox crashed');
      };
      await score();
      expect((await quality()).pending).toBe(true);
      expect(
        await db.quality.getSpellResult({
          workspaceId: 'default',
          checker: 'sandbox.words',
          locale: 'en',
          textHash: ''
        })
      ).toBeNull();

      sandboxAnswer = () => ({
        status: 'checked',
        issues: [{ offset: 2, length: 9, suggestions: [] }]
      });
      clock = new Date(Date.now() + 2 * 60 * 60_000);
      await score();
      expect((await quality()).pending).toBe(true);
    });

    it('is not chosen again once uninstalled', async () => {
      await installChecker();
      await json('PUT', `${base}/quality/settings`, { spell_checker: 'sandbox.words' });
      await json('PUT', `${base}/quality/settings`, { spell_checker: null });
      expect(await db.quality.getSpellChecker('default')).toBeNull();
    });
  });
});
