import type { DeliveryTarget } from '../../api-types/src/deliveriesContract';
import type { PublicationOptions, Release } from '../../api-types/src/releasesContract';
import type {
  ReleaseChange,
  ReleaseForecast,
  WorkspaceRelease,
  WorkspaceReleaseIssue
} from '../../api-types/src/workspaceReleasesContract';
import { createApp } from '@hyllahq/server/app';
import { argon2PasswordHasher } from '@hyllahq/server/auth/argon2PasswordHasher';
import { createAuthProvider } from '@hyllahq/server/auth/authProviderRegistry';
import { createJwtTokenService } from '@hyllahq/server/auth/jwtTokenService';
import { loadServerConfig } from '@hyllahq/server/config';
import { createTestDatabase } from '@hyllahq/server/db/contract-tests/createTestDatabase';
import type { DatabaseAdapter } from '@hyllahq/server/db/database';
import { createAdminUser } from '@hyllahq/server/domain/auth/createAdminUser';
import { createDeliveryJob } from '@hyllahq/server/domain/deliveries/deliveryJob';
import { createReadinessEvaluator } from '@hyllahq/server/domain/readiness/readinessEvaluator';
import { createPublicationJob } from '@hyllahq/server/domain/releases/publicationJob';
import { createReleaseJob } from '@hyllahq/server/domain/releases/releaseJob';
import { defaultSenders } from '@hyllahq/server/domain/deliveries/deliverySending';
import { DeliveryError } from '@hyllahq/server/domain/deliveries/deliveryErrors';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createJobServer } from './worker';

const config = loadServerConfig({ JWT_SECRET: 'x'.repeat(32), AI_ENCRYPTION_KEY: 'k'.repeat(32) });
const base = '/workspaces/default';
let db: DatabaseAdapter;
let app: ReturnType<typeof createApp>;
let cookie: string;
let typeId: string;
let title: string;
let a: string;
let b: string;
/** Where the webhooks of the tests refuse what they are sent. */
let refusing: Set<string>;
/** The titles each webhook got, latest last. */
let received: Map<string, string[][]>;

const call = (method: string, path: string, body?: unknown) =>
  app.request(`/api${path}`, {
    method,
    headers: { 'content-type': 'application/json', cookie },
    body: body === undefined ? undefined : JSON.stringify(body)
  });

const json = async <T>(response: Response | Promise<Response>): Promise<T> => {
  const resolved = await response;
  const body: unknown = await resolved.json();
  if (!resolved.ok) throw new Error(`${resolved.status} ${JSON.stringify(body)}`);
  return body as T;
};

const post = <T>(path: string, body: unknown = {}) => json<T>(call('POST', path, body));

/** The status and the message a call is refused with. */
const refusal = async (response: Response | Promise<Response>) => {
  const resolved = await response;
  const { message } = (await resolved.json()) as { message?: string };
  return [resolved.status, message];
};

const runJobs = async (passes = 14) => {
  const deliveries = createDeliveryJob(db, config, {
    ...defaultSenders,
    http: async ({ config: { url = '' }, file }) => {
      if (refusing.has(url)) throw new DeliveryError('Refused', true);
      const rows = JSON.parse(file.bytes.toString()) as { values: Record<string, string> }[];
      const titles = rows.map(row => row.values['title']!).sort();
      received.set(url, [...(received.get(url) ?? []), titles]);
    }
  });
  const server = createJobServer({
    db,
    definitions: [createReleaseJob(db), deliveries, createPublicationJob(db, config)],
    // Publications look at their deliveries again a little later
    now: () => new Date(Date.now() + 10_000),
    id: 'releases-worker',
    name: 'Releases worker',
    maxConcurrency: 1,
    pollIntervalMs: 5,
    leaseDurationMs: 60_000,
    heartbeatIntervalMs: 1_000,
    pingIntervalMs: 60_000,
    jobTimeoutMs: 60_000,
    shutdownTimeoutMs: 1_000
  });
  for (let pass = 0; pass < passes; pass++) {
    await server.poll();
    await server.idle();
  }
};

const urlOf = (name: string) => `https://example.com/${name}`;

const newTarget = (channel: string, name: string, more: Record<string, unknown> = {}) =>
  post<DeliveryTarget>(`${base}/channels/${channel}/deliveries`, {
    name,
    method: 'http',
    config: { url: urlOf(name) },
    secret: 'delivery-signing-secret',
    follows: 'releases',
    ...more
  });

