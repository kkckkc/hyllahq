import { randomUUID } from 'node:crypto';
import type { DeliveryRun, DeliveryTarget } from '../../api-types/src/deliveriesContract';
import type {
  HistoryListItem,
  HistoryLiveChannel,
  HistoryRelease
} from '../../api-types/src/historyContract';
import type {
  Release,
  ReleaseCriteria,
  RollbackPreview
} from '../../api-types/src/releasesContract';
import { createApp } from '@hyllahq/server/app';
import { argon2PasswordHasher } from '@hyllahq/server/auth/argon2PasswordHasher';
import { createAuthProvider } from '@hyllahq/server/auth/authProviderRegistry';
import { createJwtTokenService } from '@hyllahq/server/auth/jwtTokenService';
import { loadServerConfig } from '@hyllahq/server/config';
import { createTestDatabase } from '@hyllahq/server/db/contract-tests/createTestDatabase';
import type { DatabaseAdapter } from '@hyllahq/server/db/database';
import { createAdminUser } from '@hyllahq/server/domain/auth/createAdminUser';
import { createDeliveryJob } from '@hyllahq/server/domain/deliveries/deliveryJob';
import { defaultSenders } from '@hyllahq/server/domain/deliveries/deliverySending';
import { PermanentJobError } from '@hyllahq/server/domain/jobs/jobRetry';
import { renditionSpec } from '@hyllahq/server/domain/assets/resolveChannelAssets';
import { createPublicationJob } from '@hyllahq/server/domain/releases/publicationJob';
import { targetVersion } from '@hyllahq/server/domain/releases/publicationPlan';
import { createReleaseJob } from '@hyllahq/server/domain/releases/releaseJob';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createJobServer } from './worker';
import { everyDefaultAssetRole } from '@hyllahq/server/domain/assets/defaultAssetRoles';

const config = loadServerConfig({ JWT_SECRET: 'x'.repeat(32), AI_ENCRYPTION_KEY: 'k'.repeat(32) });
const base = '/workspaces/default';
const channel = `${base}/channels/web`;
let db: DatabaseAdapter;
let app: ReturnType<typeof createApp>;
let cookie: string;
let typeId: string;
let attribute: string;
let product: string;
let draft: string;
let variant: string;
let draftVariant: string;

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

const post = <T>(path: string, body: unknown) => json<T>(call('POST', path, body));

