import type { ArchiveImpact, ArchivedItem } from '../../api-types/src/archiveContract';
import type { DeliveryRun, DeliveryTarget } from '../../api-types/src/deliveriesContract';
import { createApp } from '@hyllahq/server/app';
import { argon2PasswordHasher } from '@hyllahq/server/auth/argon2PasswordHasher';
import { createAuthProvider } from '@hyllahq/server/auth/authProviderRegistry';
import { createJwtTokenService } from '@hyllahq/server/auth/jwtTokenService';
import { loadServerConfig } from '@hyllahq/server/config';
import { createTestDatabase } from '@hyllahq/server/db/contract-tests/createTestDatabase';
import type { DatabaseAdapter } from '@hyllahq/server/db/database';
import { createAdminUser } from '@hyllahq/server/domain/auth/createAdminUser';
import { createDeliveryJob } from '@hyllahq/server/domain/deliveries/deliveryJob';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createJobServer } from './worker';

const config = loadServerConfig({
  JWT_SECRET: 'x'.repeat(32),
  PUBLIC_APP_URL: 'https://pim.example.com'
});
const base = '/workspaces/default';
const channel = `${base}/channels/web`;
let db: DatabaseAdapter;
let app: ReturnType<typeof createApp>;
let cookie: string;
let typeId: string;
let attribute: string;
let kept: string;
let gone: string;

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

const runJobs = async () => {
  const server = createJobServer({
    db,
    definitions: [createDeliveryJob(db, config)],
    id: 'archive-worker',
    name: 'Archive worker',
    maxConcurrency: 1,
    pollIntervalMs: 5,
    leaseDurationMs: 60_000,
    heartbeatIntervalMs: 1_000,
    pingIntervalMs: 60_000,
    jobTimeoutMs: 60_000,
    shutdownTimeoutMs: 1_000
  });
  // A delivery may queue the delisting that follows it
  for (let pass = 0; pass < 3; pass++) {
    await server.poll();
    await server.idle();
  }
};

const setName = (id: string, value: string) =>
  json(call('PUT', `${base}/entities/${id}/values/${attribute}/*/*/*`, { value }));

const newTarget = (format: 'json' | 'csv') =>
  post<DeliveryTarget>(`${channel}/deliveries`, {
    name: format,
    method: 'file',
    format,
    locale: ''
  });

const deliver = async (target: DeliveryTarget) => {
  await post(`${channel}/deliveries/${target.id}/run`, {});
  await runJobs();
};

const runsOf = (target: DeliveryTarget) =>
  json<DeliveryRun[]>(call('GET', `${channel}/deliveries/${target.id}/runs`));

const newestFile = async (target: DeliveryTarget) => {
  const [run] = await runsOf(target);
  const response = await call('GET', `${channel}/deliveries/${target.id}/runs/${run!.id}/file`);
  expect(response.status).toBe(200);
  return response.text();
};

const archive = (id: string, input: Record<string, unknown> = {}) =>
  call('POST', `${base}/entities/${id}/archive`, { reason: 'discontinued', ...input });

const archived = () => json<{ items: ArchivedItem[] }>(call('GET', `${base}/archived-entities`));

const remove = (id: string) => call('DELETE', `${base}/entities/${id}`);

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
  await post(`${base}/channels`, { code: 'web', label: 'Web', locale_codes: [] });
  const group = await post<{ id: string }>(`${base}/attribute-groups`, {
    code: 'basic',
    label: 'Basic'
  });
  attribute = (
    await post<{ id: string }>(`${base}/attributes`, {
      code: 'name',
      label: 'Name',
      type: 'text',
      config: {},
      group_ids: [group.id]
    })
  ).id;
  typeId = (
    await post<{ id: string }>(`${base}/entity-types`, {
      code: 'product',
      label: 'Product',
      base_group_ids: [group.id]
    })
  ).id;
  const create = async (name: string) => {
    const { id } = await post<{ id: string }>(`${base}/entities`, {
      entity_type_id: typeId,
      status: 'active'
    });
    await setName(id, name);
    return id;
  };
  kept = await create('Kept');
  gone = await create('Gone');
});

afterEach(async () => {
  await db.core.close();
  cookie = '';
});