const edit = (target: DeliveryTarget, change: Record<string, unknown>) =>
  json(call('PATCH', `${base}/channels/${target.channel}/deliveries/${target.id}`, change));

const setTitle = (id: string, value: string, locale = '*') =>
  json(call('PUT', `${base}/entities/${id}/values/${title}/${locale}/*/*`, { value }));

const newProduct = async (name: string) => {
  const { id } = await post<{ id: string }>(`${base}/entities`, {
    entity_type_id: typeId,
    status: 'active'
  });
  await setTitle(id, name);
  return id;
};

const releases = `${base}/releases`;
const releaseOf = (id: string) => json<WorkspaceRelease>(call('GET', `${releases}/${id}`));

const optionsFor = (
  targets: DeliveryTarget[],
  more: Partial<PublicationOptions> = {}
): Partial<PublicationOptions> => ({
  timing: { mode: 'now' },
  targets: targets.map(target => target.id),
  ...more
});

const plan = async (
  targets: DeliveryTarget[],
  ids: string[],
  more: Partial<PublicationOptions> = {}
) => {
  const { id } = await post<WorkspaceRelease>(releases, {
    name: 'Launch',
    selection: { entity_type_id: typeId, ids },
    options: optionsFor(targets, more)
  });
  await runJobs(3);
  return releaseOf(id);
};

const act = async (
  { id, revision }: WorkspaceRelease,
  command: 'confirm' | 'approve' | 'cancel' | 'retry' | 'precheck',
  more: Record<string, unknown> = {}
) => {
  await post(`${releases}/${id}/${command}`, { revision, ...more });
  await runJobs();
  return releaseOf(id);
};

const publish = async (...planned: Parameters<typeof plan>) =>
  act(await plan(...planned), 'confirm');

const issuesOf = async ({ id }: WorkspaceRelease) =>
  (
    await json<{ issues: WorkspaceReleaseIssue[] }>(call('GET', `${releases}/${id}/precheck`))
  ).issues.map(({ channel, product_id, reason }) => [channel, product_id, reason.kind]);

const latest = (name: string) => received.get(urlOf(name))?.at(-1);

const signIn = async (username: string) => {
  const session = await call('POST', '/auth/login', { username, password: 'correct horse' });
  cookie = session.headers
    .getSetCookie()
    .map(value => value.split(';')[0])
    .join('; ');
};

/** Has releases of more products than this signed off by the user `approver`. */
const requireSignOff = async (above: number) => {
  const role = await post<{ id: string }>(`${base}/roles`, {
    label: 'Approver',
    capabilities: ['workspace.view', 'data.view', 'data.approve']
  });
  await json(
    call('PUT', `${base}/release-policy`, { policy: { role_id: role.id, above_products: above } })
  );
  const now = new Date();
  const approver = await db.auth.createUser({
    id: 'approver',
    username: 'approver',
    display_name: 'Approver',
    email: null,
    auth_provider: 'local',
    password_hash: await argon2PasswordHasher.hash('correct horse'),
    is_admin: false,
    is_active: true,
    created_at: now,
    updated_at: now
  });
  await db.core.transaction(tx =>
    tx.workspaces.setMemberRoles('default', approver.id, [role.id], now)
  );
};

beforeEach(async () => {
  refusing = new Set();
  received = new Map();
  db = await createTestDatabase();
  await createAdminUser(db, argon2PasswordHasher, {
    username: 'admin',
    password: 'correct horse'
  });
  app = createApp({
    db,
    config,
    passwordHasher: argon2PasswordHasher,
    authProvider: createAuthProvider('local', { db, passwordHasher: argon2PasswordHasher }),
    tokenService: createJwtTokenService(config.jwt)
  });
  await signIn('admin');
  for (const code of ['en', 'sv']) await post(`${base}/locales`, { code, label: code });
  for (const [code, label] of [
    ['web', 'Web'],
    ['app', 'App']
  ]) {
    await post(`${base}/channels`, { code, label, locale_codes: ['en', 'sv'] });
  }
  const group = await post<{ id: string }>(`${base}/attribute-groups`, {
    code: 'basic',
    label: 'Basic'
  });
  typeId = (
    await post<{ id: string }>(`${base}/entity-types`, {
      code: 'product',
      label: 'Product',
      base_group_ids: [group.id]
    })
  ).id;
  title = (
    await post<{ id: string }>(`${base}/attributes`, {
      code: 'title',
      label: 'Title',
      type: 'text',
      config: {},
      group_ids: [group.id]
    })
  ).id;
  a = await newProduct('Chair');
  b = await newProduct('Table');
});