const runJobs = async (
  releaseJob = createReleaseJob(db),
  deliveryJob = createDeliveryJob(db, config),
  now = () => new Date()
) => {
  const server = createJobServer({
    db,
    definitions: [releaseJob, deliveryJob, createPublicationJob(db)],
    now,
    id: 'release-worker',
    name: 'Release worker',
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

const setName = (value: string) =>
  json(call('PUT', `${base}/entities/${product}/values/${attribute}/en/*/*`, { value }));

const createRelease = (ids?: string[]) =>
  post<Release>(`${channel}/releases`, {
    name: 'December',
    locale: 'en',
    selection: { entity_type_id: typeId, ...(ids ? { ids } : { filter: {} }) }
  });

type HistoryPage = { items: HistoryListItem[]; total: number; releases: HistoryRelease[] };

const historyOf = (id: string, query = '') =>
  json<HistoryPage>(call('GET', `${base}/entities/${id}/history${query}`));

const liveOf = async (id: string) =>
  (
    await json<{ channels: HistoryLiveChannel[] }>(
      call('GET', `${base}/entities/${id}/history-live`)
    )
  ).channels;

const latestVersion = async (id: string) => (await historyOf(id)).items[0]!.sequence;

const releaseOf = (id: string) => json<Release>(call('GET', `${channel}/releases/${id}`));

beforeEach(async () => {
  db = await createTestDatabase();
  const password = 'correct horse';
  await createAdminUser(db, argon2PasswordHasher, { username: 'admin', password });
  app = createApp({
    db,
    config,
    passwordHasher: argon2PasswordHasher,
    authProvider: createAuthProvider('local', { db, passwordHasher: argon2PasswordHasher }),
    tokenService: createJwtTokenService(config.jwt)
  });
  const session = await call('POST', '/auth/login', { username: 'admin', password });
  cookie = session.headers
    .getSetCookie()
    .map(value => value.split(';')[0])
    .join('; ');
  for (const code of ['en', 'sv']) {
    await post(`${base}/locales`, { code, label: code });
  }
  await post(channel.replace(/\/web$/, ''), {
    code: 'web',
    label: 'Web',
    locale_codes: ['en', 'sv'],
    syndication_level: 1
  });
  const group = await post<{ id: string }>(`${base}/attribute-groups`, {
    code: 'basic',
    label: 'Basic'
  });
  const createAttribute = (code: string, varies = false) =>
    post<{ id: string }>(`${base}/attributes`, {
      code,
      label: code,
      type: 'text',
      config: {},
      group_ids: [group.id],
      localizable: varies,
      scopable: varies
    });
  attribute = (await createAttribute('name', true)).id;
  const size = (await createAttribute('size')).id;
  const type = await post<{ id: string; default_family_id: string }>(`${base}/entity-types`, {
    code: 'product',
    label: 'Product',
    asset_roles: everyDefaultAssetRole(),
    base_group_ids: [group.id]
  });
  typeId = type.id;
  const definition = await post<{ id: string }>(
    `${base}/families/${type.default_family_id}/variant-definitions`,
    { code: 'sizes', label: 'Sizes', levels: [{ axes: [size], attributes: [] }] }
  );
  const createEntity = async (input: Record<string, unknown>) =>
    (await post<{ id: string }>(`${base}/entities`, { entity_type_id: typeId, ...input })).id;
  product = await createEntity({ status: 'active', variant_definition_id: definition.id });
  draft = await createEntity({ status: 'draft' });
  variant = await createEntity({
    status: 'active',
    parent_id: product,
    axis_values: { [size]: 'S' }
  });
  draftVariant = await createEntity({
    status: 'draft',
    parent_id: product,
    axis_values: { [size]: 'L' }
  });
  await setName('Before request');
});

afterEach(async () => {
  await db.core.close();
  cookie = '';
});

/** Makes the target as those from before what they follow was chosen, which take both. */
const undecided = async (created: Promise<DeliveryTarget>) => {
  const target = await created;
  const stored = (await db.deliveries.getTargetById(target.id))!;
  await db.deliveries.updateTarget({ ...stored, follows: null });
  return { ...target, follows: null };
};

it('captures when the job runs and sends the same rows after records and channel shaping change', async () => {
  const release = await createRelease([product, draft]);
  expect(release.status).toBe('queued');
  await setName('Before capture');
  await runJobs();
  expect(await releaseOf(release.id)).toMatchObject({
    status: 'ready',
    selected_products: 2,
    excluded_products: 1,
    records: 1,
    captured_at: expect.any(String)
  });
  expect(await json<Release[]>(call('GET', `${channel}/releases?status=ready&locale=sv`))).toEqual(
    []
  );

  const target = await undecided(
    post<DeliveryTarget>(`${channel}/deliveries`, {
      name: 'Download',
      method: 'file',
      locale: 'en'
    })
  );
  const delivery = `${channel}/deliveries/${target.id}`;
  const run = await post<DeliveryRun>(`${delivery}/run`, { release_id: release.id });
  expect(run.release_id).toBe(release.id);
  await setName('After capture');
  await json(call('PATCH', channel, { syndication_level: 0 }));
  await runJobs();

  const download = async (runId: string) =>
    json<{ entity_id: string; values: Record<string, unknown> }[]>(
      call('GET', `${delivery}/runs/${runId}/file`)
    );
  const frozen = await download(run.id);
  expect(frozen).toMatchObject([{ entity_id: variant, values: { [attribute]: 'Before capture' } }]);
  expect(frozen.map(row => row.entity_id)).not.toContain(draftVariant);

  const live = await post<DeliveryRun>(`${delivery}/run`, {});
  await runJobs();
  expect(await download(live.id)).toContainEqual(
    expect.objectContaining({ entity_id: product, values: { [attribute]: 'After capture' } })
  );

  const mismatched = await post<DeliveryTarget>(`${channel}/deliveries`, {
    name: 'Swedish',
    method: 'file',
    locale: 'sv',
    follows: 'releases'
  });
  expect(
    (await call('POST', `${channel}/deliveries/${mismatched.id}/run`, { release_id: release.id }))
      .status
  ).toBe(400);
});

it('captures the content of the catalog the channel is in', async () => {
  await post(`${base}/catalogs`, { code: 'retail', label: 'Retail' });
  await post(`${base}/entities/${product}/catalogs`, { catalog_code: 'retail' });
  await json(call('PATCH', channel, { catalog_code: 'retail' }));
  await json(
    call('PUT', `${base}/entities/${product}/values/${attribute}/en/retail/*`, { value: 'Retail' })
  );
  const release = await createRelease([product]);
  const target = await post<DeliveryTarget>(`${channel}/deliveries`, {
    name: 'Download',
    method: 'file',
    locale: 'en',
    follows: 'releases'
  });
  await runJobs();
  const delivery = `${channel}/deliveries/${target.id}`;
  const run = await post<DeliveryRun>(`${delivery}/run`, { release_id: release.id });
  await runJobs();
  expect(await json(call('GET', `${delivery}/runs/${run.id}/file`))).toMatchObject([
    { entity_id: variant, values: { [attribute]: 'Retail' } }
  ]);
});

it('resolves filter selections and reports a failed capture when no active rows are eligible', async () => {
  const filtered = await createRelease();
  await runJobs();
  expect(await releaseOf(filtered.id)).toMatchObject({
    status: 'ready',
    selected_products: 2,
    records: 1
  });
  const empty = await createRelease([draft]);
  await runJobs();
  expect(await releaseOf(empty.id)).toMatchObject({
    status: 'failed',
    captured_at: null,
    error: 'The selection has no active records that this channel exports'
  });
});

it('fails a queued release delivery when the target locale changes', async () => {
  const release = await createRelease([product]);
  await runJobs();
  const target = await post<DeliveryTarget>(`${channel}/deliveries`, {
    name: 'Download',
    method: 'file',
    locale: 'en',
    follows: 'releases'
  });
  const delivery = `${channel}/deliveries/${target.id}`;
  const run = await post<DeliveryRun>(`${delivery}/run`, { release_id: release.id });
  await json(call('PATCH', delivery, { locale: 'sv' }));
  await runJobs();
  expect(await json<DeliveryRun[]>(call('GET', `${delivery}/runs`))).toMatchObject([
    { id: run.id, status: 'failed', file_id: null, release_id: release.id }
  ]);
});

it('leaves no snapshot when the user cancels before the worker commits', async () => {
  const release = await createRelease([product]);
  const request = await db.releases.getRequest('default', release.id);
  const original = db.core.readSnapshot;
  db.core.readSnapshot = async work => {
    const result = await original(work);
    await db.jobs.requestCancel(request!.job_run_id!, new Date());
    return result;
  };
  await runJobs();
  expect(await releaseOf(release.id)).toMatchObject({ status: 'cancelled', captured_at: null });
});

it('does not expose release metadata or files to users limited to a locale', async () => {
  const release = await createRelease([product]);
  await runJobs();
  const target = await post<DeliveryTarget>(`${channel}/deliveries`, {
    name: 'Download',
    method: 'file',
    locale: 'en',
    follows: 'releases'
  });
  const delivery = `${channel}/deliveries/${target.id}`;
  const run = await post<DeliveryRun>(`${delivery}/run`, { release_id: release.id });
  await runJobs();

  const blockedTarget = await undecided(
    post<DeliveryTarget>(`${channel}/deliveries`, {
      name: 'Validated release',
      method: 'file',
      locale: 'en',
      validation_rules: [{ field: 'missing', required: true }]
    })
  );
  const blockedDelivery = `${channel}/deliveries/${blockedTarget.id}`;
  const blockedRun = await post<DeliveryRun>(`${blockedDelivery}/run`, { release_id: release.id });
  await runJobs();
  const blockedLive = await post<DeliveryRun>(`${blockedDelivery}/run`, {});
  await runJobs();
  const originalTarget = (await db.deliveries.getTargetById(blockedTarget.id))!;
  await db.deliveries.updateTarget({
    ...originalTarget,
    reach: [{ capabilities: ['data.view'], scope: { locales: ['en'] } }]
  });
  expect(await db.deliveries.getRun(blockedTarget.id, blockedRun.id)).toMatchObject({
    status: 'failed',
    rejected_records: 1
  });

  const adminCookie = cookie;
  const now = new Date();
  const user = await db.auth.createUser({
    id: 'release-viewer',
    username: 'release-viewer',
    email: null,
    display_name: 'Viewer',
    auth_provider: 'local',
    password_hash: await argon2PasswordHasher.hash('correct horse'),
    is_active: true,
    is_admin: false,
    created_at: now,
    updated_at: now
  });
  await db.core.transaction(tx =>
    tx.workspaces.setMemberGrants(
      'default',
      user.id,
      [{ role_id: 'viewer', catalogs: [], locales: ['en'], attribute_groups: [] }],
      now
    )
  );
  const session = await call('POST', '/auth/login', {
    username: 'release-viewer',
    password: 'correct horse'
  });
  cookie = session.headers
    .getSetCookie()
    .map(value => value.split(';')[0])
    .join('; ');
  expect((await call('GET', `${channel}/releases`)).status).toBe(403);
  expect((await call('GET', `${channel}/releases/${release.id}`)).status).toBe(403);
  expect((await historyOf(product)).releases).toEqual([]);
  expect(await liveOf(product)).toEqual([]);
  expect(await json<DeliveryRun[]>(call('GET', `${delivery}/runs`))).toMatchObject([
    { id: run.id, release_id: null, can_download: false }
  ]);
  expect((await call('GET', `${delivery}/runs/${run.id}/file`)).status).toBe(403);

  expect(await json<DeliveryRun[]>(call('GET', `${blockedDelivery}/runs`))).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ id: blockedRun.id, rejected_records: null, release_id: null }),
      expect.objectContaining({ id: blockedLive.id, rejected_records: null, release_id: null })
    ])
  );
  expect((await call('GET', `${blockedDelivery}/runs/${blockedRun.id}/rejections`)).status).toBe(
    403
  );
  expect((await call('GET', `${blockedDelivery}/runs/${blockedLive.id}/rejections`)).status).toBe(
    403
  );

  cookie = adminCookie;
  const pending = await post<DeliveryRun>(`${delivery}/run`, { release_id: release.id });
  const queuedTarget = (await db.deliveries.getTargetById(target.id))!;
  await db.deliveries.updateTarget({ ...queuedTarget, owner_user_id: user.id });
  await runJobs();
  expect(await db.deliveries.getRun(target.id, pending.id)).toMatchObject({
    status: 'failed',
    file_id: null,
    error: 'The delivery owner no longer has workspace-wide record access'
  });
});

