import { createApp } from '../../app';
import { argon2PasswordHasher } from '../../auth/argon2PasswordHasher';
import { createAuthProvider } from '../../auth/authProviderRegistry';
import { createJwtTokenService } from '../../auth/jwtTokenService';
import { loadServerConfig } from '../../config';
import type { DatabaseAdapter } from '../../db/database';
import type { AnyJobDefinition, JobContext } from '../../domain/jobs/jobDefinition';
import { createTransferJobs } from '../../domain/transfers/transferJobs';
import { ADMIN, PASSWORD, productId, RESTRICTED, type SeededCatalog, skuOf } from './seed';
import { type LatencyTarget, percentile, type Result } from './targets';

const BASE = '/api/workspaces/default';
/** A slow scenario stops here, once it has its fewest samples. */
const BUDGET_MS = 30_000;
const MIN_SAMPLES = 3;
const CONCURRENT_READERS = 10;

/** Calls the whole application, so authentication, validation and serialization are timed too. */
export const createClient = async (db: DatabaseAdapter) => {
  const config = loadServerConfig({
    JWT_SECRET: 'load-test-secret-of-at-least-32-characters',
    // A run over a large catalog outlasts the default hour
    JWT_ACCESS_TOKEN_EXPIRY: '7d'
  });
  const app = createApp({
    db,
    config,
    passwordHasher: argon2PasswordHasher,
    authProvider: createAuthProvider('local', { db, passwordHasher: argon2PasswordHasher }),
    tokenService: createJwtTokenService(config.jwt)
  });

  const login = async (username: string) => {
    const response = await app.request('/api/auth/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username, password: PASSWORD })
    });
    if (!response.ok) throw new Error(`Login failed: ${await response.text()}`);
    const { access_token } = (await response.json()) as { access_token: string };
    return `Bearer ${access_token}`;
  };
  const tokens = { admin: await login(ADMIN), viewer: await login(RESTRICTED) };

  return async <T>(
    user: keyof typeof tokens,
    method: string,
    path: string,
    body?: unknown
  ): Promise<T> => {
    const form = body instanceof FormData;
    const response = await app.request(`${BASE}${path}`, {
      method,
      headers: {
        authorization: tokens[user],
        ...(form ? {} : { 'content-type': 'application/json' })
      },
      body: form ? body : body === undefined ? undefined : JSON.stringify(body)
    });
    // A failing call must not pass for a fast one
    if (!response.ok) {
      throw new Error(`${method} ${path}: ${response.status} ${await response.text()}`);
    }
    return (await response.json()) as T;
  };
};

export type Client = Awaited<ReturnType<typeof createClient>>;

type User = 'admin' | 'viewer';
type Scenario = {
  name: string;
  target: LatencyTarget;
  users: readonly User[];
  run: (user: User, round: number) => Promise<unknown>;
};

const readers = ['admin', 'viewer'] as const;