afterEach(() => db.core.close());

const states = (release: WorkspaceRelease) =>
  release.channels.map(({ channel, locale, publication }) => [channel, locale, publication!.state]);

const statusOf = (release: WorkspaceRelease, target: DeliveryTarget) =>
  release.channels
    .flatMap(channel => channel.publication!.targets)
    .find(one => one.id === target.id)!.status;

it('goes to several channels and languages, frozen at the same moment', async () => {
  const web = await newTarget('web', 'web', { locale: 'en' });
  const swedish = await newTarget('web', 'swedish', { locale: 'sv' });
  const phone = await newTarget('app', 'phone', { locale: 'en' });
  const checked = await plan([web, swedish, phone], [a, b]);
  expect(checked).toMatchObject({ number: 1, state: 'checked', products: 2, published_at: null });
  expect(states(checked)).toEqual([
    ['app', 'en', 'checked'],
    ['web', 'en', 'checked'],
    ['web', 'sv', 'checked']
  ]);
  const done = await act(checked, 'confirm');
  expect(done).toMatchObject({ state: 'published', published_at: expect.any(String) });
  expect(new Set(done.channels.map(channel => channel.captured_at)).size).toBe(1);
  for (const name of ['web', 'swedish', 'phone']) expect(latest(name)).toEqual(['Chair', 'Table']);

  const next = await plan([web], [a]);
  expect(next.number).toBe(2);
  const listed = await json<WorkspaceRelease[]>(call('GET', releases));
  expect(listed.map(release => release.number)).toEqual([2, 1]);
});

it('lists releases by how far they have come, and finds them and their products', async () => {
  const web = await newTarget('web', 'web');
  const phone = await newTarget('app', 'phone');
  const sent = await publish([web], [a, b]);
  await plan([phone], [a]);
  const numbers = async (query: string) =>
    (await json<WorkspaceRelease[]>(call('GET', `${releases}?${query}`))).map(
      release => release.number
    );
  expect(await numbers('group=upcoming')).toEqual([2]);
  expect(await numbers('group=published')).toEqual([1]);
  expect(await numbers(`target=${web.id}`)).toEqual([1]);
  expect(await numbers('q=r2')).toEqual([2]);
  expect(await numbers('since=2999-01-01T00:00:00.000Z')).toEqual([]);
  expect(await json(call('GET', `${releases}/counts`))).toEqual({
    all: 2,
    upcoming: 1,
    published: 1,
    rolled_back: 0
  });
  expect(sent).toMatchObject({ created_by_name: 'admin', rolled_back_by: null });

  const found = async (query: string) => {
    const { total, products } = await json<{ total: number; products: { product_id: string }[] }>(
      call('GET', `${releases}/${sent.id}/changes?${query}`)
    );
    return [total, products.map(({ product_id }) => product_id)];
  };
  expect(await found('q=chai')).toEqual([1, [a]]);
  expect(await found('kind=added&q=table')).toEqual([1, [b]]);
  expect(await found('kind=removed')).toEqual([0, []]);
});

it('sends what was frozen when it was confirmed, also when that is later', async () => {
  const web = await newTarget('web', 'web');
  const phone = await newTarget('app', 'phone');
  const at = new Date(Date.now() + 3_600_000).toISOString();
  const waiting = await publish([web, phone], [a], { timing: { mode: 'scheduled', at } });
  expect(waiting.state).toBe('scheduled');
  await setTitle(a, 'Later chair');
  vi.useFakeTimers({ toFake: ['Date'] });
  try {
    vi.setSystemTime(new Date(Date.parse(at) + 60_000));
    await runJobs();
  } finally {
    vi.useRealTimers();
  }
  expect((await releaseOf(waiting.id)).state).toBe('published');
  expect([latest('web'), latest('phone')]).toEqual([['Chair'], ['Chair']]);
});