it('holds back invalid live variants and validates frozen release values', async () => {
  await json(
    call('PATCH', channel, {
      attribute_mappings: [{ attribute_id: attribute, target_field: 'title' }]
    })
  );
  const release = await createRelease([product]);
  await runJobs();
  await setName('After capture');
  const validation_rules = [
    {
      field: 'title',
      required: true,
      type: 'string',
      max_length: 13,
      allowed_values: ['After capture']
    }
  ];
  const target = await undecided(
    post<DeliveryTarget>(`${channel}/deliveries`, {
      name: 'Validated',
      method: 'file',
      locale: 'en',
      validation_rules
    })
  );
  const delivery = `${channel}/deliveries/${target.id}`;
  expect(target.validation_rules).toEqual(validation_rules);
  expect(await json(call('PATCH', delivery, { name: 'Validated file' }))).toMatchObject({
    validation_rules
  });
  expect(
    (
      await call('PATCH', delivery, {
        validation_rules: [...validation_rules, ...validation_rules]
      })
    ).status
  ).toBe(400);
  const frozen = await post<DeliveryRun>(`${delivery}/run`, { release_id: release.id });
  await runJobs();
  expect(await db.deliveries.getRun(target.id, frozen.id)).toMatchObject({
    status: 'failed',
    records: 0,
    rejected_records: 1,
    file_id: null
  });
  const frozenReport = `${delivery}/runs/${frozen.id}/rejections`;
  expect(await json(call('GET', `${frozenReport}?limit=1`))).toEqual({
    items: [{ entity_id: variant, field: 'title', reason: { code: 'max_length', limit: 13 } }],
    next_offset: 1
  });
  expect(await json(call('GET', `${frozenReport}?limit=1&offset=1`))).toEqual({
    items: [{ entity_id: variant, field: 'title', reason: { code: 'allowed_values' } }],
    next_offset: null
  });

  const live = await post<DeliveryRun>(`${delivery}/run`, {});
  await runJobs();
  expect(await db.deliveries.getRun(target.id, live.id)).toMatchObject({
    status: 'succeeded',
    records: 2,
    rejected_records: 1
  });
  expect(await json(call('GET', `${delivery}/runs/${live.id}/file`))).toEqual([
    expect.objectContaining({
      entity_id: expect.any(String),
      values: expect.objectContaining({ title: 'After capture' })
    }),
    expect.objectContaining({
      entity_id: expect.any(String),
      values: expect.objectContaining({ title: 'After capture' })
    })
  ]);
  expect(await json(call('GET', `${delivery}/runs/${live.id}/rejections`))).toEqual({
    items: [{ entity_id: draft, field: 'title', reason: { code: 'required' } }],
    next_offset: null
  });
  expect(await json(call('PATCH', delivery, { validation_rules: [] }))).toMatchObject({
    validation_rules: []
  });
});

it('replaces the first attempt report when a scheduled delivery retries', async () => {
  const target = await post<DeliveryTarget>(`${channel}/deliveries`, {
    name: 'Scheduled webhook',
    method: 'http',
    config: { url: 'https://example.com/receive' },
    secret: 'delivery-signing-secret',
    locale: 'en',
    recurrence: { type: 'interval', minutes: 5 },
    validation_rules: [{ field: attribute, required: true }]
  });
  const delivery = `${channel}/deliveries/${target.id}`;
  const schedule = await db.jobs.getScheduleByName(`delivery:${target.id}`);
  const start = schedule!.next_occurrence_at;
  const sent: string[][] = [];
  const job = createDeliveryJob(db, config, {
    ...defaultSenders,
    http: async ({ file }) => {
      const rows = JSON.parse(file.bytes.toString()) as { entity_id: string }[];
      sent.push(rows.map(row => row.entity_id));
      if (sent.length === 1) throw new Error('Try again');
    }
  });
  await runJobs(createReleaseJob(db), job, () => start);
  const [first] = await json<DeliveryRun[]>(call('GET', `${delivery}/runs`));
  expect(first).toMatchObject({ trigger: 'schedule', status: 'queued' });
  expect(sent[0]).not.toContain(draft);

  await json(
    call('PUT', `${base}/entities/${draft}/values/${attribute}/en/*/*`, { value: 'Now valid' })
  );
  await runJobs(createReleaseJob(db), job, () => new Date(start.getTime() + 61_000));
  expect(sent[1]).toContain(draft);
  expect(await db.deliveries.getRun(target.id, first!.id)).toMatchObject({
    status: 'succeeded',
    records: 3,
    rejected_records: 0
  });
  expect(await db.deliveries.listRejections(first!.id, 10, 0)).toEqual([]);
});

it('reuses committed output when a worker retries after capture', async () => {
  const release = await createRelease([product]);
  const request = await db.releases.getRequest('default', release.id);
  const original = createReleaseJob(db);
  await runJobs({
    ...original,
    handler: async context => {
      await original.handler(context);
      throw new PermanentJobError('The worker stopped before settling the capture');
    }
  });
  const captured = await releaseOf(release.id);
  expect(captured.status).toBe('ready');
  const snapshot = await db.releases.readSnapshot('default', 'web', 'en', release.id);
  await setName('Change before retry');
  expect(await db.jobs.resumeRun(request!.job_run_id!, new Date())).toBe(true);
  await runJobs();
  expect(await releaseOf(release.id)).toEqual(captured);
  expect(await db.releases.readSnapshot('default', 'web', 'en', release.id)).toBe(snapshot);
});

const fileTarget = (name: string, rules: unknown[] = []) =>
  post<DeliveryTarget>(`${channel}/deliveries`, {
    name,
    method: 'file',
    locale: 'en',
    follows: 'releases',
    validation_rules: rules
  });

const planRelease = (
  targets: string[],
  timing: NonNullable<Release['publication']>['options']['timing']
) =>
  post<Release>(`${channel}/releases`, {
    name: 'Planned catalog',
    locale: 'en',
    selection: { entity_type_id: typeId, ids: [product, draft] },
    publication: { timing, targets }
  });

const confirmRelease = (release: Release) =>
  post<Release>(`${channel}/releases/${release.id}/confirm`, {
    revision: release.publication!.revision
  });

it('checks products by target, refreshes a changed snapshot and delivers only eligible rows', async () => {
  const ordinary = await fileTarget('Ordinary');
  const strict = await fileTarget('Strict', [{ field: 'unknown', required: true }]);
  const release = await planRelease([ordinary.id, strict.id], { mode: 'now' });
  await runJobs();
  const checked = await releaseOf(release.id);
  expect(checked.publication?.state).toBe('checked');
  expect(checked.publication?.targets).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ id: ordinary.id, records: 1 }),
      expect.objectContaining({ id: strict.id, records: 0 })
    ])
  );
  const report = await json<{ total: number; issues: unknown[] }>(
    call('GET', `${channel}/releases/${release.id}/precheck`)
  );
  expect(report.issues).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ product_id: draft, reason: { kind: 'ineligible' } }),
      expect.objectContaining({
        product_id: product,
        target_id: strict.id,
        reason: expect.objectContaining({ kind: 'validation' })
      })
    ])
  );
  await setName('Changed after check');
  await confirmRelease(checked);
  await runJobs();
  const refreshed = await releaseOf(release.id);
  expect(refreshed.publication?.state).toBe('checked');
  expect(refreshed.captured_at).toBeNull();

  await confirmRelease(refreshed);
  const ahead = () => new Date(Date.now() + 10_000);
  for (let count = 0; count < 4; count++) await runJobs(undefined, undefined, ahead);
  const published = await releaseOf(release.id);
  expect(published.publication?.state).toBe('partial');
  expect(published.publication?.published_at).toBeTruthy();
  expect(await db.deliveries.listRuns(ordinary.id, 10)).toMatchObject([
    { records: 1, status: 'succeeded' }
  ]);
  expect(await db.deliveries.listRuns(strict.id, 10)).toEqual([]);
  const comparison = await json<{ total: number }>(
    call('GET', `${channel}/releases/${release.id}/comparison`)
  );
  expect(comparison.total).toBe(1);

  await setName('Change for the second release');
  const next = await planRelease([ordinary.id], { mode: 'now' });
  await runJobs();
  await confirmRelease(await releaseOf(next.id));
  await runJobs();
  const diff = await json<{ previous_release_id: string; rows: unknown[] }>(
    call('GET', `${channel}/releases/${next.id}/comparison`)
  );
  expect(diff.previous_release_id).toBe(release.id);
  expect(diff.rows).toMatchObject([{ kind: 'changed', entity_id: variant }]);
});

