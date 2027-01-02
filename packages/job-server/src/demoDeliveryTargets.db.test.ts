import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { DeliveryRun, DeliveryTarget } from '../../api-types/src/deliveriesContract';
import { createApp } from '@hyllahq/server/app';
import { argon2PasswordHasher } from '@hyllahq/server/auth/argon2PasswordHasher';
import { createAuthProvider } from '@hyllahq/server/auth/authProviderRegistry';
import { createJwtTokenService } from '@hyllahq/server/auth/jwtTokenService';
import { loadServerConfig } from '@hyllahq/server/config';
import { createTestDatabase } from '@hyllahq/server/db/contract-tests/createTestDatabase';
import type { DatabaseAdapter } from '@hyllahq/server/db/database';
import { createAssetFileReader } from '@hyllahq/server/domain/assets/assetFileReader';
import { seedDemoAssets } from '@hyllahq/server/domain/assets/demoAssets';
import { seedDemoAttributes } from '@hyllahq/server/domain/attributes/demoAttributes';
import { createAdminUser } from '@hyllahq/server/domain/auth/createAdminUser';
import { createDeliveryJob } from '@hyllahq/server/domain/deliveries/deliveryJob';
import { seedDemoDeliveryTargets } from '@hyllahq/server/domain/deliveries/demoDeliveryTargets';
import { seedDemoEntities } from '@hyllahq/server/domain/entities/demoEntities';
import { seedDemoEntityTypes } from '@hyllahq/server/domain/entities/demoEntityTypes';
import { seedDemoLocales } from '@hyllahq/server/domain/locales/demoLocales';
import { createMemoryStorage } from '@hyllahq/server/storage/memoryStorage';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { createJobServer } from './worker';

const channels = '/workspaces/default/channels';

let db: DatabaseAdapter;
let app: ReturnType<typeof createApp>;
let config: ReturnType<typeof loadServerConfig>;
let storage: ReturnType<typeof createMemoryStorage>;
let cookie: string;
let folder: string;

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

const pathOf = ({ channel, id }: DeliveryTarget) => `${channels}/${channel}/deliveries/${id}`;

const allTargets = async () => [
  ...(await json<DeliveryTarget[]>(call('GET', `${channels}/web/deliveries`))),
  ...(await json<DeliveryTarget[]>(call('GET', `${channels}/print/deliveries`)))
];

const runJobs = async () => {
  const server = createJobServer({
    db,
    definitions: [
      createDeliveryJob(db, config, undefined, {
        open: createAssetFileReader(db, storage, { db, maxFileBytes: 10_000_000 })
      })
    ],
    id: 'demo-worker',
    name: 'Demo worker',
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

beforeEach(async () => {
  folder = await mkdtemp(join(tmpdir(), 'hyllahq-demo-targets-'));
  config = loadServerConfig({ JWT_SECRET: 'x'.repeat(32), DEV_DELIVERY_DIR: folder });
  storage = createMemoryStorage();
  db = await createTestDatabase();
  const password = 'correct horse';
  const admin = await createAdminUser(db, argon2PasswordHasher, { username: 'admin', password });
  await seedDemoLocales(db);
  await seedDemoAttributes(db);
  await seedDemoEntityTypes(db);
  await seedDemoEntities(db);
  await seedDemoAssets(db, storage, admin!.id);
  await seedDemoDeliveryTargets(db, admin!.id);
  app = createApp({
    db,
    config,
    storage,
    passwordHasher: argon2PasswordHasher,
    authProvider: createAuthProvider('local', { db, passwordHasher: argon2PasswordHasher }),
    tokenService: createJwtTokenService(config.jwt)
  });
  const session = await call('POST', '/auth/login', { username: 'admin', password });
  cookie = session.headers
    .getSetCookie()
    .map(value => value.split(';')[0])
    .join('; ');
});

afterEach(async () => {
  await db.core.close();
  await rm(folder, { recursive: true, force: true });
});

it('seeds targets that the API accepts as they are', async () => {
  const targets = await allTargets();
  expect(targets).toHaveLength(4);
  for (const target of targets) {
    const { name, method, format, locale, send, config: destination, enabled } = target;
    const { validation_rules, output_template, assets, assets_folder } = target;
    const saved = await json<DeliveryTarget>(
      call('PATCH', pathOf(target), {
        name,
        method,
        format,
        locale,
        send,
        config: destination,
        enabled,
        validation_rules,
        output_template,
        assets,
        assets_folder
      })
    );
    expect({ ...saved, updated_at: '' }).toEqual({ ...target, updated_at: '' });
  }
});

it('delivers each of them, the paused one too, with the photos', async () => {
  const runs = new Map<string, DeliveryRun>();
  for (const target of await allTargets()) {
    await json(call('POST', `${pathOf(target)}/run`, {}));
    await runJobs();
    const [run] = await json<DeliveryRun[]>(call('GET', `${pathOf(target)}/runs`));
    expect(run).toMatchObject({ status: 'succeeded', error: null });
    expect(run!.records).toBeGreaterThan(0);
    runs.set(target.name, run!);
  }

  const prices = runs.get('Price list')!;
  const [header, ...rows] = (await readFile(prices.written_path!, 'utf8')).trim().split(/\r?\n/);
  expect(header).toContain('id,title,price,country_of_origin');
  expect(rows).toHaveLength(prices.records);
  for (const row of rows) expect(row).toMatch(/ EUR, .* SEK/);
  expect(rows.some(row => row.includes('Nordkap Trail Backpack 30L'))).toBe(true);
  // The six brands and ten materials have no price
  expect(prices.rejected_records).toBe(16);

  const synced = runs.get('Shop sync with photos')!;
  expect(synced).toMatchObject({ content: 'full', assets_failed: 0 });
  expect(synced.assets_uploaded).toBeGreaterThan(0);
  expect(await readdir(join(folder, 'shop-sync', 'assets'))).not.toHaveLength(0);
});
