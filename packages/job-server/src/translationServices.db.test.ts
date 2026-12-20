import { randomUUID } from 'node:crypto';
import { createApp } from '@hyllahq/server/app';
import { argon2PasswordHasher } from '@hyllahq/server/auth/argon2PasswordHasher';
import { createAuthProvider } from '@hyllahq/server/auth/authProviderRegistry';
import { createJwtTokenService } from '@hyllahq/server/auth/jwtTokenService';
import { loadServerConfig } from '@hyllahq/server/config';
import { createTestDatabase } from '@hyllahq/server/db/contract-tests/createTestDatabase';
import type { DatabaseAdapter } from '@hyllahq/server/db/database';
import { createAdminUser } from '@hyllahq/server/domain/auth/createAdminUser';
import { askModel } from '@hyllahq/server/domain/ai/aiModel';
import { enqueueJob } from '@hyllahq/server/domain/jobs/enqueueJob';
import {
  createTranslationPollJob,
  createTranslationSendJob,
  translationPollJob
} from '@hyllahq/server/domain/translations/translationJobs';
import {
  fixtureCalls,
  fixtureExtensionsPlugin
} from '@hyllahq/server/plugins/fixtureExtensionsPlugin';
import { installPlugins } from '@hyllahq/server/plugins/serverPlugin';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createJobServer } from './worker';

type TranslationJob = {
  id: string;
  name: string;
  status: string;
  items: Record<'total' | 'sent' | 'applied' | 'submitted' | 'failed' | 'cancelled', number>;
};
type TranslationJobDetail = TranslationJob & { failed_items: unknown[] };
type TranslationLanguage = { locale: string };
type TranslationProvenance = { status: string; change_request_id: string | null };

const config = loadServerConfig({ JWT_SECRET: 'x'.repeat(32) });
const password = 'correct horse';
const base = '/workspaces/default';
const now = new Date();

installPlugins([fixtureExtensionsPlugin]);

let db: DatabaseAdapter;
let app: ReturnType<typeof createApp>;
let admin: string;
let typeId: string;
let familyId: string;
let nameId: string;
let jacket: string;
let tent: string;
/** Moves the clock of the job server past the wait before a retry. */
let elapsed = 0;

const call = (method: string, path: string, body?: unknown, cookie = admin) =>
  app.request(`/api${path}`, {
    method,
    headers: { 'content-type': 'application/json', cookie },
    body: body === undefined ? undefined : JSON.stringify(body)
  });

const json = async <T>(response: Response | Promise<Response>) => {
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
    .map(cookie => cookie.split(';')[0])
    .join('; ');
};

