import { randomUUID } from 'node:crypto';
import type {
  AiClassification,
  AiProposal,
  ContentCount,
  ContentSample
} from '../../api-types/src/aiContract';
import { createApp } from '@hyllahq/server/app';
import { argon2PasswordHasher } from '@hyllahq/server/auth/argon2PasswordHasher';
import { createAuthProvider } from '@hyllahq/server/auth/authProviderRegistry';
import { createJwtTokenService } from '@hyllahq/server/auth/jwtTokenService';
import { loadServerConfig } from '@hyllahq/server/config';
import { createTestDatabase } from '@hyllahq/server/db/contract-tests/createTestDatabase';
import type { DatabaseAdapter } from '@hyllahq/server/db/database';
import type { ModelRequest } from '@hyllahq/server/domain/ai/aiModel';
import { createGenerateContentJob } from '@hyllahq/server/domain/aiSuggestions/generateContentJob';
import { createClassifyJob } from '@hyllahq/server/domain/aiSuggestions/classifyJob';
import { createMemoryStorage } from '@hyllahq/server/storage/memoryStorage';
import { createAdminUser } from '@hyllahq/server/domain/auth/createAdminUser';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AnyJobDefinition } from '@hyllahq/server/domain/jobs/jobDefinition';
import { createJobServer } from './worker';

const config = loadServerConfig({
  JWT_SECRET: 'x'.repeat(32),
  OPENAI_API_KEY: 'installation-key',
  OPENAI_BASE_URL: 'https://models.example.com/v1'
});
const password = 'correct horse';
const base = '/workspaces/default';
const now = new Date();

let db: DatabaseAdapter;
let app: ReturnType<typeof createApp>;
let cookie: string;
let typeId: string;
let nameId: string;
let records: Record<string, string>;
let asked: string[];
/** Answers the requests of the app itself instead of `model`, when set. */
let contentModel: ((request: ModelRequest) => Promise<string>) | null;

type Run = {
  id: string;
  kind: string;
  status: string;
  name: string;
  progress: { total: number; done: number; changed: number; failed: number; unchanged: number };
  can_undo: boolean;
};

const call = (method: string, path: string, body?: unknown, as = cookie) =>
  app.request(`/api${path}`, {
    method,
    headers: { 'content-type': 'application/json', cookie: as },
    body: body === undefined ? undefined : JSON.stringify(body)
  });

const json = async <T = Record<string, unknown>>(response: Response | Promise<Response>) => {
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

/** Answers with the shoes category, and fails for the record named "Broken". */
const model = async ({ prompt }: ModelRequest) => {
  const name = /"name":"([^"]*)"/.exec(prompt)?.[1] ?? '';
  asked.push(name);
  if (name === 'Broken') throw new Error('The model is down');
  const key = prompt
    .split('\n')
    .find(line => line.endsWith('\tShoes'))
    ?.split('\t')[0];
  return JSON.stringify({ categories: [{ id: key, confidence: 0.85 }], family: null });
};

const runJobs = async (
  definition: AnyJobDefinition = createClassifyJob(db, {
    config: config.ai,
    model,
    storage: createMemoryStorage()
  })
) => {
  const server = createJobServer({
    db,
    definitions: [definition],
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

const classifyAll = async (ids: string[], body: object = {}) => {
  const started = await json<Run>(
    call('POST', `${base}/ai/classify`, {
      selection: { entity_type_id: typeId, ids },
      kinds: ['category'],
      ...body
    })
  );
  await runJobs();
  return json<Run>(call('GET', `${base}/transfers/runs/${started.id}`));
};

const proposals = async () =>
  (await json<{ items: AiClassification[] }>(call('GET', `${base}/ai/classifications?limit=100`)))
    .items;

beforeEach(async () => {
  asked = [];
  contentModel = null;
  db = await createTestDatabase();
  await createAdminUser(db, argon2PasswordHasher, { username: 'admin', password });
  app = createApp({
    passwordHasher: argon2PasswordHasher,
    db,
    config,
    authProvider: createAuthProvider('local', { db, passwordHasher: argon2PasswordHasher }),
    tokenService: createJwtTokenService(config.jwt),
    aiModel: request => (contentModel ?? model)(request)
  });
  cookie = await login('admin');
  typeId = (
    await json<{ id: string }>(
      call('POST', `${base}/entity-types`, {
        code: 'product',
        label: 'Product',
        can_be_categorized: true
      })
    )
  ).id;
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
        code: 'name',
        label: 'Name',
        type: 'text',
        group_ids: [group],
        config: {}
      })
    )
  ).id;
  await json(
    call('POST', `${base}/category-trees`, { code: 'master', label: 'Master', kind: 'master' })
  );
  await json(
    call('POST', `${base}/category-trees/master/categories`, {
      code: 'shoes',
      label: 'Shoes',
      parent_id: null
    })
  );
  records = {};
  for (const name of ['Boot', 'Sneaker', 'Broken']) {
    const { id } = await json<{ id: string }>(
      call('POST', `${base}/entities`, { entity_type_id: typeId })
    );
    await json(call('PUT', `${base}/entities/${id}/values/${nameId}/*/*/*`, { value: name }));
    records[name] = id;
  }
});

