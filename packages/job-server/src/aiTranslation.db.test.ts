import { randomUUID } from 'node:crypto';
import { createApp } from '@hyllahq/server/app';
import { argon2PasswordHasher } from '@hyllahq/server/auth/argon2PasswordHasher';
import { createAuthProvider } from '@hyllahq/server/auth/authProviderRegistry';
import { createJwtTokenService } from '@hyllahq/server/auth/jwtTokenService';
import { loadServerConfig } from '@hyllahq/server/config';
import { createTestDatabase } from '@hyllahq/server/db/contract-tests/createTestDatabase';
import type { DatabaseAdapter } from '@hyllahq/server/db/database';
import type { ModelRequest } from '@hyllahq/server/domain/ai/aiModel';
import { createAdminUser } from '@hyllahq/server/domain/auth/createAdminUser';
import { enqueueJob } from '@hyllahq/server/domain/jobs/enqueueJob';
import {
  createTranslationPollJob,
  createTranslationSendJob,
  translationPollJob
} from '@hyllahq/server/domain/translations/translationJobs';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createJobServer } from './worker';

type Job = {
  id: string;
  status: string;
  service_label: string;
  message: string | null;
  items: Record<'total' | 'sent' | 'applied' | 'submitted' | 'failed' | 'cancelled', number>;
};

const config = loadServerConfig({ JWT_SECRET: 'x'.repeat(32), OPENAI_API_KEY: 'test-key' });
const password = 'correct horse';
const base = '/workspaces/default';
const now = new Date();

let db: DatabaseAdapter;
let app: ReturnType<typeof createApp>;
let admin: string;
let nameId: string;
let summaryId: string;
let jacket: string;
let tent: string;
let asked: ModelRequest[];
/** What the model answers, by the source text it is asked to translate. */
let answers: Record<string, string>;
/** Runs when the model is first asked, to change things while the job is at work. */
let whileAsked: (() => Promise<unknown>) | undefined;

const model = async (request: ModelRequest) => {
  asked.push(request);
  const hook = whileAsked;
  whileAsked = undefined;
  await hook?.();
  const source = JSON.parse(request.prompt.split('\nText: ')[1]!) as string;
  const value = answers[source];
  if (value === undefined) throw new Error('The model is down');
  return JSON.stringify({ value });
};

const call = (method: string, path: string, body?: unknown) =>
  app.request(`/api${path}`, {
    method,
    headers: { 'content-type': 'application/json', cookie: admin },
    body: body === undefined ? undefined : JSON.stringify(body)
  });

const json = async <T>(response: Response | Promise<Response>) => {
  const resolved = await response;
  const parsed = await resolved.json();
  if (!resolved.ok) throw new Error(`${resolved.status}: ${JSON.stringify(parsed)}`);
  return parsed as T;
};

