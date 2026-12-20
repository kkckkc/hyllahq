import { randomUUID } from 'node:crypto';
import type { GlossaryTerm } from '@hyllahq/api-types/glossaryContract';
import type {
  TranslationAssistance,
  TranslationItem,
  TranslationLanguage
} from '@hyllahq/api-types/translationsContract';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../app';
import { argon2PasswordHasher } from '../../auth/argon2PasswordHasher';
import { createAuthProvider } from '../../auth/authProviderRegistry';
import { createJwtTokenService } from '../../auth/jwtTokenService';
import { loadServerConfig } from '../../config';
import type { DatabaseAdapter } from '../../db/database';
import { createTestDatabase } from '../../db/contract-tests/createTestDatabase';
import { createAdminUser } from '../auth/createAdminUser';
import { createMemoryBackfillJob } from '../translationMemory/backfillJob';

const config = loadServerConfig({ JWT_SECRET: 'x'.repeat(32) });
const password = 'correct horse';
const base = '/workspaces/default';
const now = new Date();

let db: DatabaseAdapter;
let app: ReturnType<typeof createApp>;
let admin: string;
let typeId: string;
let familyId: string;
let nameId: string;
let jacket: string;
let tent: string;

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
  return response.headers
    .getSetCookie()
    .map(cookie => cookie.split(';')[0])
    .join('; ');
};

/** A member with the role, limited to the locales when there are any. */
const member = async (username: string, role: string, locales: string[] = []) => {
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
    [{ role_id: role, catalogs: [], locales, attribute_groups: [] }],
    now
  );
  return login(username);
};

const entity = async () => {
  const id = randomUUID();
  await db.entities.createEntity({
    id,
    workspace_id: 'default',
    entity_type_id: typeId,
    family_id: familyId,
    parent_id: null,
    variant_definition_id: null,
    axis_key: null,
    status: 'active',
    created_at: now,
    updated_at: now
  });
  return id;
};

const put = async (id: string, locale: string, value: unknown) => {
  const response = await call('PUT', `${base}/entities/${id}/values/${nameId}/${locale}/*/*`, {
    value
  });
  expect(response.status).toBe(200);
};

const queue = async (locale: string, query = '', cookie = admin) => {
  const response = await call(
    'GET',
    `${base}/translations/${locale}/queue${query}`,
    undefined,
    cookie
  );
  expect(response.status).toBe(200);
  return (await response.json()) as { items: TranslationItem[]; next_cursor: string | null };
};

const summary = async (cookie = admin) => {
  const response = await call('GET', `${base}/translations`, undefined, cookie);
  expect(response.status).toBe(200);
  return (await response.json()) as TranslationLanguage[];
};

const save = (locale: string, entityId: string, value: unknown, cookie = admin) =>
  call(
    'POST',
    `${base}/translations/${locale}/save`,
    { entity_id: entityId, attribute_id: nameId, channel: '*', value },
    cookie
  );