afterEach(() => db.core.close());

describe('classifying many records', () => {
  it('proposes for each record and reports those it could not classify', async () => {
    const run = await classifyAll(Object.values(records));
    expect(run).toMatchObject({
      kind: 'bulk',
      status: 'succeeded',
      name: 'Suggest classification for 3 records',
      can_undo: false,
      progress: { total: 3, done: 3, changed: 2, failed: 1, unchanged: 0 }
    });
    expect(asked.sort()).toEqual(['Boot', 'Broken', 'Sneaker']);
    const open = await proposals();
    expect(open.map(item => item.entity.id).sort()).toEqual(
      [records['Boot'], records['Sneaker']].sort()
    );
    expect(open[0]).toMatchObject({ target: { code: 'shoes' }, confidence_level: 'high' });
    const errors = await json<{ items: { entity_id: string; code: string }[] }>(
      call('GET', `${base}/transfers/runs/${run.id}/errors`)
    );
    expect(errors.items).toMatchObject([{ entity_id: records['Broken'], code: 'ai_failed' }]);
    // Nothing on the records changes
    expect(
      await json<unknown[]>(call('GET', `${base}/entities/${records['Boot']}/categories`))
    ).toEqual([]);
  });

  it('counts a record it has nothing new for as unchanged', async () => {
    await classifyAll([records['Boot']!]);
    const [first] = await proposals();
    await json(
      call('POST', `${base}/ai/classifications/review`, { ids: [first!.id], decision: 'accept' })
    );
    const again = await classifyAll([records['Boot']!]);
    expect(again.progress).toMatchObject({ changed: 0, unchanged: 1, failed: 0 });
  });

  it('refuses a tree that does not exist before starting', async () => {
    const response = await call('POST', `${base}/ai/classify`, {
      selection: { entity_type_id: typeId, ids: [records['Boot']] },
      tree: 'nope'
    });
    expect(response.status).toBe(400);
  });
});