describe('delisting', () => {
  it('waits for the next delivery, which is followed by the unpublish rows', async () => {
    const target = await newTarget('json');
    await deliver(target);

    expect((await archive(gone, { redirect_url: 'https://shop.example.com/new' })).status).toBe(
      200
    );
    await runJobs();
    expect(await runsOf(target)).toHaveLength(1);
    expect((await archived()).items).toMatchObject([
      { pending_targets: ['json'], released: true, can_delete: false }
    ]);
    expect((await remove(gone)).status).toBe(409);

    await deliver(target);
    expect(await runsOf(target)).toHaveLength(3);
    expect(JSON.parse(await newestFile(target))).toMatchObject({
      version: 1,
      operations: [
        { operation: 'unpublish', entity_id: gone, redirect_url: 'https://shop.example.com/new' }
      ]
    });
    expect((await archived()).items).toMatchObject([
      { pending_targets: [], delisted_targets: 1, can_delete: false }
    ]);
  });

  it('is sent right away without other changes, and again for nothing', async () => {
    const target = await newTarget('csv');
    await deliver(target);
    await setName(kept, 'Unreleased');

    expect((await archive(gone, { when: 'now' })).status).toBe(200);
    await runJobs();

    const file = await newestFile(target);
    expect(file).toContain(`unpublish,${gone}`);
    expect(file).not.toContain(kept);
    expect(await runsOf(target)).toHaveLength(2);
  });

  it('is called off by restoring the record', async () => {
    const target = await newTarget('json');
    await deliver(target);
    await archive(gone);
    await json(call('PATCH', `${base}/entities/${gone}`, { status: 'draft' }));

    await deliver(target);
    expect(await runsOf(target)).toHaveLength(2);
    expect(await newestFile(target)).toContain(gone);
  });

  it('covers a record archived in bulk, which live deliveries leave out', async () => {
    const target = await newTarget('json');
    await deliver(target);
    await post(`${base}/records/bulk`, {
      records: [{ match: { id: gone }, status: 'archived' }]
    });

    const impact = await json<ArchiveImpact>(
      call('GET', `${base}/entities/${gone}/archive-impact`)
    );
    expect(impact.targets).toMatchObject([{ outcome: 'unpublish' }]);
    await deliver(target);
    expect((await runsOf(target)).length).toBe(3);
    const exported = await json<{ entity_id: string }[]>(call('GET', `${channel}/export`));
    expect(exported.map(row => row.entity_id)).toEqual([kept]);
  });
});

describe('bundles', () => {
  it('are listed apart from other relations when they hold the record', async () => {
    await post(`${base}/relation-types`, { code: 'kit', label: 'Kit', acyclic: true });
    await post(`${base}/relation-types`, { code: 'accessory', label: 'Accessory' });
    const other = (
      await post<{ id: string }>(`${base}/entities`, { entity_type_id: typeId, status: 'active' })
    ).id;
    await setName(other, 'Bundle');
    await post(`${base}/relations`, { type_code: 'kit', source_id: other, target_id: gone });
    await post(`${base}/relations`, { type_code: 'accessory', source_id: kept, target_id: gone });

    const impact = await json<ArchiveImpact>(
      call('GET', `${base}/entities/${gone}/archive-impact`)
    );
    expect(impact.bundles).toMatchObject([
      { type_label: 'Kit', entity_id: other, title: 'Bundle' }
    ]);
    expect(impact.relations).toMatchObject([{ type_label: 'Accessory', entity_id: kept }]);

    // The bundle's own components are not what holds it
    const bundle = await json<ArchiveImpact>(
      call('GET', `${base}/entities/${other}/archive-impact`)
    );
    expect(bundle.bundles).toEqual([]);
    expect(bundle.relations).toMatchObject([{ type_label: 'Kit', entity_id: gone }]);
  });
});

describe('deleting', () => {
  it('is free for a record that was never released', async () => {
    expect((await remove(gone)).status).toBe(200);
  });

  it('waits for the time the workspace keeps released records', async () => {
    const target = await newTarget('json');
    await deliver(target);
    expect((await remove(gone)).status).toBe(409);
    await archive(gone, { when: 'now' });
    await runJobs();
    expect((await remove(gone)).status).toBe(409);

    await json(call('PUT', `${base}/archive-policy`, { delete_after_months: 0 }));
    expect((await archived()).items).toMatchObject([{ can_delete: true }]);
    expect((await remove(gone)).status).toBe(200);
  });

  it('narrows the record list to archived records by whether they can be deleted', async () => {
    const target = await newTarget('json');
    await deliver(target);
    const { id: fresh } = await post<{ id: string }>(`${base}/entities`, {
      entity_type_id: typeId,
      status: 'active'
    });
    await archive(gone, { when: 'now' });
    await archive(fresh);
    const found = async (state: string) =>
      (
        await json<{ items: { entity: { id: string } }[] }>(
          call('GET', `${base}/entities/search?entity_type_id=${typeId}&archive_state=${state}`)
        )
      ).items.map(item => item.entity.id);

    expect(await found('deletable')).toEqual([fresh]);
    expect(await found('pending')).toEqual([gone]);
  });
});