const live = async (id: string, locale: string) => {
  const response = await call('GET', `${base}/entities/${id}/values/${nameId}/${locale}/*/*`);
  if (response.status !== 200) return null;
  const body = (await response.json()) as { value: unknown; fallback: unknown };
  return body.fallback === null ? body.value : null;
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
  admin = await login('admin');
  for (const [code, label, fallback_code] of [
    ['en', 'English', null],
    ['sv-SE', 'Svenska', 'en'],
    ['de', 'Deutsch', 'en']
  ] as const) {
    expect((await call('POST', `${base}/locales`, { code, label, fallback_code })).status).toBe(
      201
    );
  }

  typeId = randomUUID();
  familyId = randomUUID();
  await db.entities.createEntityType({
    id: typeId,
    workspace_id: 'default',
    code: 'product',
    label: 'Product',
    plugin: null,
    sort_order: 0,
    created_at: now,
    updated_at: now
  });
  await db.entities.createFamily({
    id: familyId,
    workspace_id: 'default',
    entity_type_id: typeId,
    code: 'default',
    label: 'Default',
    is_default: true,
    sort_order: 0,
    created_at: now,
    updated_at: now
  });
  const group = randomUUID();
  await db.attributes.createGroup({
    id: group,
    workspace_id: 'default',
    code: 'all',
    label: 'All',
    scope_kind: 'global',
    scope_id: null,
    sort_order: 0,
    sources: null,
    created_at: now,
    updated_at: now
  });
  await db.entities.setEntityTypeGroups('default', typeId, [group]);
  const created = await call('POST', `${base}/attributes`, {
    group_ids: [group],
    code: 'name',
    label: 'Name',
    type: 'text',
    config: { max_length: 20 },
    localizable: true,
    scopable: true
  });
  expect(created.status).toBe(201);
  nameId = ((await created.json()) as { id: string }).id;

  jacket = await entity();
  tent = await entity();
  await put(jacket, 'en', 'Shell jacket');
  await put(tent, 'en', 'Tent');
  await put(tent, 'sv-SE', 'Tält');
  await put(tent, 'en', 'Two person tent');
});

afterEach(() => db.core.close());