export const scenariosOf = (client: Client, catalog: SeededCatalog): Scenario[] => {
  const { records, entityTypeId, attributes, categoryId } = catalog;
  // Every fifth product is one the viewer may see
  const someProduct = (round: number) => productId(5 * ((round * 997) % Math.floor(records / 5)));

  const query = (fields: Record<string, string | number>) =>
    new URLSearchParams(
      Object.entries({ entity_type_id: entityTypeId, ...fields }).map(([key, value]) => [
        key,
        String(value)
      ])
    ).toString();

  const search = async (user: User, fields: Record<string, string | number>) => {
    const result = await client<{ total: number }>(
      user,
      'GET',
      `/entities/search?${query({ limit: 50, ...fields })}`
    );
    if (result.total === 0) throw new Error(`Nothing matched ${JSON.stringify(fields)}`);
  };
  const searching = (
    name: string,
    fields: Record<string, string | number>,
    target: LatencyTarget = 'search'
  ): Scenario => ({ name, target, users: readers, run: user => search(user, fields) });

  const quickSearching = (name: string, q: string): Scenario => ({
    name,
    target: 'text_search',
    users: readers,
    run: async user => {
      const result = await client<{ items: unknown[] }>(
        user,
        'GET',
        `/search?${new URLSearchParams({ q, limit: '8' })}`
      );
      if (result.items.length === 0) throw new Error(`Nothing matched ${q}`);
    }
  });

  const optionFilter = {
    'attribute_filters[0][attribute_id]': attributes['select_0']!,
    'attribute_filters[0][values][0]': 'option_0',
    'attribute_filters[0][values][1]': 'option_10',
    'attribute_filters[1][attribute_id]': attributes['number_0']!,
    'attribute_filters[1][min]': 0,
    'attribute_filters[1][max]': 6000
  };
  const about = (code: string) => ({ field: 'attribute', attribute_id: attributes[code]! });
  const matching = (match: 'all' | 'any', ...conditions: object[]) => ({
    record_filter: JSON.stringify({ match, conditions })
  });
  const facetIds = ['status', ...[1, 2, 3, 4, 5].map(index => attributes[`select_${index}`]!)];
  const facets = (fields: Record<string, string | number>) => async (user: User) =>
    client(user, 'GET', `/entities/facets?${query({ facet_ids: facetIds.join(','), ...fields })}`);

  return [
    {
      name: 'record: get one',
      target: 'read_record',
      users: readers,
      run: (user, round) => client(user, 'GET', `/entities/${someProduct(round)}`)
    },
    {
      name: 'record: look up one with its values',
      target: 'read_record',
      users: readers,
      run: (user, round) =>
        client(user, 'POST', '/records/lookup', { match: [{ id: someProduct(round) }] })
    },
    searching('search: no filter', {}),
    searching('search: halfway through', { offset: Math.floor(records / 10) }),
    searching('search: two attribute filters', optionFilter),
    searching('search: category', { 'category_ids[0]': categoryId }),
    searching('search: uncategorized', { uncategorized_tree: 'master' }),
    searching('search: incomplete in a locale', {
      completeness_channel: 'web',
      completeness_locale: 'sv',
      completeness_max: 99
    }),
    searching('search: outdated translations', { outdated_locale: 'sv' }),
    searching(
      'search by condition: is empty',
      matching('all', { ...about('description'), op: 'is_empty', locale: 'sv' })
    ),
    searching(
      'search by condition: none of the options',
      matching('all', { ...about('select_0'), op: 'none_of', values: ['option_0', 'option_10'] })
    ),
    searching(
      'search by condition: does not equal',
      matching('all', { ...about('number_0'), op: 'not_equals', value: 1 })
    ),
    searching(
      'search by condition: contains a text',
      matching('all', { ...about('description'), op: 'contains', text: 'linen' })
    ),
    searching(
      'search by condition: at most two values',
      matching('all', { ...about('tags'), op: 'at_most', count: 2 })
    ),
    searching(
      'search by condition: any of three conditions',
      matching(
        'any',
        { ...about('select_0'), op: 'any_of', values: ['option_0'] },
        { ...about('number_0'), op: 'range', max: '100' },
        { ...about('description'), op: 'is_empty', locale: 'sv' }
      )
    ),
    searching('text search: common word', { q: 'linen' }, 'text_search'),
    searching('text search: one product', { q: skuOf(5) }, 'text_search'),
    quickSearching('quick search: common word', 'linen'),
    quickSearching('quick search: one product', skuOf(5)),
    {
      name: 'categories: counts of a tree',
      target: 'facets',
      users: readers,
      run: user => client(user, 'GET', '/category-trees/master/counts')
    },
    { name: 'facets: no filter', target: 'facets', users: readers, run: facets({}) },
    { name: 'facets: filtered', target: 'facets', users: readers, run: facets(optionFilter) },
    {
      name: 'records: page of 500',
      target: 'records_page',
      users: readers,
      run: (user, round) =>
        client(user, 'GET', `/records?limit=500&after=${(round % 16).toString(16)}`)
    },
    {
      name: 'completeness: overview',
      target: 'completeness',
      users: readers,
      run: user => client(user, 'GET', '/completeness')
    },
    {
      name: 'write: one value',
      target: 'write',
      users: ['admin'],
      run: (user, round) =>
        client(
          user,
          'PUT',
          `/entities/${someProduct(round)}/values/${attributes['text_1']}/*/*/*`,
          {
            value: `changed ${round} ${Date.now()}`
          }
        )
    },
    {
      name: 'write: create a record',
      target: 'write',
      users: ['admin'],
      run: (user, round) =>
        client(user, 'POST', '/entities', {
          entity_type_id: entityTypeId,
          values: [{ attribute_id: attributes['name'], locale: 'en', value: `new ${round}` }]
        })
    }
  ];
};

const timed = async (run: () => Promise<unknown>) => {
  const start = performance.now();
  await run();
  return performance.now() - start;
};