const runJobs = async () => {
  const server = createJobServer({
    db,
    definitions: [
      createTranslationSendJob(db, { config: config.ai, model }),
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
    shutdownTimeoutMs: 1_000
  });
  await server.poll();
  await server.idle();
};

const send = (body: Record<string, unknown> = {}) =>
  call('POST', `${base}/translations/sv-SE/jobs`, { service: 'ai', ...body });

const job = (id: string) => json<Job>(call('GET', `${base}/translations/jobs/${id}`));

const translate = async () => {
  const sent = await json<Job>(send());
  await runJobs();
  return job(sent.id);
};

const put = (id: string, attribute: string, locale: string, value: unknown) =>
  json(call('PUT', `${base}/entities/${id}/values/${attribute}/${locale}/*/*`, { value }));

const shown = async (id: string, attribute: string) => {
  const response = await call('GET', `${base}/entities/${id}/values/${attribute}/sv-SE/*/*`);
  if (response.status !== 200) return null;
  const body = (await response.json()) as {
    value: unknown;
    outdated: boolean;
    fallback: unknown;
    from: { source: string };
  };
  return body.fallback === null ? body : null;
};

const requests = async () =>
  (
    await json<{ items: { id: string; entity: { id: string }; status: string }[] }>(
      call('GET', `${base}/change-requests?status=pending`)
    )
  ).items;

const summary = async () =>
  (await json<{ locale: string }[]>(call('GET', `${base}/translations`))).find(
    language => language.locale === 'sv-SE'
  )!;

beforeEach(async () => {
  asked = [];
  whileAsked = undefined;
  answers = {
    'Shell jacket': 'Skaljacka',
    'Warm and dry': 'Varm och torr',
    'Two person tent': 'Tvåmannatält'
  };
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
  admin = login.headers
    .getSetCookie()
    .map(cookie => cookie.split(';')[0])
    .join('; ');
  for (const [code, label, fallback_code] of [
    ['en', 'English', null],
    ['sv-SE', 'Svenska', 'en']
  ] as const) {
    await json(call('POST', `${base}/locales`, { code, label, fallback_code }));
  }
  const typeId = randomUUID();
  const familyId = randomUUID();
  const group = randomUUID();
  const stamps = { created_at: now, updated_at: now };
  await db.entities.createEntityType({
    id: typeId,
    workspace_id: 'default',
    code: 'product',
    label: 'Product',
    plugin: null,
    sort_order: 0,
    ...stamps
  });
  await db.entities.createFamily({
    id: familyId,
    workspace_id: 'default',
    entity_type_id: typeId,
    code: 'default',
    label: 'Default',
    is_default: true,
    sort_order: 0,
    ...stamps
  });
  await db.attributes.createGroup({
    id: group,
    workspace_id: 'default',
    code: 'all',
    label: 'All',
    scope_kind: 'global',
    scope_id: null,
    sort_order: 0,
    sources: null,
    ...stamps
  });
  await db.entities.setEntityTypeGroups('default', typeId, [group]);
  const attribute = async (code: string, label: string) =>
    (
      await json<{ id: string }>(
        call('POST', `${base}/attributes`, {
          group_ids: [group],
          code,
          label,
          type: 'text',
          config: { max_length: 20 },
          localizable: true
        })
      )
    ).id;
  nameId = await attribute('name', 'Name');
  summaryId = await attribute('summary', 'Summary');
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
      ...stamps
    });
    return id;
  };
  jacket = await entity();
  tent = await entity();
  await put(jacket, nameId, 'en', 'Shell jacket');
  await put(jacket, summaryId, 'en', 'Warm and dry');
  // Translated before the source changed, so it is outdated
  await put(tent, nameId, 'en', 'Tent');
  await put(tent, nameId, 'sv-SE', 'Tält');
  await put(tent, nameId, 'en', 'Two person tent');
});

afterEach(() => db.core.close());