describe('translation queue', () => {
  it('lists missing and outdated translations with their source and progress', async () => {
    const languages = await summary();
    expect(languages.map(language => language.locale)).toEqual(['de', 'sv-SE']);
    expect(languages.find(language => language.locale === 'sv-SE')).toEqual({
      locale: 'sv-SE',
      label: 'Svenska',
      source_locale: 'en',
      review_translations: false,
      total: 2,
      missing: 1,
      outdated: 1,
      in_review: 0,
      at_service: 0
    });

    const { items, next_cursor } = await queue('sv-SE');
    expect(next_cursor).toBeNull();
    const byEntity = new Map(items.map(item => [item.entity.id, item]));
    expect(byEntity.get(jacket)).toMatchObject({
      attribute: { id: nameId, code: 'name', type: 'text', max_length: 20 },
      channel: '*',
      status: 'missing',
      source: { locale: 'en', value: 'Shell jacket' },
      previous_source: null,
      translation: null,
      change_request_id: null
    });
    expect(byEntity.get(tent)).toMatchObject({
      status: 'outdated',
      source: { locale: 'en', value: 'Two person tent' },
      previous_source: { value: 'Tent' },
      translation: 'Tält'
    });

    expect((await queue('sv-SE', '?status=outdated')).items.map(item => item.entity.id)).toEqual([
      tent
    ]);
    const first = await queue('sv-SE', '?limit=1');
    expect(first.items).toHaveLength(1);
    const second = await queue('sv-SE', `?limit=1&cursor=${first.next_cursor}`);
    expect(second.next_cursor).toBeNull();
    expect([...first.items, ...second.items].map(item => item.entity.id).toSorted()).toEqual(
      [jacket, tent].toSorted()
    );
    expect((await call('GET', `${base}/translations/sv-SE/queue?cursor=nonsense`)).status).toBe(
      400
    );
  });

  it('saves a translation from the source locale, so it leaves the queue', async () => {
    const saved = await save('sv-SE', jacket, 'Skaljacka');
    expect(saved.status).toBe(200);
    expect(await saved.json()).toEqual({ result: 'applied', change_request_id: null });
    expect(await live(jacket, 'sv-SE')).toBe('Skaljacka');
    const candidates = (await (
      await call('GET', `${base}/entities/${jacket}/value-candidates`)
    ).json()) as { locale: string; source_locale: string | null; outdated: boolean }[];
    expect(candidates.find(candidate => candidate.locale === 'sv-SE')).toMatchObject({
      source_locale: 'en',
      outdated: false
    });

    expect((await save('sv-SE', tent, 'Tält för två')).status).toBe(200);
    expect((await queue('sv-SE')).items).toEqual([]);
    expect((await summary()).find(language => language.locale === 'sv-SE')).toMatchObject({
      total: 2,
      missing: 0,
      outdated: 0
    });
  });

  it('refuses a translation over the length limit', async () => {
    const response = await save('sv-SE', jacket, 'En alldeles för lång översättning');
    expect(response.status).toBe(400);
    expect(await live(jacket, 'sv-SE')).toBeNull();
  });

  it('submits translations for review when the language requires it', async () => {
    expect(
      (await call('PATCH', `${base}/locales/sv-SE`, { review_translations: true })).status
    ).toBe(200);
    const saved = await save('sv-SE', jacket, 'Skaljacka');
    expect(saved.status).toBe(200);
    const body = (await saved.json()) as { result: string; change_request_id: string };
    expect(body.result).toBe('submitted');
    expect(await live(jacket, 'sv-SE')).toBeNull();

    const request = (await (
      await call('GET', `${base}/change-requests/${body.change_request_id}`)
    ).json()) as { status: string; items: { locale: string; value: unknown }[] };
    expect(request).toMatchObject({
      status: 'pending',
      items: [{ locale: 'sv-SE', value: 'Skaljacka' }]
    });

    expect((await queue('sv-SE')).items.map(item => item.entity.id)).toEqual([tent]);
    expect((await queue('sv-SE', '?status=in_review')).items).toMatchObject([
      { entity: { id: jacket }, change_request_id: body.change_request_id }
    ]);
    expect((await summary()).find(language => language.locale === 'sv-SE')).toMatchObject({
      review_translations: true,
      missing: 0,
      in_review: 1
    });

    // Once approved, the translation is applied and done
    expect(
      (await call('POST', `${base}/change-requests/${body.change_request_id}/approve`, {})).status
    ).toBe(200);
    expect(await live(jacket, 'sv-SE')).toBe('Skaljacka');
    expect((await queue('sv-SE', '?status=in_review')).items).toEqual([]);
  });

  it('holds a translator to their locales', async () => {
    const translator = await member('translator', 'editor', ['sv-SE']);
    expect((await summary(translator)).map(language => language.locale)).toEqual(['sv-SE']);
    expect((await queue('sv-SE', '', translator)).items).toHaveLength(2);
    expect((await call('GET', `${base}/translations/de/queue`, undefined, translator)).status).toBe(
      403
    );
    expect((await save('de', jacket, 'Jacke', translator)).status).toBe(403);
    expect((await save('sv-SE', jacket, 'Skaljacka', translator)).status).toBe(200);

    const viewer = await member('viewer', 'viewer');
    expect((await call('GET', `${base}/translations`, undefined, viewer)).status).toBe(403);
  });

  it('only translates into a language with a source', async () => {
    expect((await call('GET', `${base}/translations/en/queue`)).status).toBe(400);
    expect((await save('en', jacket, 'Jacket')).status).toBe(400);
    expect((await call('GET', `${base}/translations/fr/queue`)).status).toBe(404);
  });
});

const assistance = async (locale: string, entityId: string, cookie = admin, catalog = '*') => {
  const response = await call(
    'GET',
    `${base}/translations/${locale}/assistance?entity_id=${entityId}&attribute_id=${nameId}&catalog=${catalog}&channel=*`,
    undefined,
    cookie
  );
  expect(response.status).toBe(200);
  return (await response.json()) as TranslationAssistance;
};

/** A record with the English name, and the Swedish one when it is given. */
const named = async (en: string, sv?: string) => {
  const id = await entity();
  await put(id, 'en', en);
  if (sv !== undefined) await put(id, 'sv-SE', sv);
  return id;
};

const matchesOf = async (id: string, cookie = admin, catalog = '*') =>
  (await assistance('sv-SE', id, cookie, catalog)).matches.map(({ score, source, target }) => ({
    score,
    source,
    target
  }));