it('freezes a scheduled release and enforces a different approver and the legacy send gate', async () => {
  const target = await fileTarget('Controlled file');
  const lateTarget = await fileTarget('Late sign-off file');
  const at = new Date(Date.now() + 3_600_000).toISOString();
  const role = await post<{ id: string }>(`${base}/roles`, {
    label: 'Release approver',
    capabilities: ['workspace.view', 'data.view', 'data.approve']
  });
  await json(
    call('PUT', `${base}/release-policy`, { policy: { role_id: role.id, above_products: null } })
  );
  const release = await planRelease([target.id], { mode: 'scheduled', at });
  await runJobs();
  await confirmRelease(await releaseOf(release.id));
  await runJobs();
  const captured = await releaseOf(release.id);
  expect(captured.publication?.state).toBe('waiting_approval');
  expect(captured.captured_at).toBeTruthy();
  const snapshot = await db.releases.readSnapshot('default', 'web', 'en', release.id);
  await setName('Changed after confirmation');
  expect(await db.releases.readSnapshot('default', 'web', 'en', release.id)).toBe(snapshot);
  const approvePath = `${channel}/releases/${release.id}/approve`;
  expect(
    (await call('POST', approvePath, { revision: captured.publication!.revision })).status
  ).toBe(403);
  const legacy = await createRelease([product]);
  await runJobs();
  expect(
    (await call('POST', `${channel}/deliveries/${target.id}/run`, { release_id: legacy.id })).status
  ).toBe(400);

  const lateRelease = await planRelease([lateTarget.id], { mode: 'scheduled', at });
  await runJobs();
  await confirmRelease(await releaseOf(lateRelease.id));
  await runJobs();
  const late = await releaseOf(lateRelease.id);
  expect(late.publication?.state).toBe('waiting_approval');

  const now = new Date();
  const approver = await db.auth.createUser({
    id: 'release-approver',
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
  const login = await call('POST', '/auth/login', {
    username: 'approver',
    password: 'correct horse'
  });
  cookie = login.headers
    .getSetCookie()
    .map(value => value.split(';')[0])
    .join('; ');
  const approved = await post<Release>(approvePath, { revision: captured.publication!.revision });
  expect(approved.publication).toMatchObject({ state: 'scheduled', approved_by: approver.id });
  await runJobs();
  expect(await db.deliveries.listRuns(target.id, 10)).toEqual([]);

  vi.useFakeTimers({ toFake: ['Date'] });
  try {
    vi.setSystemTime(new Date(Date.parse(at) + 60_000));
    await runJobs();
    await runJobs();
    expect(await db.deliveries.listRuns(target.id, 10)).toMatchObject([{ status: 'succeeded' }]);
    expect(await db.deliveries.listRuns(lateTarget.id, 10)).toEqual([]);

    const lateLogin = await call('POST', '/auth/login', {
      username: 'approver',
      password: 'correct horse'
    });
    cookie = lateLogin.headers
      .getSetCookie()
      .map(value => value.split(';')[0])
      .join('; ');
    await post<Release>(`${channel}/releases/${late.id}/approve`, {
      revision: late.publication!.revision
    });
    await runJobs();
    await runJobs();
    expect(await db.deliveries.listRuns(lateTarget.id, 10)).toMatchObject([
      { status: 'succeeded' }
    ]);
    expect((await releaseOf(late.id)).publication?.published_at).toBe(new Date().toISOString());
  } finally {
    vi.useRealTimers();
  }
});

it('waits for relevant submitted reviews and captures when they finish', async () => {
  const target = await fileTarget('Reviewed file');
  const submit = async (locale: string) => {
    const review = await post<{ id: string }>(`${base}/change-requests`, {
      entity_id: product,
      title: `Review ${locale}`,
      items: [{ attribute_id: attribute, locale, channel: '*', value: 'Proposed name' }]
    });
    await post(`${base}/change-requests/${review.id}/submit`, {});
    return review.id;
  };
  const relevant = await submit('en');
  await submit('sv');
  const release = await planRelease([target.id], { mode: 'after_reviews' });
  await runJobs();
  await confirmRelease(await releaseOf(release.id));
  await runJobs();
  const waiting = await releaseOf(release.id);
  expect(waiting.publication).toMatchObject({ state: 'waiting_reviews', pending_reviews: 1 });
  expect(waiting.captured_at).toBeNull();

  // Its records are settled, but others can still be chosen
  await post(`${channel}/releases/${release.id}/precheck`, {
    revision: waiting.publication!.revision,
    options: waiting.publication!.options,
    selection: {
      entity_type_id: typeId,
      record_filter: {
        match: 'all',
        conditions: [{ field: 'status', op: 'any_of', values: ['active'] }]
      }
    }
  });
  await runJobs();
  const rechecked = await releaseOf(release.id);
  expect(rechecked.publication?.state).toBe('checked');
  await confirmRelease(rechecked);
  await runJobs();
  expect((await releaseOf(release.id)).publication?.state).toBe('waiting_reviews');

  await post(`${base}/change-requests/${relevant}/withdraw`, {});
  await setName('Ready after review');
  const ahead = () => new Date(Date.now() + 40_000);
  for (let count = 0; count < 6; count++) await runJobs(undefined, undefined, ahead);
  const published = await releaseOf(release.id);
  expect(published.publication?.state).toBe('published');
  expect(await db.releases.readSnapshot('default', 'web', 'en', release.id)).toContain(
    'Ready after review'
  );
});

it('holds a changed destination after capture and still delivers to the unchanged target', async () => {
  const ordinary = await fileTarget('Ordinary');
  const changed = await fileTarget('Changing');
  const release = await planRelease([ordinary.id, changed.id], { mode: 'now' });
  await runJobs();
  await confirmRelease(await releaseOf(release.id));
  await runJobs();
  expect((await releaseOf(release.id)).publication?.state).toBe('scheduled');
  await json(call('PATCH', `${channel}/deliveries/${changed.id}`, { format: 'csv' }));

  const ahead = () => new Date(Date.now() + 10_000);
  for (let count = 0; count < 4; count++) await runJobs(undefined, undefined, ahead);
  expect((await releaseOf(release.id)).publication).toMatchObject({
    state: 'partial',
    targets: expect.arrayContaining([
      expect.objectContaining({ id: ordinary.id, status: 'succeeded' }),
      expect.objectContaining({ id: changed.id, status: 'failed' })
    ])
  });
  expect(await db.deliveries.listRuns(changed.id, 10)).toEqual([]);
  expect(await db.deliveries.listRuns(ordinary.id, 10)).toHaveLength(1);
});

const rollbackTarget = (name: string, rollback: 'track' | 'empty', format = 'json') =>
  post<DeliveryTarget>(`${channel}/deliveries`, {
    name,
    method: 'file',
    locale: 'en',
    follows: 'releases',
    rollback,
    format
  });

const publishForRollback = async (target: DeliveryTarget) => {
  const release = await createRelease([product, draft]);
  await runJobs();
  await post<DeliveryRun>(`${channel}/deliveries/${target.id}/run`, { release_id: release.id });
  await runJobs();
  return release;
};

it('restores a delivered variant from frozen history, reuses the rollback request and notifies watchers once', async () => {
  const target = await rollbackTarget('Tracked file', 'track');
  await json(call('PUT', `${channel}/releases/channel-watch/subscription`, { watching: true }));
  await publishForRollback(target);
  await setName('Wrong release value');
  const source = await publishForRollback(target);
  await setName('Unpublished edit');
  const path = `${channel}/releases/${source.id}/rollback`;
  const selection = { target_ids: [target.id], product_ids: [product] };
  const preview = await post<RollbackPreview>(`${path}/preview`, { selection });
  expect(preview.blockers).toBe(0);
  expect(preview.rows).toMatchObject([
    {
      target_id: target.id,
      operation: {
        product_id: product,
        entity_id: variant,
        operation: 'restore',
        values: { [attribute]: 'Before request' }
      }
    }
  ]);

  const input = {
    selection,
    fingerprint: preview.fingerprint,
    request_key: crypto.randomUUID(),
    reason: 'Wrong value'
  };
  const rollback = await post<Release>(path, input);
  expect((await post<Release>(path, input)).id).toBe(rollback.id);
  const ahead = () => new Date(Date.now() + 10_000);
  for (let index = 0; index < 3; index++) await runJobs(undefined, undefined, ahead);

  // It is the version of the first release that is live again
  const [rolledBack, wrong, original] = (await historyOf(product)).releases;
  expect(rolledBack).toMatchObject({ id: rollback.id, rollback: true });
  expect(wrong).toMatchObject({ id: source.id, rollback: false });
  expect(original!.version).toBeLessThan(wrong!.version!);
  expect(rolledBack!.version).toBe(original!.version);
  expect(await liveOf(product)).toMatchObject([
    { state: 'release', release: { id: rollback.id }, version: original!.version }
  ]);

  const result = await releaseOf(rollback.id);
  expect(result).toMatchObject({
    rollback: { source_id: source.id, reason: 'Wrong value' },
    publication: { state: 'published' }
  });
  const run = result.publication!.targets[0]!.run_id;
  const file = await json(call('GET', `${channel}/deliveries/${target.id}/runs/${run}/file`));
  expect(file).toMatchObject({
    version: 1,
    release_id: rollback.id,
    delivery_id: run,
    operations: [
      { operation: 'restore', entity_id: variant, values: { [attribute]: 'Before request' } }
    ]
  });
  const snapshot = await db.releases.readSnapshot('default', 'web', 'en', source.id);
  expect(JSON.parse(snapshot!)).toMatchObject([{ values: { [attribute]: 'Wrong release value' } }]);
  expect(await db.values.listCandidates('default', [product])).toContainEqual(
    expect.objectContaining({ attribute_id: attribute, value: 'Unpublished edit' })
  );

  const inbox = await json<{ items: unknown[] }>(call('GET', `${base}/notifications`));
  expect(inbox.items).toMatchObject([
    { kind: 'release.rollback', release_id: rollback.id, release_channel: 'web' }
  ]);
  const old = await post<RollbackPreview>(`${path}/preview`, { selection });
  expect(old.rows).toMatchObject([{ blocker: 'newer_delivery' }]);
});

it('sends a removal-only CSV for a known-empty destination and rejects a preview after a live send', async () => {
  const target = await undecided(rollbackTarget('Tracked CSV', 'empty', 'csv'));
  const first = await publishForRollback(target);
  const path = `${channel}/releases/${first.id}/rollback`;
  const preview = await post<RollbackPreview>(`${path}/preview`, { selection: {} });
  expect(preview.rows).toMatchObject([
    { operation: { operation: 'unpublish', entity_id: variant } }
  ]);
  const rollback = await post<Release>(path, {
    selection: {},
    fingerprint: preview.fingerprint,
    request_key: crypto.randomUUID(),
    reason: 'Withdraw product'
  });
  const ahead = () => new Date(Date.now() + 10_000);
  for (let index = 0; index < 3; index++) await runJobs(undefined, undefined, ahead);
  const run = (await releaseOf(rollback.id)).publication!.targets[0]!.run_id;
  const file = await call('GET', `${channel}/deliveries/${target.id}/runs/${run}/file`);
  expect(file.status).toBe(200);
  expect(await file.text()).toContain(`unpublish,${variant},,`);
  expect(await liveOf(product)).toMatchObject([{ state: 'removed', release: null }]);

  const newer = await publishForRollback(target);
  const newerPath = `${channel}/releases/${newer.id}/rollback`;
  const before = await post<RollbackPreview>(`${newerPath}/preview`, { selection: {} });
  await post<DeliveryRun>(`${channel}/deliveries/${target.id}/run`, {});
  await runJobs();
  const after = await post<RollbackPreview>(`${newerPath}/preview`, { selection: {} });
  expect(after.rows).toMatchObject([{ blocker: 'history_unavailable' }]);
  expect(
    (
      await call('POST', newerPath, {
        selection: {},
        fingerprint: before.fingerprint,
        request_key: crypto.randomUUID(),
        reason: 'Stale'
      })
    ).status
  ).toBe(409);
});

it('requires sign-off and affects only targets whose reviewed destination still matches', async () => {
  const ordinary = await rollbackTarget('Stable target', 'empty');
  const changed = await rollbackTarget('Changing target', 'empty');
  const source = await createRelease([product]);
  await runJobs();
  for (const target of [ordinary, changed]) {
    await post<DeliveryRun>(`${channel}/deliveries/${target.id}/run`, { release_id: source.id });
    await runJobs();
  }

  const role = await post<{ id: string }>(`${base}/roles`, {
    label: 'Rollback approver',
    capabilities: ['workspace.view', 'data.view', 'data.approve']
  });
  await json(
    call('PUT', `${base}/release-policy`, { policy: { role_id: role.id, above_products: null } })
  );
  const path = `${channel}/releases/${source.id}/rollback`;
  const report = await post<RollbackPreview>(`${path}/preview`, { selection: {} });
  expect(report.targets).toHaveLength(2);
  const rollback = await post<Release>(path, {
    selection: {},
    fingerprint: report.fingerprint,
    request_key: crypto.randomUUID(),
    reason: 'Reviewed correction'
  });
  expect(rollback.publication?.state).toBe('waiting_approval');
  const approve = `${channel}/releases/${rollback.id}/approve`;
  expect((await call('POST', approve, { revision: rollback.publication!.revision })).status).toBe(
    403
  );
  await json(call('PATCH', `${channel}/deliveries/${changed.id}`, { enabled: false }));

  const now = new Date();
  const approver = await db.auth.createUser({
    id: 'rollback-approver',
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
  const login = await call('POST', '/auth/login', {
    username: 'approver',
    password: 'correct horse'
  });
  cookie = login.headers
    .getSetCookie()
    .map(value => value.split(';')[0])
    .join('; ');
  await post<Release>(approve, { revision: rollback.publication!.revision });
  const ahead = () => new Date(Date.now() + 10_000);
  for (let index = 0; index < 3; index++) await runJobs(undefined, undefined, ahead);

  const result = await releaseOf(rollback.id);
  expect(result.publication?.state).toBe('partial');
  expect(result.publication?.targets).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ id: ordinary.id, status: 'succeeded' }),
      expect.objectContaining({ id: changed.id, status: 'failed', run_id: null })
    ])
  );
});