it('checks all channels again when one of them changed before it was confirmed', async () => {
  const web = await newTarget('web', 'web');
  const phone = await newTarget('app', 'phone');
  const checked = await plan([web, phone], [a]);
  await setTitle(a, 'Other chair');
  const again = await act(checked, 'confirm');
  expect(again.state).toBe('checked');
  expect(again.channels.map(channel => channel.publication!.error)).toEqual([
    'stale_precheck',
    'stale_precheck'
  ]);
  expect((await act(again, 'confirm')).state).toBe('published');
});

it('leaves a product out only of the channels it is not in, or that block it', async () => {
  await post(`${base}/catalogs`, { code: 'retail', label: 'Retail' });
  await post(`${base}/entities/${a}/catalogs`, { catalog_code: 'retail' });
  await json(call('PATCH', `${base}/channels/app`, { catalog_code: 'retail' }));
  const web = await newTarget('web', 'web');
  const phone = await newTarget('app', 'phone');
  const strict = await newTarget('web', 'strict', {
    validation_rules: [{ field: title, type: 'string', max_length: 4 }]
  });
  const release = await publish([web, phone, strict], [a, b]);
  expect(await issuesOf(release)).toEqual(
    expect.arrayContaining([
      ['app', b, 'outside_catalog'],
      ['web', a, 'validation'],
      ['web', b, 'validation']
    ])
  );
  expect([latest('web'), latest('phone')]).toEqual([['Chair', 'Table'], ['Chair']]);
  expect(statusOf(release, strict)).toBe('skipped');
  expect(release.state).toBe('partial');
});

const changesOf = async ({ id }: WorkspaceRelease) => {
  const { products } = await json<{
    products: { product_id: string; changes: ReleaseChange[] }[];
  }>(call('GET', `${releases}/${id}/changes`));
  return products
    .flatMap(({ changes }) => changes)
    .map(({ target, entity_id, kind, fields }) => [
      target,
      entity_id,
      kind,
      ...fields.map(({ before, after }) => [before, after])
    ])
    .sort((one, other) => String(one).localeCompare(String(other)));
};

it('compares with what each target held, also once it held something else', async () => {
  const web = await newTarget('web', 'web');
  const phone = await newTarget('app', 'phone');
  await publish([web], [a]);
  await setTitle(a, 'Stool');
  const checked = await plan([web, phone], [a]);
  const expected = [
    ['phone', a, 'added'],
    ['web', a, 'changed', ['Chair', 'Stool']]
  ];
  expect(checked).toMatchObject({ changed_products: 1, blocked_products: 0 });
  expect(await changesOf(checked)).toEqual(expected);
  const sent = await act(checked, 'confirm');
  expect(sent.state).toBe('published');
  await setTitle(a, 'Bench');
  await publish([web, phone], [a]);
  expect(await changesOf(sent)).toEqual(expected);

  const taken = await plan([phone], [a], { action: 'remove' });
  expect(await changesOf(taken)).toEqual([['phone', a, 'removed']]);
  const listed = await json<WorkspaceRelease[]>(call('GET', `${releases}?channel=app`));
  expect(listed.map(release => [release.number, release.changed_products])).toEqual([
    [4, 1],
    [3, 1],
    [2, 1]
  ]);
});