describe('translation memory', () => {
  it('suggests translations written in the record editor, with a match score', async () => {
    await named('Shell jackets', 'Skaljackor');
    const exact = await named('Shell jacket', 'Skaljacka');
    const { matches } = await assistance('sv-SE', jacket);
    expect(matches).toEqual([
      {
        score: 100,
        source: 'Shell jacket',
        target: 'Skaljacka',
        origin: 'ui',
        entity: { id: exact, entity_type_id: typeId, title: 'Shell jacket' },
        attribute_label: 'Name'
      },
      expect.objectContaining({ score: 92, target: 'Skaljackor' })
    ]);
    expect((await assistance('de', jacket)).matches).toEqual([]);
  });

  it('keeps the latest translation of a value, and not the value being translated', async () => {
    const other = await named('Shell jacket', 'Skaljaka');
    await put(other, 'sv-SE', 'Skaljacka');
    expect(await matchesOf(jacket)).toEqual([
      { score: 100, source: 'Shell jacket', target: 'Skaljacka' }
    ]);
    expect(await matchesOf(other)).toEqual([]);
    // What is translated stays in the memory when the record is gone
    await db.entities.deleteEntity('default', other);
    expect((await assistance('sv-SE', jacket)).matches).toMatchObject([
      { target: 'Skaljacka', entity: null }
    ]);
  });

  it('learns from the queue, approvals and translations kept as they are', async () => {
    const similar = await named('Two person tents');
    // Translated when the source was 'Tent'
    expect(await matchesOf(similar)).toEqual([]);
    const current = await call(
      'POST',
      `${base}/entities/${tent}/values/${nameId}/sv-SE/*/*/mark-current`,
      {}
    );
    expect(current.status).toBe(200);
    expect(await matchesOf(similar)).toEqual([
      { score: 93, source: 'Two person tent', target: 'Tält' }
    ]);

    expect((await save('sv-SE', jacket, 'Skaljacka')).status).toBe(200);
    expect(await matchesOf(await named('Shell jacket'))).toMatchObject([{ target: 'Skaljacka' }]);

    await call('PATCH', `${base}/locales/sv-SE`, { review_translations: true });
    const reviewed = await named('Rain trousers');
    const submitted = (await (await save('sv-SE', reviewed, 'Regnbyxor')).json()) as {
      change_request_id: string;
    };
    const wanted = await named('Rain trousers');
    expect(await matchesOf(wanted)).toEqual([]);
    const approved = await call(
      'POST',
      `${base}/change-requests/${submitted.change_request_id}/approve`,
      {}
    );
    expect(approved.status).toBe(200);
    expect(await matchesOf(wanted)).toMatchObject([{ score: 100, target: 'Regnbyxor' }]);
  });

  it('only suggests what the translator can read', async () => {
    await named('Shell jacket', 'Skaljacka');
    expect(
      (await call('POST', `${base}/catalogs`, { code: 'retail', label: 'Retail' })).status
    ).toBe(201);
    const added = await call('POST', `${base}/entities/${jacket}/catalogs`, {
      catalog_code: 'retail'
    });
    expect(added.status).toBeLessThan(300);
    const translator = await member('retail', 'editor');
    const user = (await db.auth.getUserByUsername('retail'))!;
    await db.workspaces.setMemberGrants(
      'default',
      user.id,
      [{ role_id: 'editor', catalogs: ['retail'], locales: [], attribute_groups: [] }],
      now
    );
    expect(await matchesOf(jacket)).toHaveLength(1);
    expect(await matchesOf(jacket, translator, 'retail')).toEqual([]);
  });

  it('adds the translations from before it once', async () => {
    const other = await named('Shell jacket', 'Skaljacka');
    await db.translationMemory.deleteLocale('default', 'sv-SE');
    expect(await matchesOf(jacket)).toEqual([]);
    const job = createMemoryBackfillJob(db);
    const run = () =>
      job.handler({ signal: new AbortController().signal } as Parameters<typeof job.handler>[0]);
    expect(await db.translationMemory.pendingBackfills()).toEqual(['default']);
    await run();
    expect(await db.translationMemory.pendingBackfills()).toEqual([]);
    expect(await matchesOf(jacket)).toEqual([
      { score: 100, source: 'Shell jacket', target: 'Skaljacka' }
    ]);
    await put(other, 'sv-SE', 'Jacka');
    await run();
    expect(await matchesOf(jacket)).toMatchObject([{ target: 'Jacka' }]);
  });
});