it('delivers the columns of an output template and clears it again', async () => {
  const output_template = [
    { name: 'product.name', source: { type: 'field', field: attribute } },
    { name: 'sku', source: { type: 'entity_id' } }
  ];
  const target = await post<DeliveryTarget>(`${channel}/deliveries`, {
    name: 'Templated',
    method: 'file',
    locale: 'en',
    output_template
  });
  const delivery = `${channel}/deliveries/${target.id}`;
  expect(target.output_template).toEqual(output_template);
  expect(await json(call('PATCH', delivery, { name: 'Renamed' }))).toMatchObject({
    output_template
  });
  const clashing = [...output_template, { name: 'product', source: { type: 'level' } }];
  expect((await call('PATCH', delivery, { output_template: clashing })).status).toBe(400);
  // Dots are only a path in JSON, so CSV takes these names until the format changes back
  await json(call('PATCH', delivery, { format: 'csv', output_template: clashing }));
  expect((await call('PATCH', delivery, { format: 'json' })).status).toBe(400);
  await json(call('PATCH', delivery, { format: 'json', output_template }));

  const version = async () => targetVersion((await db.deliveries.getTargetById(target.id))!);
  const templated = await version();
  const run = await post<DeliveryRun>(`${delivery}/run`, {});
  await runJobs();
  expect(await json(call('GET', `${delivery}/runs/${run.id}/file`))).toContainEqual({
    product: { name: 'Before request' },
    sku: variant
  });

  expect(await json(call('PATCH', delivery, { output_template: null }))).toMatchObject({
    output_template: null
  });
  expect(await version()).not.toBe(templated);
});