it('tells what is held back before a release is made, and lists it for all channels after', async () => {
  await post(`${base}/catalogs`, { code: 'retail', label: 'Retail' });
  await post(`${base}/entities/${a}/catalogs`, { catalog_code: 'retail' });
  await json(call('PATCH', `${base}/channels/app`, { catalog_code: 'retail' }));
  const web = await newTarget('web', 'web');
  const phone = await newTarget('app', 'phone');
  const strict = await newTarget('web', 'strict', {
    validation_rules: [{ field: title, type: 'string', max_length: 4 }]
  });
  const ask = (more: Record<string, unknown> = {}) =>
    post<ReleaseForecast>(`${releases}/preview/blockers`, {
      selection: { entity_type_id: typeId, record_filter: { match: 'all', conditions: [] } },
      targets: [web.id, phone.id],
      ...more
    });
  await requireSignOff(1);
  expect(await ask()).toMatchObject({
    products: 2,
    blocked: 0,
    approval: { label: 'Approver' },
    places: [
      { channel: 'web', matched: 2, blocked: 0, outside: 0, problem: null },
      { channel: 'app', matched: 2, blocked: 0, outside: 1, problem: null }
    ],
    // Not being in the assortment of a channel is nothing to mend
    total: 0,
    issues: []
  });
  expect(await ask({ exclusions: [b] })).toMatchObject({ products: 1, blocked: 0, approval: null });
  expect(await ask({ action: 'remove' })).toMatchObject({ products: 2, total: 0 });
  expect(await json(call('GET', releases))).toEqual([]);

  const release = await plan([web, phone, strict], [a, b], { exclusions: [a] });
  expect(release.blocked_products).toBe(1);
  const issues = async (kind: string) =>
    (
      await json<{ issues: WorkspaceReleaseIssue[] }>(
        call('GET', `${releases}/${release.id}/precheck?kind=${kind}`)
      )
    ).issues.map(({ channel, product_id, reason }) => [channel, product_id, reason.kind]);
  expect(await issues('blocking')).toEqual([['web', b, 'validation']]);
  expect(await issues('outside')).toEqual([['app', b, 'outside_catalog']]);
  expect(
    Object.fromEntries(release.channels.map(one => [one.channel, one.publication!.counts]))
  ).toEqual({
    app: { selected: 2, in_assortment: 1, excluded: 1, blocked: 0, sendable: 0 },
    // One target refuses the table, and the other takes it
    web: { selected: 2, in_assortment: 2, excluded: 1, blocked: 1, sendable: 1 }
  });
  expect(await issues('other')).toEqual([
    ['app', a, 'excluded'],
    ['web', a, 'excluded']
  ]);

  await signIn('approver');
  expect((await releaseOf(release.id)).id).toBe(release.id);
  expect(
    (await call('POST', `${releases}/preview/blockers`, { selection: {}, targets: [] })).status
  ).toBe(403);
});

it('foresees products that are not ready as the check then finds them', async () => {
  await json(
    call('PUT', `${base}/entity-types/${typeId}/requirements`, {
      requirements: [{ attribute_id: title, channel: 'web', required: true }]
    })
  );
  const { id: untitled } = await post<{ id: string }>(`${base}/entities`, {
    entity_type_id: typeId,
    status: 'active'
  });
  const evaluator = createReadinessEvaluator({ db, pollIntervalMs: 10 });
  while ((await evaluator.tick()) > 0);
  const web = await newTarget('web', 'web', { locale: 'en' });
  const release = await plan([web], [a, untitled]);
  const kinds = (issues: WorkspaceReleaseIssue[]) =>
    issues.map(({ product_id, reason }) => [product_id, reason.kind]);
  const forecast = await post<ReleaseForecast>(`${releases}/preview/blockers`, {
    selection: { entity_type_id: typeId, ids: [a, untitled] },
    targets: [web.id]
  });
  const { issues } = await json<{ issues: WorkspaceReleaseIssue[] }>(
    call('GET', `${releases}/${release.id}/precheck?kind=blocking`)
  );
  expect(issues).not.toEqual([]);
  expect(kinds(forecast.issues).sort()).toEqual(kinds(issues).sort());
  expect([forecast.products, forecast.blocked, release.blocked_products]).toEqual([1, 1, 1]);
});

it('goes on without a channel that the criteria find nothing for', async () => {
  const web = await newTarget('web', 'web', { locale: 'en' });
  const unscored = await newTarget('app', 'phone');
  const selection = {
    entity_type_id: typeId,
    record_filter: {
      match: 'all',
      conditions: [{ field: 'completeness', channel: '', locale: '', min: 0 }]
    }
  };
  const targets = [web, unscored];
  const preview = await post<{ target_id: string; problem: string | null }[]>(
    `${releases}/preview`,
    { selection, targets: targets.map(target => target.id) }
  );
  expect(preview).toEqual([
    { target_id: web.id, matched: 2, problem: null },
    { target_id: unscored.id, matched: null, problem: 'not_scored' }
  ]);
  const { id } = await post<WorkspaceRelease>(releases, {
    name: 'Scored',
    selection,
    options: optionsFor(targets)
  });
  await runJobs(3);
  const checked = await releaseOf(id);
  expect(checked.state).toBe('checked');
  expect(checked.channels[0]!.publication).toMatchObject({ state: 'failed', error: 'not_scored' });
  expect((await act(checked, 'confirm')).state).toBe('partial');
  expect(latest('web')).toEqual(['Chair', 'Table']);

  const none = await call('POST', releases, {
    name: 'None',
    selection,
    options: optionsFor([unscored])
  });
  expect(none.status).toBe(400);
});