export const measure = async (scenario: Scenario, user: User, rounds: number): Promise<Result> => {
  // Warm up caches and prepared statements
  await scenario.run(user, 0);
  const times: number[] = [];
  let spent = 0;
  for (let round = 1; round <= rounds; round++) {
    const time = await timed(() => scenario.run(user, round));
    times.push(time);
    spent += time;
    if (spent > BUDGET_MS && times.length >= MIN_SAMPLES) break;
  }
  return {
    kind: 'latency',
    name: `${scenario.name} (${user})`,
    target: scenario.target,
    p50: percentile(times, 50),
    p95: percentile(times, 95),
    samples: times.length
  };
};

/** Readers working at once, each going through the read scenarios. Reported, not held to a target. */
export const measureConcurrent = async (scenarios: readonly Scenario[], rounds: number) => {
  const reads = scenarios.filter(scenario => scenario.users.includes('viewer'));
  const times: number[] = [];
  const start = performance.now();
  await Promise.all(
    Array.from({ length: CONCURRENT_READERS }, async (_, reader) => {
      for (let round = 0; round < rounds; round++) {
        const scenario = reads[(reader + round) % reads.length]!;
        times.push(await timed(() => scenario.run('admin', reader + round)));
      }
    })
  );
  return {
    readers: CONCURRENT_READERS,
    requests: times.length,
    p50: percentile(times, 50),
    p95: percentile(times, 95),
    perSecond: (times.length / (performance.now() - start)) * 1000
  };
};

/** Runs a queued job to its end in this process, without the job server's bookkeeping. */
const runJob = async (db: DatabaseAdapter, definitions: AnyJobDefinition[], runId: string) => {
  const run = await db.jobs.getRun(runId);
  const definition = definitions.find(candidate => candidate.type === run?.job_type);
  if (!run || !definition) throw new Error(`No job to run for ${runId}`);

  let done = 0;
  let failed = 0;
  const context: JobContext<unknown> = {
    runId,
    payload: definition.payloadSchema.parse(run.payload),
    attempt: 1,
    signal: new AbortController().signal,
    workspaceId: run.workspace_id,
    createdBy: run.created_by,
    checkpoint: null,
    commitChunk: async work => {
      const chunk = await db.core.transaction(work);
      context.checkpoint = chunk.checkpoint;
      done += chunk.done;
      failed += chunk.failed ?? 0;
    }
  };
  const start = performance.now();
  await definition.handler(context);
  const seconds = (performance.now() - start) / 1000;
  if (done === 0 || failed > 0) {
    throw new Error(`The ${run.job_type} job did ${done} records, ${failed} with errors`);
  }
  return done / seconds;
};

export const measureJobs = async (
  db: DatabaseAdapter,
  client: Client,
  catalog: SeededCatalog
): Promise<Result[]> => {
  const { attributes, sampleSize } = catalog;
  const definitions = createTransferJobs(db);

  const exported = await client<{ id: string }>('admin', 'POST', '/transfers/exports', {
    catalog: 'sample',
    attribute_ids: ['name', 'select_0', 'select_1', 'number_0', 'text_0'].map(
      code => attributes[code]
    ),
    locales: ['en', 'sv'],
    identifier_system: 'sku'
  });
  const exportRate = await runJob(db, definitions, exported.id);

  const rows = Array.from(
    { length: sampleSize },
    (_, index) => `${skuOf(index)},imported ${index},${index % 1000},option_${index % 20}`
  );
  const form = new FormData();
  form.append(
    'file',
    new File([['sku,name,number,option', ...rows].join('\n')], 'load-test.csv', {
      type: 'text/csv'
    })
  );
  const file = await client<{ id: string }>('admin', 'POST', '/transfers/files', form);
  const imported = await client<{ id: string }>('admin', 'POST', '/transfers/imports', {
    file_id: file.id,
    match: { column: 'sku', system: 'sku' },
    columns: [
      { column: 'name', attribute_id: attributes['name'], locale: 'en' },
      { column: 'number', attribute_id: attributes['number_1'] },
      { column: 'option', attribute_id: attributes['select_2'] }
    ]
  });
  const importRate = await runJob(db, definitions, imported.id);

  return [
    {
      kind: 'throughput',
      name: `export: ${sampleSize} products`,
      target: 'export',
      perSecond: exportRate
    },
    {
      kind: 'throughput',
      name: `import: ${sampleSize} rows`,
      target: 'import',
      perSecond: importRate
    }
  ];
};