describe('AI translation', () => {
  it('is offered only when there is a model', async () => {
    expect(await json(call('GET', `${base}/translations/services`))).toEqual([
      { code: 'ai', label: 'AI' }
    ]);
    await db.ai.saveConfig({
      workspace_id: 'default',
      enabled: false,
      provider: 'openai',
      api_key_enc: null,
      base_url: null,
      model: null,
      temperature: null,
      system_prompt: null,
      anomaly_check: false,
      anomaly_check_max_records: 200,
      updated_at: now
    });
    expect(await json(call('GET', `${base}/translations/services`))).toEqual([]);
    expect((await send()).status).toBe(404);
  });

  it('takes at most 500 values in a job', async () => {
    const items = Array.from({ length: 501 }, () => ({
      entity_id: randomUUID(),
      attribute_id: nameId,
      channel: '*'
    }));
    expect((await send({ items })).status).toBe(400);
  });

  it('submits missing and outdated values for approval, one request per record', async () => {
    const done = await translate();
    expect(done).toMatchObject({
      status: 'completed',
      service_label: 'AI',
      items: { total: 3, submitted: 3 }
    });
    expect((await requests()).map(request => request.entity.id).sort()).toEqual(
      [jacket, tent].sort()
    );
    // The language does not require review, yet nothing is written
    expect(await shown(jacket, nameId)).toBeNull();
    expect((await shown(tent, nameId))?.value).toBe('Tält');
    expect(await summary()).toMatchObject({ missing: 0, outdated: 0, in_review: 3 });
    expect(asked[0]!.prompt).toContain('from the locale en into the locale sv-SE');

    for (const request of await requests()) {
      await json(call('POST', `${base}/change-requests/${request.id}/approve`, {}));
    }
    expect(await shown(jacket, nameId)).toMatchObject({
      value: 'Skaljacka',
      from: { source: 'translation:ai' }
    });
    expect(await shown(tent, nameId)).toMatchObject({
      value: 'Tvåmannatält',
      outdated: false,
      from: { source: 'translation:ai' }
    });
    expect(await job(done.id)).toMatchObject({ items: { applied: 3 } });
  });

  it('tells the model the glossary terms and earlier translations', async () => {
    await json(
      call('POST', `${base}/glossary`, { locale: 'sv-SE', term: 'jacket', translation: 'jacka' })
    );
    await json(call('POST', `${base}/glossary`, { locale: '', term: 'Shell', translation: null }));
    // A translated name much like the summary still to translate
    await put(tent, summaryId, 'en', 'Warm and dry!');
    await put(tent, summaryId, 'sv-SE', 'Varmt och torrt!');
    await translate();
    const asking = (source: string) =>
      asked.find(request => request.prompt.endsWith(`Text: ${JSON.stringify(source)}`))!;
    expect(asking('Shell jacket').prompt).toContain(
      'Glossary: [{"term":"Shell","do_not_translate":true},{"term":"jacket","translation":"jacka"}]'
    );
    expect(asking('Warm and dry').prompt).toContain(
      'Earlier translations: [{"source":"Warm and dry!","target":"Varmt och torrt!","score":92}]'
    );
    expect(asking('Two person tent').prompt).not.toContain('Glossary');
  });

  it('returns rejected values to the queue', async () => {
    await translate();
    for (const request of await requests()) {
      await json(
        call('POST', `${base}/change-requests/${request.id}/reject`, { comment: 'Not good' })
      );
    }
    expect(await summary()).toMatchObject({ missing: 2, outdated: 1, in_review: 0 });
  });

  it('fails only the values the model gets wrong', async () => {
    answers['Shell jacket'] = 'A jacket name that is far too long';
    delete answers['Two person tent'];
    const done = await translate();
    expect(done).toMatchObject({ status: 'completed', items: { submitted: 1, failed: 2 } });
    expect((await requests()).map(request => request.entity.id)).toEqual([jacket]);
    expect(await summary()).toMatchObject({ missing: 1, outdated: 1, in_review: 1 });
  });

  it('fails the job when nothing could be translated', async () => {
    answers = {};
    const done = await translate();
    expect(done).toMatchObject({ status: 'failed', items: { failed: 3 } });
    expect(await summary()).toMatchObject({ missing: 2, outdated: 1, at_service: 0 });
  });

  it('writes nothing for a job cancelled while the model works', async () => {
    const sent = await json<Job>(send());
    whileAsked = () => json(call('POST', `${base}/translations/jobs/${sent.id}/cancel`));
    await runJobs();
    expect(await job(sent.id)).toMatchObject({ status: 'cancelled', items: { cancelled: 3 } });
    expect(await requests()).toEqual([]);
  });

  it('is not asked about by the check of jobs in progress', async () => {
    const sent = await json<Job>(send());
    let during: Job | undefined;
    let checked = 0;
    whileAsked = async () => {
      checked = (await call('POST', `${base}/translations/jobs/${sent.id}/check`)).status;
      during = await job(sent.id);
    };
    await runJobs();
    expect(checked).toBe(409);
    expect(during?.status).toBe('in_progress');
    await enqueueJob(db, translationPollJob, {});
    await runJobs();
    expect((await job(sent.id)).status).toBe('completed');
  });
});