it('counts a product once for sign-off, which is given once for all channels', async () => {
  await requireSignOff(1);
  const web = await newTarget('web', 'web');
  const phone = await newTarget('app', 'phone');
  expect((await publish([web, phone], [a])).state).toBe('published');

  const waiting = await publish([web, phone], [a, b]);
  expect(waiting).toMatchObject({ state: 'waiting_approval', approval_label: 'Approver' });
  expect(received.get(urlOf('web'))).toHaveLength(1);
  await signIn('approver');
  const inbox = await json<{ items: { kind: string; title: string }[] }>(
    call('GET', `${base}/notifications`)
  );
  expect(inbox.items.filter(item => item.kind === 'release.approval')).toMatchObject([
    { title: expect.stringContaining('App, Web') }
  ]);
  const done = await act(waiting, 'approve');
  expect(done).toMatchObject({ state: 'published', approved_name: 'Approver' });
  expect([latest('web'), latest('phone')]).toEqual([
    ['Chair', 'Table'],
    ['Chair', 'Table']
  ]);
});

it('goes out to the others when a target fails, and can be sent to it again', async () => {
  const web = await newTarget('web', 'web');
  const phone = await newTarget('app', 'phone');
  refusing.add(urlOf('phone'));
  const partial = await publish([web, phone], [a]);
  expect(partial.state).toBe('partial');
  expect([statusOf(partial, web), statusOf(partial, phone)]).toEqual(['succeeded', 'failed']);
  expect(
    await refusal(
      call('POST', `${releases}/${partial.id}/retry`, {
        revision: partial.revision,
        targets: [web.id]
      })
    )
  ).toEqual([400, 'Only targets that failed can be sent the release again']);

  await setTitle(a, 'Edited since');
  refusing.clear();
  const done = await act(partial, 'retry');
  expect(done.state).toBe('published');
  expect(received.get(urlOf('web'))).toEqual([['Chair']]);
  expect(received.get(urlOf('phone'))).toEqual([['Chair']]);
});

it('is not sent again where a newer release has been', async () => {
  const web = await newTarget('web', 'web');
  const phone = await newTarget('app', 'phone');
  refusing.add(urlOf('phone'));
  const partial = await publish([web, phone], [a]);
  refusing.clear();
  expect((await publish([phone], [b])).state).toBe('published');
  expect(
    await refusal(call('POST', `${releases}/${partial.id}/retry`, { revision: partial.revision }))
  ).toEqual([400, 'phone was sent something else since']);
});

it('is signed off again before it goes to a target that was edited', async () => {
  await requireSignOff(0);
  const web = await newTarget('web', 'web');
  const phone = await newTarget('app', 'phone');
  refusing.add(urlOf('phone'));
  const waiting = await publish([web, phone], [a]);
  await signIn('approver');
  const partial = await act(waiting, 'approve');
  expect(partial.state).toBe('partial');
  await signIn('admin');
  await edit(phone, { config: { url: urlOf('moved') }, secret: 'delivery-signing-secret' });

  const again = await act(partial, 'retry');
  expect(again).toMatchObject({ state: 'waiting_approval', approved_by: null });
  // Whoever changes their mind leaves it as it was sent
  const left = await act(again, 'cancel');
  expect(left.state).toBe('partial');
  const once = await act(left, 'retry');
  await signIn('approver');
  expect((await act(once, 'approve')).state).toBe('published');
  expect(latest('moved')).toEqual(['Chair']);
  expect(received.get(urlOf('web'))).toHaveLength(1);
});