describe('generating channel content', () => {
  const settings = {
    tone: 'Friendly',
    title: { attribute: 'generation_title', max_length: 15 },
    description: { attribute: 'generation_description', max_length: 100 },
    bullets: {
      attribute: 'generation_bullets',
      max_length: 40,
      max_bullets: 2,
      max_bullet_length: 15
    }
  };
  const promptLog: string[] = [];
  const generationModel = async ({ prompt }: ModelRequest) => {
    promptLog.push(prompt);
    if (prompt.includes('"name":"Broken"'))
      return JSON.stringify({ value: 'A title far beyond the limit' });
    if (prompt.includes('"code":"generation_bullets"'))
      return JSON.stringify({ value: '- Durable\n- Comfortable' });
    return JSON.stringify({ value: 'Generated' });
  };
  beforeEach(async () => {
    promptLog.length = 0;
    await db.locales.createLocale({
      workspace_id: 'default',
      code: 'en',
      label: 'English',
      fallback_code: null,
      enabled: true,
      created_at: now
    });
    const group = (await db.attributes.listGroups('default'))[0]!;
    for (const [kind, type] of [
      ['title', 'text'],
      ['description', 'rich_text'],
      ['bullets', 'rich_text']
    ]) {
      await json(
        call('POST', `${base}/attributes`, {
          code: `generation_${kind}`,
          label: kind,
          type,
          localizable: true,
          scopable: true,
          group_ids: [group.id],
          config: {}
        })
      );
    }
    await json(
      call('POST', `${base}/channels`, {
        code: 'web',
        label: 'Web',
        locale_codes: ['en'],
        content_generation: settings
      })
    );
  });
  const run = async (ids: string[], kinds: string[], missingOnly = true, as = cookie) => {
    const started = await json<Run>(
      call(
        'POST',
        `${base}/ai/generate-content`,
        {
          selection: { entity_type_id: typeId, ids },
          channel: 'web',
          locale: 'en',
          kinds,
          missing_only: missingOnly
        },
        as
      )
    );
    await runJobs(
      createGenerateContentJob(db, {
        config: config.ai,
        model: generationModel,
        storage: createMemoryStorage()
      })
    );
    return json<Run>(call('GET', `${base}/transfers/runs/${started.id}`));
  };
  const contentProposals = async () =>
    (await json<{ items: AiProposal[] }>(call('GET', `${base}/ai/proposals?limit=100`))).items;

  it('stores channel settings independently and generates valid proposals in bulk', async () => {
    await json(
      call('POST', `${base}/channels`, {
        code: 'print',
        label: 'Print',
        locale_codes: ['en'],
        content_generation: { ...settings, tone: 'Formal' }
      })
    );
    await json(call('PATCH', `${base}/channels/web`, { label: 'Web shop' }));
    expect((await db.locales.getChannel('default', 'web'))?.content_generation).toEqual(settings);
    expect((await db.locales.getChannel('default', 'print'))?.content_generation?.tone).toBe(
      'Formal'
    );
    const finished = await run(
      [records['Boot']!, records['Sneaker']!],
      ['title', 'description', 'bullets']
    );
    expect(finished).toMatchObject({
      status: 'succeeded',
      ai_content_generation: true,
      can_undo: false,
      progress: { total: 2, done: 2, changed: 2, failed: 0 }
    });
    const proposals = await contentProposals();
    expect(proposals).toHaveLength(6);
    expect(
      proposals.find(proposal => proposal.attribute.code === 'generation_bullets')?.value
    ).toBe('<ul><li>Durable</li><li>Comfortable</li></ul>');
    expect(
      promptLog.every(
        prompt => prompt.includes('Friendly') && prompt.includes("sales channel 'web'")
      )
    ).toBe(true);
    expect(
      proposals.every(
        proposal =>
          proposal.model &&
          proposal.locale === 'en' &&
          proposal.channel === 'web' &&
          proposal.current_value === null
      )
    ).toBe(true);
    await json(
      call('POST', `${base}/ai/proposals/review`, {
        ids: proposals.map(proposal => proposal.id),
        decision: 'accept'
      })
    );
    expect((await run([records['Boot']!], ['title'])).progress).toMatchObject({
      changed: 0,
      unchanged: 1
    });
    expect((await run([records['Boot']!], ['title'], false)).progress).toMatchObject({
      changed: 1,
      unchanged: 0
    });
  });

  it('checks the requesting user’s locale rights before sending a record to the model', async () => {
    await db.locales.createLocale({
      workspace_id: 'default',
      code: 'sv-SE',
      label: 'Swedish',
      fallback_code: null,
      enabled: true,
      created_at: now
    });
    const user = await db.auth.createUser({
      id: randomUUID(),
      username: 'translator',
      email: null,
      display_name: 'Translator',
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
      [{ role_id: 'editor', catalogs: [], locales: ['sv-SE'], attribute_groups: [] }],
      now
    );
    const translator = await login('translator');
    const finished = await run([records['Boot']!], ['title'], false, translator);
    expect(finished.progress).toMatchObject({ done: 1, changed: 0, failed: 1 });
    expect(promptLog).toEqual([]);
    expect(await contentProposals()).toEqual([]);
  });

  it('reports a creation that exceeds length limits while keeping other records', async () => {
    const finished = await run([records['Broken']!, records['Boot']!], ['title']);
    expect(finished.progress).toMatchObject({ changed: 1, failed: 1, done: 2 });
    const errors = await json<{ items: { entity_id: string; field: string; message: string }[] }>(
      call('GET', `${base}/transfers/runs/${finished.id}/errors`)
    );
    expect(errors.items).toMatchObject([
      {
        entity_id: records['Broken'],
        field: 'generation_title',
        message: expect.stringContaining('length')
      }
    ]);
    expect(await contentProposals()).toHaveLength(1);
  });

  const target = (ids = Object.values(records)) => ({
    selection: { entity_type_id: typeId, ids },
    channel: 'web',
    locale: 'en'
  });
  const count = async (body: object = {}) =>
    (
      await json<{ items: ContentCount[] }>(
        call('POST', `${base}/ai/generate-content/count`, { ...target(), ...body })
      )
    ).items;
  const attributeOf = async (code: string) =>
    (await db.attributes.listAttributes('default', false)).find(item => item.code === code)!.id;
  const type = async (record: string, code: string, value: string, channel = 'web') =>
    json(
      call(
        'PUT',
        `${base}/entities/${records[record]}/values/${await attributeOf(code)}/en/*/${channel}`,
        { value }
      )
    );
  const startFill = (kinds: string[], fill: object = {}) =>
    call('POST', `${base}/ai/generate-content`, { ...target(), kinds, fill });
  const runFill = () =>
    runJobs(
      createGenerateContentJob(db, {
        config: config.ai,
        model: generationModel,
        storage: createMemoryStorage()
      })
    );

  it('fills as many empty values as it counted, and leaves the rest alone', async () => {
    await type('Boot', 'generation_title', 'Typed');
    expect(await count()).toMatchObject([
      { kind: 'title', empty: 2, awaiting_review: 0, unavailable: 0 },
      { kind: 'description', empty: 3 },
      { kind: 'bullets', empty: 3 }
    ]);
    const started = await json<Run>(startFill(['description', 'bullets']));
    await runFill();
    const finished = await json<Run>(call('GET', `${base}/transfers/runs/${started.id}`));
    expect(finished.progress).toMatchObject({ total: 3, done: 3 });
    const made = await contentProposals();
    const failed = 6 - made.length;
    const after = await count();
    expect(after.reduce((sum, item) => sum + item.awaiting_review, 0)).toBe(made.length);
    expect(after[1]!.empty + after[2]!.empty).toBe(failed);

    // Only Sneaker and Broken lack a title
    await json(startFill(['title']));
    await runFill();
    expect(
      (await contentProposals()).filter(item => item.attribute.code === 'generation_title')
    ).toMatchObject([{ entity: { id: records['Sneaker'] } }]);
  });

  it('keeps what is typed or suggested after the run was started', async () => {
    await json(startFill(['title']));
    await type('Boot', 'generation_title', 'Typed');
    await runFill();
    const titles = await contentProposals();
    expect(titles.map(item => item.entity.id)).toEqual([records['Sneaker']]);
    const before = titles[0]!.id;
    expect((await startFill(['title'])).status).toBe(200);
    await runFill();
    expect((await contentProposals()).map(item => item.id)).toEqual([before]);
  });

  it('refuses to start when nothing is empty', async () => {
    for (const name of Object.keys(records)) await type(name, 'generation_title', 'Typed');
    expect((await startFill(['title'])).status).toBe(400);
  });

  it('counts a value shown through a fallback as asked', async () => {
    await type('Boot', 'generation_title', 'Shared', '*');
    expect((await count())[0]).toMatchObject({ empty: 3 });
    expect((await count({ keep_fallbacks: true }))[0]).toMatchObject({ empty: 2 });
  });

  it('samples other records each time without storing anything', async () => {
    const extra = await json<{ id: string }>(
      call('POST', `${base}/entities`, { entity_type_id: typeId })
    );
    contentModel = generationModel;
    const ids = [...Object.values(records), extra.id];
    const sample = (offset: number) =>
      json<{ items: ContentSample[]; next_offset: number }>(
        call('POST', `${base}/ai/generate-content/sample`, {
          ...target(ids),
          kinds: ['title'],
          offset
        })
      );
    const first = await sample(0);
    expect(first.items).toHaveLength(3);
    const second = await sample(first.next_offset);
    expect(new Set([...first.items, ...second.items].map(item => item.entity_id)).size).toBe(4);
    for (const item of [...first.items, ...second.items]) {
      expect(item).toMatchObject(
        item.entity_id === records['Broken']
          ? { title: 'Broken', value: null, error: expect.stringContaining('length') }
          : { value: 'Generated', error: null }
      );
    }
    expect(await contentProposals()).toEqual([]);
  });
});