describe('translation glossary', () => {
  const add = (locale: string, term: string, translation: string | null, cookie = admin) =>
    call('POST', `${base}/glossary`, { locale, term, translation }, cookie);
  const terms = async () =>
    (await (await call('GET', `${base}/glossary`)).json()) as GlossaryTerm[];

  it('shows the terms in the source, a language overriding every language', async () => {
    expect((await add('', 'Shell', null)).status).toBe(201);
    expect((await add('sv-SE', 'jacket', 'jacka')).status).toBe(201);
    expect((await add('de', 'jacket', 'Jacke')).status).toBe(201);
    expect((await add('sv-SE', 'shell', 'skal')).status).toBe(201);
    expect((await assistance('sv-SE', jacket)).glossary).toEqual([
      { term: 'shell', translation: 'skal' },
      { term: 'jacket', translation: 'jacka' }
    ]);
  });

  it('is changed by administrators only, one entry per term and language', async () => {
    const translator = await member('translator', 'editor');
    expect((await add('sv-SE', 'Jacket', 'Jacka', translator)).status).toBe(403);
    expect((await add('sv-SE', 'Jacket', 'Jacka')).status).toBe(201);
    expect((await add('sv-SE', 'JACKET', 'Rock')).status).toBe(409);
    expect((await add('', 'Acme', 'Akme')).status).toBe(400);
    expect((await add('fr', 'Jacket', 'Veste')).status).toBe(400);
    const [term] = await terms();
    const changed = await call('PATCH', `${base}/glossary/${term!.id}`, {
      locale: 'sv-SE',
      term: 'jacket',
      translation: null
    });
    expect(changed.status).toBe(200);
    expect(await terms()).toMatchObject([{ term: 'jacket', translation: null }]);
    expect((await call('GET', `${base}/glossary`, undefined, translator)).status).toBe(200);
    expect((await call('DELETE', `${base}/glossary/${term!.id}`)).status).toBe(200);
    expect(await terms()).toEqual([]);
  });

  it('imports and exports CSV, writing nothing when a row is wrong', async () => {
    const send = async (csv: string) =>
      (await (await call('POST', `${base}/glossary/import`, { csv })).json()) as {
        created: number;
        updated: number;
        errors: { row: number }[];
      };
    const bad = await send('locale,term,translation\nsv-SE,jacket,jacka\nfr,tent,tente\n,,x\n');
    expect(bad.errors.map(error => error.row)).toEqual([3, 4]);
    expect(await terms()).toEqual([]);

    expect(await send('Locale;Term;Translation\nsv-SE;jacket;jacka\n;Acme;\n')).toEqual({
      created: 2,
      updated: 0,
      errors: []
    });
    expect(await send('locale,term,translation\nsv-SE,Jacket,rock\n,Acme,\n')).toEqual({
      created: 0,
      updated: 1,
      errors: []
    });
    const exported = (await (await call('GET', `${base}/glossary/export`)).json()) as {
      csv: string;
    };
    expect(exported.csv).toBe('\uFEFFlocale,term,translation\r\n,Acme,\r\nsv-SE,Jacket,rock\r\n');
    expect(await send(exported.csv)).toEqual({ created: 0, updated: 0, errors: [] });
  });

  it('goes with the language it is for', async () => {
    await call('POST', `${base}/locales`, { code: 'fr', label: 'Français', fallback_code: 'en' });
    await add('fr', 'tent', 'tente');
    expect((await call('DELETE', `${base}/locales/fr`)).status).toBe(200);
    expect(await terms()).toEqual([]);
  });
});