it('is checked again as a whole when a target got something else first', async () => {
  const web = await newTarget('web', 'web');
  const phone = await newTarget('app', 'phone');
  const at = new Date(Date.now() + 3_600_000).toISOString();
  const waiting = await publish([web, phone], [a], { timing: { mode: 'scheduled', at } });
  await publish([phone], [b]);
  const held = await releaseOf(waiting.id);
  expect(held.state).toBe('checked');
  for (const channel of held.channels) {
    expect(channel).toMatchObject({
      captured_at: null,
      publication: { state: 'checked', error: 'target_changed' }
    });
  }
  // Other targets can be chosen then, and so other channels
  const swedish = await newTarget('web', 'swedish', { locale: 'sv' });
  const [, kept] = held.channels;
  const checked = await act(held, 'precheck', { options: optionsFor([web, swedish]) });
  expect(states(checked)).toEqual([
    ['web', '', 'checked'],
    ['web', 'sv', 'checked']
  ]);
  expect(checked.channels[0]!.id).toBe(kept!.id);
  expect((await act(checked, 'confirm')).state).toBe('published');
  expect(received.get(urlOf('phone'))).toEqual([['Table']]);
});

it('waits for the reviews of all channels', async () => {
  const web = await newTarget('web', 'web', { locale: 'en' });
  const phone = await newTarget('app', 'phone', { locale: 'en' });
  const review = await post<{ id: string }>(`${base}/change-requests`, {
    entity_id: a,
    title: 'Name',
    items: [{ attribute_id: title, locale: '*', channel: '*', value: 'Reviewed chair' }]
  });
  await post(`${base}/change-requests/${review.id}/submit`);
  const waiting = await publish([web, phone], [a], { timing: { mode: 'after_reviews' } });
  expect(waiting.state).toBe('waiting_reviews');
  expect(waiting.channels.map(channel => channel.captured_at)).toEqual([null, null]);
});

it('makes a new release from the products or criteria of another', async () => {
  const web = await newTarget('web', 'web');
  const phone = await newTarget('app', 'phone');
  const first = await publish([web], [a]);
  const copy = async (copy_of: string) => {
    const { id } = await post<WorkspaceRelease>(releases, {
      name: 'Copy',
      copy_of,
      options: optionsFor([web, phone], { send: 'changes' })
    });
    await runJobs(3);
    return act(await releaseOf(id), 'confirm');
  };
  // Nothing changed on the web, which is not a failure
  const again = await copy(first.id);
  expect(again).toMatchObject({ number: 2, state: 'published', products: 1 });
  expect(statusOf(again, web)).toBe('unchanged');
  expect(latest('phone')).toEqual(['Chair']);

  const { id } = await post<WorkspaceRelease>(releases, {
    name: 'Searched',
    selection: { entity_type_id: typeId, record_filter: { match: 'all', conditions: [] } },
    options: optionsFor([web])
  });
  await newProduct('Lamp');
  await copy(id);
  expect(latest('phone')).toEqual(['Lamp', 'Table']);
  const { criteria } = await json<{ criteria: { kind: string } }>(
    call('GET', `${releases}/${id}/criteria`)
  );
  expect(criteria.kind).toBe('search');
});

it('is changed as a whole, and by its channel when it has only one', async () => {
  const web = await newTarget('web', 'web');
  const phone = await newTarget('app', 'phone');
  const both = await plan([web, phone], [a]);
  const part = both.channels[1]!;
  expect(part.release).toEqual({ id: both.id, number: 1, parts: 2 });
  const path = `${base}/channels/web/releases`;
  expect(await json<Release>(call('GET', `${path}/${part.id}`))).toEqual(part);
  for (const command of ['confirm', 'cancel']) {
    const refused = await call('POST', `${path}/${part.id}/${command}`, {
      revision: both.revision
    });
    expect(refused.status).toBe(409);
  }
  const one = await plan([web], [a]);
  await post(`${path}/${one.channels[0]!.id}/confirm`, { revision: one.revision });
  await runJobs();
  expect((await releaseOf(one.id)).state).toBe('published');
  const cancelled = await act(both, 'cancel').catch((error: Error) => error.message);
  // The other one reached the web first, but nothing of this one was confirmed
  expect(cancelled).toMatchObject({ state: 'cancelled' });
});

it('refuses targets that take no releases or are not there', async () => {
  const live = await newTarget('web', 'live', { follows: 'live' });
  const attempt = (targets: string[]) =>
    refusal(
      call('POST', releases, {
        name: 'No',
        selection: { entity_type_id: typeId, ids: [a] },
        options: { timing: { mode: 'now' }, targets }
      })
    );
  expect(await attempt([live.id])).toEqual([
    400,
    'live follows live data and cannot be sent releases'
  ]);
  expect(await attempt(['gone'])).toEqual([400, 'One of the delivery targets is not there']);
});