const runJobs = async () => {
  const server = createJobServer({
    db,
    definitions: [
      createTranslationSendJob(db, { config: config.ai, model: askModel }),
      createTranslationPollJob(db)
    ],
    id: 'worker',
    name: 'Worker',
    maxConcurrency: 1,
    pollIntervalMs: 5,
    leaseDurationMs: 60_000,
    heartbeatIntervalMs: 1_000,
    pingIntervalMs: 60_000,
    jobTimeoutMs: 60_000,
    shutdownTimeoutMs: 1_000,
    now: () => new Date(Date.now() + elapsed)
  });
  await server.poll();
  await server.idle();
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

const put = (id: string, locale: string, value: unknown) =>
  json(call('PUT', `${base}/entities/${id}/values/${nameId}/${locale}/*/*`, { value }));

type Shown = {
  value: unknown;
  outdated: boolean;
  fallback: unknown;
  from: { source: string };
  provenance: { source: string; raw_ref: string | null; job: string | null; actor: unknown };
};

const shown = async (id: string, locale = 'sv-SE') => {
  const response = await call('GET', `${base}/entities/${id}/values/${nameId}/${locale}/*/*`);
  if (response.status !== 200) return null;
  const body = (await response.json()) as Shown;
  return body.fallback === null ? body : null;
};

const key = (id: string) => `${id}/${nameId}/*/*`;

const send = (body: Record<string, unknown> = {}, cookie = admin) =>
  call('POST', `${base}/translations/sv-SE/jobs`, { service: 'ext.memory', ...body }, cookie);

const job = (id: string) =>
  json<TranslationJobDetail>(call('GET', `${base}/translations/jobs/${id}`));

const check = (id: string) =>
  json<TranslationJob>(call('POST', `${base}/translations/jobs/${id}/check`));

const svSummary = async () =>
  (await json<TranslationLanguage[]>(call('GET', `${base}/translations`))).find(
    language => language.locale === 'sv-SE'
  )!;

/** Sends every value still to translate into Swedish, and lets the job server send the job. */
const sendAll = async () => {
  const sent = await json<TranslationJob>(send());
  await runJobs();
  return sent;
};

beforeEach(async () => {
  fixtureCalls.reset();
  elapsed = 0;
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
    await json(call('POST', `${base}/locales`, { code, label, fallback_code }));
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
  nameId = (
    await json<{ id: string }>(
      call('POST', `${base}/attributes`, {
        group_ids: [group],
        code: 'name',
        label: 'Name',
        type: 'text',
        config: { max_length: 20 },
        localizable: true
      })
    )
  ).id;

  jacket = await entity();
  tent = await entity();
  await put(jacket, 'en', 'Shell jacket');
  await put(tent, 'en', 'Tent');
  await put(tent, 'sv-SE', 'Tält');
  await put(tent, 'en', 'Two person tent');
});

afterEach(() => db.core.close());

describe('sending a job', () => {
  it('lists the installed services', async () => {
    expect(await json(call('GET', `${base}/translations/services`))).toEqual([
      { code: 'ext.memory', label: 'Memory translations' }
    ]);
  });

  it('sends the values still to translate, and takes them out of the queue', async () => {
    const sent = await json<TranslationJob>(send({ name: 'Spring range' }));
    expect(sent).toMatchObject({
      service: 'ext.memory',
      service_label: 'Memory translations',
      name: 'Spring range',
      locale: 'sv-SE',
      source_locale: 'en',
      status: 'sending',
      created_by: { name: expect.any(String) },
      items: { total: 2, sent: 2 }
    });
    expect(await svSummary()).toMatchObject({ missing: 0, outdated: 0, at_service: 2 });
    const queue = await json<{ items: { entity: { id: string } }[] }>(
      call('GET', `${base}/translations/sv-SE/queue?status=at_service`)
    );
    expect(queue.items.map(item => item.entity.id).sort()).toEqual([jacket, tent].sort());

    await runJobs();

    expect(fixtureCalls.submitted).toHaveLength(1);
    const submitted = fixtureCalls.submitted[0]!;
    expect(submitted).toMatchObject({
      id: sent.id,
      name: 'Spring range',
      source_locale: 'en',
      target_locale: 'sv-SE'
    });
    expect(submitted.segments.find(segment => segment.key === key(tent))).toEqual({
      key: key(tent),
      entity_id: tent,
      attribute: 'name',
      catalog: '*',
      channel: '*',
      type: 'text',
      max_length: 20,
      source: 'Two person tent',
      context: { title: expect.any(String), attribute_label: 'Name' }
    });
    expect(await job(sent.id)).toMatchObject({
      status: 'in_progress',
      external_id: `ext-${sent.id}`
    });
  });

  it('sends the glossary terms and earlier translations with the values', async () => {
    await json(
      call('POST', `${base}/glossary`, { locale: 'sv-SE', term: 'jacket', translation: 'jacka' })
    );
    await put(tent, 'en', 'Shell jackets');
    await put(tent, 'sv-SE', 'Skaljackor');
    await put(tent, 'en', 'Two person tent');

    await json(send({ items: [{ entity_id: jacket, attribute_id: nameId, channel: '*' }] }));
    await runJobs();

    // The memory holds the latest translation of the value, with the source it was made from
    expect(fixtureCalls.submitted[0]!.segments[0]).toMatchObject({
      glossary: [{ term: 'jacket', translation: 'jacka' }],
      memory: [{ source: 'Shell jackets', target: 'Skaljackor', score: 92 }]
    });
  });

  it('sends only the values asked for', async () => {
    const sent = await json<TranslationJob>(
      send({ items: [{ entity_id: jacket, attribute_id: nameId, channel: '*' }] })
    );
    expect(sent.items.total).toBe(1);
    // Already at the service
    expect(
      (await send({ items: [{ entity_id: jacket, attribute_id: nameId, channel: '*' }] })).status
    ).toBe(400);
    // Nothing left to send
    await json(send());
    expect((await send()).status).toBe(400);
  });

  it('is sent again when the service cannot be reached', async () => {
    fixtureCalls.failNext = true;
    const sent = await json<TranslationJob>(send());
    await runJobs();
    expect((await job(sent.id)).status).toBe('sending');
    elapsed = 3_600_000;
    await runJobs();
    expect((await job(sent.id)).status).toBe('in_progress');
    expect(fixtureCalls.submitted).toHaveLength(1);
  });

  it('is refused for a service that is not installed or a locale out of reach', async () => {
    expect((await send({ service: 'ext.none' })).status).toBe(404);
    const user = await db.auth.createUser({
      id: randomUUID(),
      username: 'german',
      email: null,
      display_name: 'German',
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
      [{ role_id: 'editor', catalogs: [], locales: ['de'], attribute_groups: [] }],
      now
    );
    const german = await login('german');
    expect((await send({}, german)).status).toBe(403);
    const sent = await json<TranslationJob>(send());
    // Jobs of locales out of reach are not shown
    expect(
      (await call('GET', `${base}/translations/jobs/${sent.id}`, undefined, german)).status
    ).toBe(404);
    expect(
      await json<{ items: unknown[] }>(call('GET', `${base}/translations/jobs`, undefined, german))
    ).toEqual({ items: [], next_cursor: null });
  });
});

describe('returned translations', () => {
  it('are written as the source of the service, with where they came from', async () => {
    const sent = await sendAll();
    fixtureCalls.polls = [
      {
        status: 'in_progress',
        translations: [{ key: key(jacket), value: 'Skaljacka', details: { translator: 'Anna' } }]
      },
      {
        status: 'completed',
        message: 'Done',
        translations: [
          { key: key(jacket), value: 'Something else' },
          { key: key(tent), value: 'Tvåmannatält' }
        ]
      }
    ];
    await check(sent.id);
    await runJobs();

    expect(await shown(jacket)).toMatchObject({
      value: 'Skaljacka',
      outdated: false,
      from: { source: 'translation:ext.memory' },
      provenance: {
        source: 'translation:ext.memory',
        raw_ref: sent.id,
        actor: { name: expect.any(String) }
      }
    });
    expect(
      await json<TranslationProvenance>(
        call(
          'GET',
          `${base}/translations/provenance?entity_id=${jacket}&attribute_id=${nameId}&locale=sv-SE&channel=*`
        )
      )
    ).toMatchObject({
      job_id: sent.id,
      job_name: sent.name,
      service: 'ext.memory',
      service_label: 'Memory translations',
      external_id: `ext-${sent.id}`,
      status: 'applied',
      source_locale: 'en',
      source_value: 'Shell jacket',
      details: { translator: 'Anna' }
    });
    expect(await job(sent.id)).toMatchObject({
      status: 'in_progress',
      items: { applied: 1, sent: 1 }
    });

    await check(sent.id);
    await runJobs();

    // A translation returned again is not written again
    expect((await shown(jacket))?.value).toBe('Skaljacka');
    // The outdated translation by hand gives way to the one returned
    expect(await shown(tent)).toMatchObject({
      value: 'Tvåmannatält',
      outdated: false,
      from: { source: 'translation:ext.memory' }
    });
    expect(await job(sent.id)).toMatchObject({
      status: 'completed',
      message: 'Done',
      completed_at: expect.any(String),
      items: { total: 2, applied: 2 }
    });
    expect(await svSummary()).toMatchObject({ missing: 0, outdated: 0, at_service: 0 });
    expect(
      (
        await call(
          'GET',
          `${base}/translations/provenance?entity_id=${tent}&attribute_id=${nameId}&locale=de&channel=*`
        )
      ).status
    ).toBe(404);
  });

  it('show as outdated when the source changed while at the service', async () => {
    const sent = await sendAll();
    await put(jacket, 'en', 'Hard shell jacket');
    fixtureCalls.polls = [
      { status: 'completed', translations: [{ key: key(jacket), value: 'Skaljacka' }] }
    ];
    // The regular check, of every job in progress
    await enqueueJob(db, translationPollJob, {});
    await runJobs();

    expect(await shown(jacket)).toMatchObject({ value: 'Skaljacka', outdated: true });
    // The jacket, and the tent the service did not return, which is back in the queue
    expect(await svSummary()).toMatchObject({ outdated: 2, at_service: 0 });
    expect(await job(sent.id)).toMatchObject({
      status: 'completed',
      items: { applied: 1, failed: 1 }
    });
  });

  it('that are refused are reported with the job', async () => {
    const sent = await sendAll();
    fixtureCalls.polls = [
      {
        status: 'in_progress',
        translations: [{ key: key(jacket), value: 'A jacket name that is far too long' }]
      }
    ];
    await check(sent.id);
    await runJobs();

    expect(await shown(jacket)).toBeNull();
    expect(await job(sent.id)).toMatchObject({
      items: { failed: 1, sent: 1 },
      failed_items: [
        { entity_id: jacket, attribute_id: nameId, channel: '*', error: expect.any(String) }
      ]
    });
  });

  it('are submitted for review when the locale requires it', async () => {
    await json(call('PATCH', `${base}/locales/sv-SE`, { review_translations: true }));
    const sent = await sendAll();
    fixtureCalls.polls = [
      {
        status: 'in_progress',
        translations: [{ key: key(jacket), value: 'Skaljacka', details: { engine: 'mt-1' } }]
      }
    ];
    await check(sent.id);
    await runJobs();

    expect(await shown(jacket)).toBeNull();
    expect(await svSummary()).toMatchObject({ in_review: 1, at_service: 1 });
    const provenance = await json<TranslationProvenance>(
      call(
        'GET',
        `${base}/translations/provenance?entity_id=${jacket}&attribute_id=${nameId}&locale=sv-SE&channel=*`
      )
    );
    expect(provenance).toMatchObject({
      status: 'submitted',
      change_request_id: expect.any(String)
    });

    await json(call('POST', `${base}/change-requests/${provenance.change_request_id}/approve`, {}));

    expect(await shown(jacket)).toMatchObject({
      value: 'Skaljacka',
      from: { source: 'translation:ext.memory' },
      provenance: { raw_ref: sent.id }
    });
    expect(await job(sent.id)).toMatchObject({ items: { applied: 1, sent: 1 } });
  });

  it('are not asked for once a job is cancelled', async () => {
    const sent = await sendAll();
    const cancelled = await json<TranslationJob>(
      call('POST', `${base}/translations/jobs/${sent.id}/cancel`)
    );
    expect(cancelled).toMatchObject({ status: 'cancelled', items: { cancelled: 2 } });
    expect(fixtureCalls.cancelled).toEqual([`ext-${sent.id}`]);
    expect(await svSummary()).toMatchObject({ missing: 1, outdated: 1, at_service: 0 });
    expect((await call('POST', `${base}/translations/jobs/${sent.id}/check`)).status).toBe(409);
    expect((await call('POST', `${base}/translations/jobs/${sent.id}/cancel`)).status).toBe(409);

    await enqueueJob(db, translationPollJob, {});
    await runJobs();
    expect(fixtureCalls.polled).toEqual([]);
  });

  it('are asked for again when the service cannot be reached', async () => {
    const sent = await sendAll();
    fixtureCalls.failNext = true;
    await check(sent.id);
    await runJobs();
    expect(await job(sent.id)).toMatchObject({
      status: 'in_progress',
      message: 'The other system is down'
    });
  });
});

describe('the list of jobs', () => {
  it('is newest first, by locale and in pages', async () => {
    const first = await json<TranslationJob>(
      send({ items: [{ entity_id: jacket, attribute_id: nameId, channel: '*' }] })
    );
    const second = await json<TranslationJob>(send());
    const page = await json<{ items: TranslationJob[]; next_cursor: string | null }>(
      call('GET', `${base}/translations/jobs?limit=1`)
    );
    expect(page.items.map(item => item.id)).toEqual([second.id]);
    const next = await json<{ items: TranslationJob[]; next_cursor: string | null }>(
      call('GET', `${base}/translations/jobs?limit=1&cursor=${page.next_cursor}`)
    );
    expect(next).toMatchObject({ items: [{ id: first.id }], next_cursor: null });
    expect(
      await json<{ items: unknown[] }>(call('GET', `${base}/translations/jobs?locale=de`))
    ).toEqual({ items: [], next_cursor: null });
  });
});