it('delivers and releases a shopping feed with image links, variant groups and its rules', async () => {
  const createAttribute = async (code: string) =>
    (
      await post<{ id: string }>(`${base}/attributes`, {
        code,
        label: code,
        type: 'text',
        config: {}
      })
    ).id;
  const assetId = randomUUID();
  const at = new Date();
  await db.assets.createAsset({
    id: assetId,
    workspace_id: 'default',
    kind: 'image',
    name: 'chair.jpg',
    content_type: 'image/jpeg',
    size: 10,
    sha256: 'a'.repeat(64),
    file_key: randomUUID(),
    width: 800,
    height: 800,
    duration_ms: null,
    has_thumbnail: false,
    tags: [],
    source: 'uploaded',
    licence: 'unknown',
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
  const rendition = {
    code: 'feed',
    format: 'jpg' as const,
    max_width: 800,
    max_height: 800,
    fit: 'inside' as const,
    quality: 80
  };
  await json(
    call('PUT', `${channel}/assets`, {
      renditions: [rendition],
      video: 'file',
      document: 'file',
      rules: [],
      public_images: true
    })
  );
  const fileKey = randomUUID();
  await db.assetDelivery.upsertRendition({
    workspace_id: 'default',
    asset_id: assetId,
    channel_code: 'web',
    rendition_code: 'feed',
    file_key: fileKey,
    content_type: 'image/jpeg',
    width: 800,
    height: 800,
    size: 10,
    source_sha256: 'a'.repeat(64),
    spec: renditionSpec(rendition),
    created_at: at
  });
  await post(`${base}/entities/${product}/assets`, { asset_id: assetId, role: 'main' });

  await createAttribute('unused');
  const column = (name: string, value: string) => ({ name, source: { type: 'text', value } });
  const output_template = [
    { name: 'title', source: { type: 'field', field: attribute } },
    column('description', 'A chair'),
    column('link', 'https://shop.example/chair'),
    column('availability', 'in_stock'),
    column('price', '10.00 SEK')
  ];
  const body = { name: 'Google', method: 'file', format: 'google_xml', locale: 'en' };
  expect(
    (
      await call('POST', `${channel}/deliveries`, {
        ...body,
        output_template: [column('colour', 'red')]
      })
    ).status
  ).toBe(400);
  expect((await call('POST', `${channel}/deliveries`, { ...body, rollback: 'track' })).status).toBe(
    400
  );
  const target = await undecided(
    post<DeliveryTarget>(`${channel}/deliveries`, { ...body, output_template })
  );
  const delivery = `${channel}/deliveries/${target.id}`;
  const deliveryJob = createDeliveryJob(db, { ...config, publicAppUrl: 'https://pim.example' });

  const release = await createRelease([product]);
  await runJobs();
  const live = await post<DeliveryRun>(`${delivery}/run`, {});
  await runJobs(undefined, deliveryJob);
  const download = async (runId: string) =>
    (await call('GET', `${delivery}/runs/${runId}/file`)).text();
  const xml = await download(live.id);
  expect(xml).toContain(`<g:id>${variant}</g:id>`);
  expect(xml).toContain(`<g:item_group_id>${product}</g:item_group_id>`);
  expect(xml).toContain('<g:title>Before request</g:title>');
  expect(xml).toContain(
    `<g:image_link>https://pim.example/api/public/images/default/${fileKey}.jpg</g:image_link>`
  );

  // The release froze the image and the group, so it sends them after the channel changed
  await json(
    call('PUT', `${channel}/assets`, { renditions: [], video: 'file', document: 'file', rules: [] })
  );
  const frozen = await post<DeliveryRun>(`${delivery}/run`, { release_id: release.id });
  await runJobs(undefined, deliveryJob);
  expect(await download(frozen.id)).toContain(`${fileKey}.jpg</g:image_link>`);

  // Without images, the feed takes nothing
  const refused = await post<DeliveryRun>(`${delivery}/run`, {});
  await runJobs(undefined, deliveryJob);
  const rejections = await json<{ items: { field: string }[] }>(
    call('GET', `${delivery}/runs/${refused.id}/rejections`)
  );
  expect(rejections.items.map(item => item.field)).toContain('image_link');
});

it('shows in the history of a record which version was released and is live', async () => {
  const other = await post<{ code: string }>(`${base}/channels`, { code: 'app', label: 'App' });
  await post(`${base}/catalogs`, { code: 'retail', label: 'Retail' });
  await post(`${base}/channels`, { code: 'shop', label: 'Shop', catalog_code: 'retail' });
  const none = { state: 'none', release: null, version: null };
  // Shop has a catalog the product is not in
  expect(await liveOf(product)).toEqual([
    { channel: other.code, label: 'App', ...none },
    { channel: 'web', label: 'Web', ...none }
  ]);
  // App exports products only, not their variants
  expect(await liveOf(variant)).toEqual([{ channel: 'web', label: 'Web', ...none }]);

  const target = await undecided(
    post<DeliveryTarget>(`${channel}/deliveries`, {
      name: 'Download',
      method: 'file',
      locale: 'en'
    })
  );
  const captured = await latestVersion(product);
  const release = await createRelease([product]);
  await runJobs();
  await setName('After capture');
  expect((await historyOf(product)).releases).toEqual([]);
  await post<DeliveryRun>(`${channel}/deliveries/${target.id}/run`, { release_id: release.id });
  await runJobs();

  // The release holds the variant only, which is part of the product
  const marker = {
    id: release.id,
    name: 'December',
    channel: 'web',
    locale: 'en',
    published_at: (await releaseOf(release.id)).published_at,
    version: captured,
    rollback: false
  };
  const live = {
    channel: 'web',
    label: 'Web',
    state: 'release',
    release: { id: release.id, name: 'December' },
    version: captured
  };
  expect((await historyOf(product)).releases).toEqual([marker]);
  expect(await liveOf(product)).toContainEqual(live);
  const variantVersion = await latestVersion(variant);
  expect((await historyOf(variant)).releases).toEqual([{ ...marker, version: variantVersion }]);
  expect(await liveOf(variant)).toEqual([{ ...live, version: variantVersion }]);
  expect((await historyOf(draftVariant)).releases).toEqual([]);

  // A release is not a change that a filter can match
  const filtered = await historyOf(product, '?source=person');
  expect(filtered.items).not.toEqual([]);
  expect(filtered.releases).toEqual([]);

  // Each release is on one page only
  await setName('After publication');
  const pages = [];
  for (let offset = 0; offset <= (await historyOf(product)).total; offset++) {
    pages.push((await historyOf(product, `?limit=1&offset=${offset}`)).releases.length);
  }
  expect(pages.slice(0, 3)).toEqual([0, 1, 0]);
  expect(pages.reduce((sum, count) => sum + count)).toBe(1);

  // Which release a target holds is known after its delivery run is gone
  await db.deliveries.deleteRunsBefore(new Date(Date.now() + 60_000));
  expect(await liveOf(product)).toContainEqual(live);

  const delivered = await latestVersion(product);
  await post<DeliveryRun>(`${channel}/deliveries/${target.id}/run`, {});
  await runJobs();
  expect(await liveOf(product)).toContainEqual({
    ...none,
    state: 'delivery',
    channel: 'web',
    label: 'Web',
    version: delivered
  });
  expect((await historyOf(product)).releases).toEqual([marker]);
});

it('shows in the history of a record which version was delivered', async () => {
  const createTarget = (name: string) =>
    post<DeliveryTarget>(`${channel}/deliveries`, { name, method: 'file', locale: 'en' });
  const deliver = async (target: DeliveryTarget) => {
    await post<DeliveryRun>(`${channel}/deliveries/${target.id}/run`, {});
    await runJobs();
  };
  const live = (version: number | null) => ({
    channel: 'web',
    label: 'Web',
    state: 'delivery',
    release: null,
    version
  });
  const first = await createTarget('First');
  const second = await createTarget('Second');
  const before = await latestVersion(product);
  await deliver(first);
  await deliver(second);
  expect(await liveOf(product)).toEqual([live(before)]);

  // An edit is not live until it is delivered, and runs are deleted after a while
  await setName('After delivery');
  const after = await latestVersion(product);
  expect(after).toBeGreaterThan(before);
  await db.deliveries.deleteRunsBefore(new Date(Date.now() + 60_000));
  expect(await liveOf(product)).toEqual([live(before)]);

  await deliver(second);
  expect(await liveOf(product)).toEqual([live(before), live(after)]);
  // The variant itself did not change
  expect(await liveOf(variant)).toEqual([live(await latestVersion(variant))]);

  // As from before deliveries stored their position
  for (const target of [first, second]) {
    const listed = await db.listings.listed(target.id);
    await db.listings.record(
      'default',
      target.id,
      listed.map(listing => ({ ...listing, history_sequence: null })),
      'old',
      null,
      new Date()
    );
  }
  expect(await liveOf(product)).toEqual([live(null)]);
});

const criteriaOf = (id: string, query = '') =>
  json<ReleaseCriteria>(call('GET', `${channel}/releases/${id}/criteria${query}`));

const releaseMatching = (criteria: Record<string, unknown>, more: Record<string, unknown> = {}) =>
  post<Release>(`${channel}/releases`, {
    name: 'Matching',
    locale: 'en',
    selection: { entity_type_id: typeId, ...criteria },
    ...more
  });

const saveView = (query: Record<string, unknown>) =>
  post<{ id: string }>(`${base}/saved-views`, {
    name: 'Ready soon',
    entity_type_id: typeId,
    query
  });

const viewPath = (id: string) => `${base}/saved-views/${id}`;

/** Requires a name on the products of the channel. */
const requireNames = () =>
  json(
    call('PUT', `${base}/entity-types/${typeId}/requirements`, {
      requirements: [{ attribute_id: attribute, channel: 'web', required: true }]
    })
  );

it('finds the records of its criteria when the job runs and keeps the criteria', async () => {
  const filter = { status: 'active' };
  const release = await releaseMatching({ filter });
  expect(await criteriaOf(release.id)).toMatchObject({
    kind: 'search',
    filter,
    view: null,
    frozen: false,
    counts: null
  });
  await json(call('PATCH', `${base}/entities/${draft}`, { status: 'active' }));
  await runJobs();
  expect(await releaseOf(release.id)).toMatchObject({ status: 'ready', selected_products: 2 });
  expect(await criteriaOf(release.id)).toMatchObject({
    filter,
    frozen: true,
    counts: { matched: 2, not_ready: 0 }
  });
});

it('follows a saved view until the records are captured', async () => {
  const view = await saveView({ status: 'draft' });
  const release = await releaseMatching({ view_id: view.id });
  await json(call('PATCH', viewPath(view.id), { query: { status: 'active' } }));
  await runJobs();
  expect(await releaseOf(release.id)).toMatchObject({ status: 'ready', selected_products: 1 });
  await json(call('PATCH', viewPath(view.id), { query: {}, name: 'Renamed' }));
  const used = {
    filter: { status: 'active' },
    view: { id: view.id, name: 'Ready soon' },
    frozen: true
  };
  expect(await criteriaOf(release.id)).toMatchObject(used);
  await json(call('DELETE', viewPath(view.id)));
  expect(await criteriaOf(release.id)).toMatchObject(used);
});

it('says why criteria cannot be used, and checks again once they can', async () => {
  const target = await fileTarget('Ordinary');
  const publication = { timing: { mode: 'now' }, targets: [target.id] };
  const view = await saveView({ status: 'active' });
  const gone = await releaseMatching({ view_id: view.id }, { publication });
  const empty = await releaseMatching({ filter: { status: 'archived' } }, { publication });
  await json(call('DELETE', viewPath(view.id)));
  for (let count = 0; count < 2; count++) await runJobs();
  expect((await releaseOf(gone.id)).publication).toMatchObject({
    state: 'failed',
    error: 'view_unavailable'
  });
  expect(await criteriaOf(gone.id)).toMatchObject({
    filter: null,
    view: { id: view.id, name: null }
  });
  const failed = await releaseOf(empty.id);
  expect(failed.publication).toMatchObject({ state: 'failed', error: 'no_matches' });

  await json(call('PATCH', `${base}/entities/${draft}`, { status: 'archived' }));
  await post(`${channel}/releases/${empty.id}/precheck`, {
    revision: failed.publication!.revision,
    options: publication
  });
  await runJobs();
  expect((await releaseOf(empty.id)).publication?.state).toBe('checked');
  expect(await criteriaOf(empty.id)).toMatchObject({
    ready: true,
    frozen: false,
    counts: { matched: 1, ineligible: 1, not_ready: 0 }
  });
});

it('checks a release again with other criteria', async () => {
  const target = await fileTarget('Ordinary');
  const publication = { timing: { mode: 'now' }, targets: [target.id] };
  const matching = (status: string) => ({
    entity_type_id: typeId,
    record_filter: {
      match: 'all',
      conditions: [{ field: 'status', op: 'any_of', values: [status] }]
    }
  });
  const release = await releaseMatching({ filter: { status: 'active' } }, { publication });
  await runJobs();
  const checked = await releaseOf(release.id);
  expect(checked.publication?.state).toBe('checked');
  const path = `${channel}/releases/${release.id}/precheck`;
  const revision = checked.publication!.revision;
  const again = (selection: unknown, at = revision) =>
    call('POST', path, { revision: at, options: publication, selection });

  expect((await again({ ...matching('active'), entity_type_id: 'other' })).status).toBe(400);
  expect(
    (
      await again({
        entity_type_id: typeId,
        record_filter: {
          match: 'all',
          conditions: [{ field: 'catalog', op: 'none_of', values: ['gone'] }]
        }
      })
    ).status
  ).toBe(400);
  expect((await again(matching('archived'), revision - 1)).status).toBe(409);

  expect((await again(matching('archived'))).ok).toBe(true);
  // What was resolved before is not shown for the new criteria
  expect(await criteriaOf(release.id)).toMatchObject({
    filter: { status: 'archived' },
    counts: null
  });
  await runJobs();
  const failed = await releaseOf(release.id);
  expect(failed.publication).toMatchObject({ state: 'failed', error: 'no_matches' });
  expect(await criteriaOf(release.id)).toMatchObject({ filter: { status: 'archived' } });

  expect((await again(matching('active'), failed.publication!.revision)).ok).toBe(true);
  await runJobs();
  expect((await releaseOf(release.id)).publication?.state).toBe('checked');
  expect(await criteriaOf(release.id)).toMatchObject({ counts: { matched: 1 } });
});

it('fails when a condition is about something that has gone', async () => {
  await post(`${base}/catalogs`, { code: 'season', label: 'Season' });
  const release = await releaseMatching({
    record_filter: {
      match: 'all',
      conditions: [{ field: 'catalog', op: 'none_of', values: ['season'] }]
    }
  });
  expect((await call('DELETE', `${base}/catalogs/season`)).ok).toBe(true);
  await runJobs();
  expect(await releaseOf(release.id)).toMatchObject({
    status: 'failed',
    error: expect.stringContaining('refer to something that is gone')
  });
});

it("does not follow another member's private view", async () => {
  const view = await saveView({});
  const release = await releaseMatching({ view_id: view.id });
  const stored = (await db.savedViews.getView('default', view.id))!;
  const getView = vi
    .spyOn(Object.getPrototypeOf(db.savedViews), 'getView')
    .mockResolvedValue({ ...stored, user_id: 'someone else' });
  await runJobs();
  expect(await releaseOf(release.id)).toMatchObject({
    status: 'failed',
    error: 'The saved view of the release is gone or no longer shared'
  });
  expect(
    (
      await call('POST', `${channel}/releases`, {
        name: 'No',
        locale: 'en',
        selection: { entity_type_id: typeId, view_id: view.id }
      })
    ).status
  ).toBe(400);
  getView.mockRestore();
});

it("scores completeness for the release's own channel and locale", async () => {
  await requireNames();
  // The name is only there in English, so nothing is complete in Swedish
  const limit = { status: 'active', completeness_min: 100 };
  const elsewhere = { ...limit, completeness_channel: 'web', completeness_locale: 'sv' };
  const preview = (locale: string) =>
    call('POST', `${channel}/releases/criteria-preview`, {
      locale,
      selection: { entity_type_id: typeId, filter: elsewhere }
    });
  expect(await json(preview('en'))).toEqual({
    total: 1,
    record_filter: {
      match: 'all',
      conditions: [
        { field: 'status', op: 'any_of', values: ['active'] },
        { field: 'completeness', channel: 'web', locale: 'en', min: 100 }
      ]
    },
    filter: { ...elsewhere, completeness_locale: 'en' }
  });
  // The channel and locale can be left out, as they are always those of the release
  expect(
    await json(
      call('POST', `${channel}/releases/criteria-preview`, {
        locale: 'sv',
        selection: { entity_type_id: typeId, filter: limit }
      })
    )
  ).toMatchObject({ total: 0 });
  expect(await json(preview('sv'))).toMatchObject({ total: 0 });
  // Nothing is scored without a locale here, where every record would pass as complete
  expect((await preview('')).status).toBe(400);
  const release = await releaseMatching({ filter: elsewhere });
  await runJobs();
  expect(await criteriaOf(release.id)).toMatchObject({
    filter: { completeness_locale: 'en', completeness_min: 100 },
    counts: { matched: 1 }
  });
});

it('leaves records with blocking issues out of a snapshot that asks for ready ones', async () => {
  await requireNames();
  await json(call('PATCH', `${base}/entities/${draft}`, { status: 'active' }));
  const ready = await releaseMatching({ filter: {}, ready: true });
  await runJobs();
  expect(await releaseOf(ready.id)).toMatchObject({
    status: 'ready',
    selected_products: 2,
    excluded_products: 1,
    records: 1
  });
  expect(await criteriaOf(ready.id)).toMatchObject({
    ready: true,
    counts: { matched: 2, ineligible: 0, not_ready: 1 }
  });
  const all = await releaseMatching({ filter: {} });
  await runJobs();
  expect(await releaseOf(all.id)).toMatchObject({ excluded_products: 0, records: 2 });
});

it('checks each record again when its criteria ask for ready ones', async () => {
  await requireNames();
  await json(call('PATCH', `${base}/entities/${draft}`, { status: 'active' }));
  // Found the wrong way round, as after changes the job server has not caught up with
  const found = (id: string, status: 'ready' | 'not_ready') =>
    db.readiness.replaceForRoot('default', id, [{ channel: 'web', locale: 'en', status }]);
  await found(product, 'not_ready');
  await found(draft, 'ready');
  const elsewhere = { readiness: 'ready', readiness_channel: 'app', readiness_locale: 'sv' };
  const used = { readiness: 'ready', readiness_channel: 'web', readiness_locale: 'en' };
  expect(
    await json(
      call('POST', `${channel}/releases/criteria-preview`, {
        locale: 'en',
        selection: { entity_type_id: typeId, filter: elsewhere }
      })
    )
  ).toMatchObject({ total: 1, filter: used });
  const view = await saveView(elsewhere);
  for (const criteria of [{ filter: elsewhere }, { view_id: view.id }]) {
    const release = await releaseMatching(criteria);
    await runJobs();
    expect(await releaseOf(release.id)).toMatchObject({
      status: 'ready',
      selected_products: 2,
      excluded_products: 1,
      records: 1
    });
    expect(await criteriaOf(release.id)).toMatchObject({
      ready: true,
      filter: used,
      counts: { matched: 2, not_ready: 1 }
    });
  }
});

it('refuses criteria that ask for records that are not ready', async () => {
  const filter = { readiness: 'not_ready', readiness_channel: 'web', readiness_locale: 'en' };
  const response = await call('POST', `${channel}/releases`, {
    name: 'No',
    locale: 'en',
    selection: { entity_type_id: typeId, filter }
  });
  expect(response.status).toBe(400);
  expect(await response.text()).toContain('only holds ready records');
});

it('shows a release made from a selection with its ids', async () => {
  const release = await createRelease([product, draft]);
  expect(await criteriaOf(release.id, '?limit=1&offset=1')).toMatchObject({
    kind: 'selection',
    total: 2,
    ids: [draft]
  });
  const refused = { entity_type_id: typeId, ids: [product], ready: true };
  expect(
    (await call('POST', `${channel}/releases`, { name: 'No', locale: 'en', selection: refused }))
      .status
  ).toBe(400);
});
