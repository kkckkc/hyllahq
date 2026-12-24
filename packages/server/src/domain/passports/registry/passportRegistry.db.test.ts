import { randomUUID } from 'node:crypto';
import type { PassportRegistration, RegistrySettings } from '@hyllahq/api-types/passportRegistry';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../../app';
import { argon2PasswordHasher } from '../../../auth/argon2PasswordHasher';
import { createAuthProvider } from '../../../auth/authProviderRegistry';
import { createJwtTokenService } from '../../../auth/jwtTokenService';
import { loadServerConfig } from '../../../config';
import { seededTestDatabase } from '../../../db/contract-tests/createTestDatabase';
import type { DatabaseAdapter } from '../../../db/database';
import { createAdminUser } from '../../auth/createAdminUser';
import type { JobContext } from '../../jobs/jobDefinition';
import { checkEuBattery } from '../euBattery/checkEuBattery';
import { completeBattery } from '../euBattery/testBattery';
import { createRegistryJobs } from './registrationJobs';
import { FAKE_CLIENT_ID, startFakeEuRegistry } from './testing/fakeEuRegistry';

const base = '/workspaces/default';
const channel = `${base}/channels/dpp`;
const SITE = 'https://pim.example';
const GTIN = '4006381333931';
const DAY = 24 * 60 * 60_000;

let db: DatabaseAdapter;
let app: ReturnType<typeof createApp>;
let fake: Awaited<ReturnType<typeof startFakeEuRegistry>>;
let config: ReturnType<typeof loadServerConfig>;
/** Of the admin, or of whom a test signs in as */
let cookie: string;
let admin: string;
let record: string;
let familyId: string;
let typeId: string;
const ids = new Map<string, string>();

const request = (method: string, path: string, body?: unknown) =>
  app.request(`/api${path}`, {
    method,
    headers: { 'content-type': 'application/json', cookie },
    body: body === undefined ? undefined : JSON.stringify(body)
  });

const call = async <T = { id: string }>(method: string, path: string, body?: unknown) => {
  const response = await request(method, path, body);
  const text = await response.text();
  expect(response.ok, `${method} ${path}: ${response.status} ${text}`).toBe(true);
  return JSON.parse(text) as T;
};

const refusal = async (method: string, path: string, body?: unknown) => {
  const response = await request(method, path, body);
  return { status: response.status, text: await response.text() };
};

const setValue = (code: string, value: unknown, entity = record) => {
  const locale =
    ['extinguishing_agent', 'lifetime_reference_test'].includes(code) ||
    ['idle_temperature_reference_test', 'waste_information'].includes(code)
      ? 'en'
      : '*';
  const attribute = ids.get(`battery_${code}`) ?? ids.get(code)!;
  return call('PUT', `${base}/entities/${entity}/values/${attribute}/${locale}/*/*`, { value });
};

const newRecord = async () => {
  const { id } = await call('POST', `${base}/entities`, {
    entity_type_id: typeId,
    family_id: familyId
  });
  for (const [field, value] of Object.entries(completeBattery('ev'))) {
    await setValue(field, value, id);
  }
  return id;
};

const battery = async (code: string, entity = record) =>
  (await call('POST', `${base}/entities/${entity}/lots`, { kind: 'serial', code })).id;

const passportSettings = (more: object = {}) =>
  call('PUT', `${channel}/passport`, {
    enabled: true,
    public: true,
    serial_items: true,
    digital_link: {
      gtin_attribute: 'gtin',
      batch_attribute: null,
      serial_attribute: null,
      target_template: null
    },
    ...more
  });

const seeded = seededTestDatabase(async fresh => {
  db = fresh;
  await createAdminUser(db, argon2PasswordHasher, { username: 'admin', password: 'correct horse' });
  openApp();
  const login = await app.request('/api/auth/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ username: 'admin', password: 'correct horse' })
  });
  cookie = login.headers
    .getSetCookie()
    .map(item => item.split(';')[0])
    .join('; ');
  admin = cookie;
  await db.locales.createLocale({
    workspace_id: 'default',
    code: 'en',
    label: 'English',
    fallback_code: null,
    enabled: true,
    created_at: new Date()
  });
  typeId = (await call('POST', `${base}/entity-types`, { code: 'product', label: 'Product' })).id;
  const group = await call('POST', `${base}/attribute-groups`, { code: 'ids', label: 'Ids' });
  await call('POST', `${base}/attributes`, {
    code: 'gtin',
    label: 'GTIN',
    type: 'text',
    config: {},
    group_ids: [group.id]
  });
  const input = {
    entity_type: 'product',
    categories: ['ev'],
    gtin_attribute: 'gtin',
    include_restricted: true,
    channel: { code: 'dpp', label: 'Battery passport', locale_codes: ['en'] }
  };
  const { plan_hash } = await call<{ plan_hash: string }>(
    'POST',
    `${base}/passport-templates/battery/preview`,
    input
  );
  await call('POST', `${base}/passport-templates/battery/apply`, { ...input, plan_hash });
  for (const { id, code } of await db.attributes.listAttributes('default', false)) {
    ids.set(code, id);
  }
  familyId = (await db.entities.listFamilies('default', typeId)).find(
    family => family.code === 'battery_ev'
  )!.id;
  record = await newRecord();
  await passportSettings();
});

const openApp = () => {
  app = createApp({
    passwordHasher: argon2PasswordHasher,
    db,
    config,
    authProvider: createAuthProvider('local', { db, passwordHasher: argon2PasswordHasher }),
    tokenService: createJwtTokenService(config.jwt)
  });
};

const configOf = (env: Record<string, string> = {}) =>
  loadServerConfig({
    JWT_SECRET: 'x'.repeat(32),
    AI_ENCRYPTION_KEY: 'k'.repeat(32),
    PUBLIC_APP_URL: SITE,
    EU_REGISTRY_URL: fake.url,
    ...env
  });

beforeEach(async () => {
  fake = await startFakeEuRegistry();
  config = configOf();
  db = await seeded();
  cookie = admin;
  openApp();
});

afterEach(async () => {
  await db.core.close();
  await fake.close();
});

/**
 * Runs the queued jobs and those they queue, whenever they are planned; a run that throws is not
 * tried again. `sweep` starts with the scheduled one. Returns the errors.
 */
const runJobs = async ({ sweep = false } = {}) => {
  const definitions = new Map(createRegistryJobs(db, config).map(one => [one.type, one]));
  const errors: string[] = [];
  const execute = async (type: string, payload: unknown, runId: string) => {
    const context: JobContext<unknown> = {
      runId,
      payload,
      attempt: 1,
      signal: new AbortController().signal,
      workspaceId: null,
      createdBy: null,
      checkpoint: null,
      commitChunk: async work => {
        await db.core.transaction(tx => work(tx));
      }
    };
    try {
      await definitions.get(type)!.handler(context);
    } catch (error) {
      errors.push((error as Error).message);
    }
  };
  if (sweep) await execute('passport.registry-sweep', {}, randomUUID());
  const later = new Date(Date.now() + DAY);
  for (let count = 0; ; count++) {
    if (count > 100) throw new Error('The jobs do not end');
    const leaseToken = randomUUID();
    const run = await db.jobs.claimRun({
      jobTypes: [...definitions.keys()],
      workerId: 'test',
      leaseToken,
      now: later,
      leaseExpiresAt: new Date(later.getTime() + DAY)
    });
    if (run === null) return errors;
    await execute(run.job_type, run.payload, run.id);
    await db.jobs.settleRun(run.id, leaseToken, later, { status: 'succeeded' });
  }
};

const configure = (more: object = {}) =>
  call<RegistrySettings>('PUT', `${channel}/passport/registry`, {
    environment: 'acceptance',
    registrant: 'Brand AB',
    client_id: FAKE_CLIENT_ID,
    ...more
  });

const testConnection = () =>
  call<{ ok: boolean; message: string | null }>('POST', `${channel}/passport/registry/test`, {});

/** Adds the key of the channel to the service account and connects. */
const connect = async (more: object = {}) => {
  const { next_key } = await configure(more);
  fake.keys.set(next_key!.id, next_key!.public_key);
  expect(await testConnection()).toEqual({ ok: true, message: null });
};

const settings = () => call<RegistrySettings>('GET', `${channel}/passport/registry`);
const register = (body: object = {}) =>
  call<{ queued: number | null }>('POST', `${channel}/passport/registry/registrations`, body);
const registrations = async (query = '') =>
  (
    await call<{ registrations: PassportRegistration[] }>(
      'GET',
      `${channel}/passport/registry/registrations${query}`
    )
  ).registrations;
const statusOf = async () =>
  Object.fromEntries((await registrations()).map(({ serial, status }) => [serial, status]));

/** Follows an identifier as the registry does, and returns the passport it ends at. */
const resolve = async (identifier: string, accept: string | null = null) => {
  let path = identifier;
  for (let redirects = 0; redirects <= 3; redirects++) {
    const { pathname, search } = new URL(path, SITE);
    const response = await app.request(`${pathname}${search}`, {
      redirect: 'manual',
      headers: accept === null ? {} : { accept }
    });
    if (response.status !== 302) return response;
    path = response.headers.get('location')!;
  }
  throw new Error('Too many redirects');
};

const euPassport = async (item: string) => {
  const response = await app.request(`/api/public/passport/default/dpp/${record}/items/${item}/eu`);
  expect(response.status).toBe(200);
  return (await response.json()) as Record<string, unknown>;
};

describe('the connection of a channel to the EU registry', () => {
  it('shows a public key to add in the portal, and connects once it is there', async () => {
    expect(await settings()).toBeNull();
    const made = await configure();
    expect(made).toMatchObject({ key: null, auto: false, connected_at: null });
    expect(made.next_key?.public_key).toContain('BEGIN PUBLIC KEY');
    expect(JSON.stringify(made)).not.toContain('PRIVATE');

    const denied = await testConnection();
    expect(denied).toMatchObject({ ok: false });
    expect(denied.message).toContain('invalid_client');
    expect(await settings()).toMatchObject({ key: null });

    fake.keys.set(made.next_key!.id, made.next_key!.public_key);
    expect(await testConnection()).toEqual({ ok: true, message: null });
    expect(await settings()).toMatchObject({ key: { id: made.next_key!.id }, next_key: null });

    const stored = await db.passportRegistry.getRegistry('default', 'dpp');
    expect(stored?.key_secret).toMatch(/^v1:/);
    expect(
      JSON.stringify(await db.audit.listEntries({ workspaceId: 'default', limit: 100, offset: 0 }))
    ).not.toMatch(/v1:|PRIVATE/);
  });

  it('keeps the key in use until the next one works', async () => {
    await connect();
    const used = (await settings()).key!.id;
    const { next_key } = await call<RegistrySettings>(
      'POST',
      `${channel}/passport/registry/key`,
      {}
    );
    expect(await testConnection()).toMatchObject({ ok: false });
    expect(await settings()).toMatchObject({ key: { id: used }, next_key: { id: next_key!.id } });
    await battery('SN-1');
    await register();
    expect(await runJobs()).toEqual([]);
    expect(await statusOf()).toEqual({ 'SN-1': 'registered' });

    fake.keys.set(next_key!.id, next_key!.public_key);
    fake.keys.delete(used);
    expect(await testConnection()).toMatchObject({ ok: true });
    expect(await settings()).toMatchObject({ key: { id: next_key!.id }, next_key: null });
  });

  it('needs a new test for another environment, and none may be under way', async () => {
    await connect();
    await register({ record, items: [await battery('SN-1')] });
    const change = { environment: 'production', registrant: 'Brand AB', client_id: FAKE_CLIENT_ID };
    expect((await refusal('PUT', `${channel}/passport/registry`, change)).status).toBe(409);
    await runJobs();
    expect(await configure(change)).toMatchObject({
      key: null,
      connected_at: null,
      counts: { registered: 0 }
    });
    expect(
      (await refusal('POST', `${channel}/passport/registry/registrations`, {})).text
    ).toContain('test the connection');
  });
});

describe('registering battery passports', () => {
  beforeEach(() => connect());

  it('registers the batteries of a channel, at an address the registry can read', async () => {
    const items = [await battery('SN-1'), await battery('SN-2'), await battery('SN-3')];
    expect(await register()).toEqual({ queued: null });
    fake.behavior.pendingLooks = 3;
    expect(await runJobs()).toEqual([]);

    const rows = await registrations();
    expect(rows).toHaveLength(3);
    for (const row of rows) {
      expect(row).toMatchObject({
        record,
        status: 'registered',
        environment: 'acceptance',
        registration_id: fake.registered.get(row.identifier),
        problems: []
      });
      const read = (await (await resolve(row.identifier)).json()) as Record<string, unknown>;
      expect(read['uniqueProductIdentifier']).toBe(row.identifier);
      expect(checkEuBattery(read, 'ev', {})).toEqual([]);
    }
    expect(fake.submissions).toHaveLength(1);
    expect(fake.submissions[0]).toMatchObject({ group: 'EVB' });
    expect((await settings()).counts).toMatchObject({ registered: 3, queued: 0 });

    const listed = await call<{
      items: { id: string; registration: unknown }[];
      registry: unknown;
    }>('GET', `${channel}/passport/records/${record}/items`);
    expect(listed.registry).toEqual({ environment: 'acceptance', ready: true });
    expect(listed.items.map(({ id }) => id).toSorted()).toEqual(items.toSorted());
    expect(listed.items[0]!.registration).toMatchObject({ status: 'registered' });

    // Again changes nothing
    await register();
    await runJobs();
    expect(fake.submissions).toHaveLength(1);
  });

  it('says what a passport lacks, sends the others, and tries it again when asked', async () => {
    const lacking = await newRecord();
    await call('DELETE', `${base}/entities/${lacking}/values/${ids.get('battery_weight')}/*/*/*`);
    await battery('SN-1');
    await battery('SN-2', lacking);
    await register();
    await runJobs();
    expect(await statusOf()).toEqual({ 'SN-1': 'registered', 'SN-2': 'not_ready' });
    expect((await registrations('?status=not_ready'))[0]!.problems).toEqual([
      { kind: 'missing', field: 'Battery weight', message: '' }
    ]);

    await setValue('weight', { amount: 400, unit: 'kg' }, lacking);
    await register({ record: lacking });
    await runJobs();
    expect(await statusOf()).toEqual({ 'SN-1': 'registered', 'SN-2': 'registered' });
  });

  it('sends the others again without the one the registry refuses', async () => {
    const items = [await battery('SN-1'), await battery('SN-2'), await battery('SN-3')];
    fake.refused.set(`${SITE}/api/public/passport/default/dpp/${record}/items/${items[1]}/page`, {
      code: 'UPI_NOT_RESOLVABLE',
      message: 'Could not be resolved'
    });
    await register({ record, items });
    expect(await runJobs()).toEqual([]);
    expect(await statusOf()).toEqual({
      'SN-1': 'registered',
      'SN-2': 'failed',
      'SN-3': 'registered'
    });
    expect((await registrations('?status=failed'))[0]!.problems).toEqual([
      { kind: 'registry', field: null, message: 'Could not be resolved (UPI_NOT_RESOLVABLE)' }
    ]);
    expect(fake.submissions.map(({ identifiers }) => identifiers.length)).toEqual([3, 2]);

    fake.refused.clear();
    expect(await register({ record, items })).toEqual({ queued: 1 });
    await runJobs();
    expect(await statusOf()).toMatchObject({ 'SN-2': 'registered' });
  });

  it('repeats the same request when the answer was lost', async () => {
    await battery('SN-1');
    await register();
    fake.behavior.lostAnswers = 1;
    expect((await runJobs())[0]).toContain('could not be reached');
    expect(await statusOf()).toEqual({ 'SN-1': 'submitted' });
    // The next run of the job, or the sweep
    await register();
    expect(await runJobs()).toEqual([]);
    expect(await statusOf()).toEqual({ 'SN-1': 'registered' });
    expect(fake.submissions).toHaveLength(2);
    expect(new Set(fake.submissions.map(({ key }) => key)).size).toBe(1);
  });

  it('sends anew with another key when the registry fails, a few times', async () => {
    await battery('SN-1');
    await register();
    fake.behavior.errors = 1;
    await runJobs();
    expect(await statusOf()).toEqual({ 'SN-1': 'registered' });
    expect(new Set(fake.submissions.map(({ key }) => key)).size).toBe(2);

    await battery('SN-2');
    await register();
    fake.behavior.errors = 10;
    await runJobs();
    expect(await statusOf()).toMatchObject({ 'SN-2': 'failed' });
    expect(fake.submissions).toHaveLength(5);
  });

  it('finds what a failed task registered all the same', async () => {
    await battery('SN-1');
    await register();
    fake.behavior.errors = 1;
    fake.behavior.registersOnError = true;
    await runJobs();
    expect((await registrations())[0]).toMatchObject({
      status: 'registered',
      registration_id: [...fake.registered.values()][0]
    });
    expect(fake.submissions).toHaveLength(1);
  });

  it('shows a refusal of the whole request on each battery', async () => {
    await battery('SN-1');
    await register();
    fake.behavior.refuse = { status: 400, body: { message: 'Bad envelope', code: 'BAD_REQUEST' } };
    await runJobs();
    const [row] = await registrations();
    expect(row).toMatchObject({ status: 'failed' });
    expect(row!.problems[0]!.message).toContain('Bad envelope');
  });

  it('stops while access is denied, and goes on once connected again', async () => {
    await battery('SN-1');
    await register();
    fake.behavior.denied = true;
    expect(await runJobs()).toEqual([]);
    expect(await statusOf()).toEqual({ 'SN-1': 'submitted' });
    expect((await settings()).connection_error).toContain('invalid_client');
    expect((await refusal('POST', `${channel}/passport/registry/registrations`, {})).status).toBe(
      400
    );
    fake.behavior.denied = false;
    expect(await testConnection()).toMatchObject({ ok: true });
    await runJobs();
    expect(await statusOf()).toEqual({ 'SN-1': 'registered' });
  });

  it('keeps the identifier that is registered when the link of the battery changes', async () => {
    const item = await battery('SN-1');
    await register();
    await runJobs();
    const [{ identifier } = { identifier: '' }] = await registrations();
    expect(identifier).toContain(`/items/${item}/page`);
    await setValue('gtin', GTIN);
    const { items } = await call<{ items: { link: string }[] }>(
      'GET',
      `${channel}/passport/records/${record}/items`
    );
    expect(items[0]!.link).toContain('/21/SN-1');
    expect((await euPassport(item))['uniqueProductIdentifier']).toBe(identifier);
    expect((await resolve(identifier)).headers.get('content-type')).toContain('json');

    // A battery that is not registered yet takes the new link
    const other = await battery('SN-2');
    expect((await euPassport(other))['uniqueProductIdentifier']).toBe(
      `${SITE}/api/public/dl/default/dpp/01/0${GTIN}/21/SN-2`
    );
  });

  it('registers by itself only what is added after it was turned on', async () => {
    await battery('SN-1');
    await new Promise(done => setTimeout(done, 5));
    await configure({ auto: true });
    await battery('SN-2');
    expect(await runJobs({ sweep: true })).toEqual([]);
    expect(await statusOf()).toEqual({ 'SN-2': 'registered' });
    await configure({ auto: false });
    await battery('SN-3');
    await runJobs({ sweep: true });
    expect(Object.keys(await statusOf())).toEqual(['SN-2']);
  });

  it('looks again at what was not ready after a day, and picks up what a stopped run left', async () => {
    const lacking = await newRecord();
    const weight = `${base}/entities/${lacking}/values/${ids.get('battery_weight')}/*/*/*`;
    await call('DELETE', weight);
    await battery('SN-1', lacking);
    await register();
    await runJobs();
    await call('PUT', weight, { value: { amount: 400, unit: 'kg' } });
    await runJobs({ sweep: true });
    expect(await statusOf()).toEqual({ 'SN-1': 'not_ready' });
    const [row] = await registrations();
    const longAgo = new Date(Date.now() - 2 * DAY);
    const same = { status: 'not_ready' as const };
    await db.passportRegistry.settleRegistration(row!.id, 'not_ready', same, longAgo);

    // The answer to the first try is lost, and nothing else comes for it
    fake.behavior.lostAnswers = 1;
    await runJobs({ sweep: true });
    expect(await statusOf()).toEqual({ 'SN-1': 'submitted' });
    const [open] = await db.passportRegistry.listOpenSubmissions('default', 'dpp');
    await db.passportRegistry.updateSubmission({ ...open!, updated_at: longAgo }, open!);
    await runJobs({ sweep: true });
    expect(await statusOf()).toEqual({ 'SN-1': 'registered' });
  });

  it('is for those who may edit the model; others see the records they may see', async () => {
    await battery('SN-1');
    await register();
    await runJobs();
    const signInAs = async (username: string, catalogs: string[]) => {
      cookie = admin;
      const now = new Date();
      const user = await db.auth.createUser({
        id: randomUUID(),
        username,
        email: null,
        display_name: username,
        auth_provider: 'local',
        password_hash: await argon2PasswordHasher.hash('correct horse'),
        is_active: true,
        is_admin: false,
        created_at: now,
        updated_at: now
      });
      await db.workspaces.setMemberGrants(
        'default',
        user.id,
        [{ role_id: 'viewer', catalogs, locales: [], attribute_groups: [] }],
        now
      );
      const login = await request('POST', '/auth/login', { username, password: 'correct horse' });
      cookie = login.headers
        .getSetCookie()
        .map(item => item.split(';')[0])
        .join('; ');
    };
    await call('POST', `${base}/catalogs`, { code: 'sweden', label: 'Sweden' });
    await signInAs('viewer', []);
    const path = `${channel}/passport/registry`;
    expect(await registrations()).toHaveLength(1);
    expect((await refusal('GET', path)).status).toBe(403);
    expect((await refusal('POST', `${path}/registrations`, {})).status).toBe(403);
    expect((await refusal('POST', `${path}/test`, {})).status).toBe(403);
    await signInAs('limited', ['sweden']);
    expect(await registrations()).toEqual([]);
    expect((await refusal('GET', `${path}/registrations?record=${record}`)).status).toBe(404);
  });

  it('never has restricted data in what the registry reads', async () => {
    const item = await battery('SN-1');
    await setValue('spare_part_numbers', [{ component: 'Cell', part_number: 'SECRET-1' }]);
    await setValue('state_of_health', 77.7);
    const text = JSON.stringify(await euPassport(item));
    expect(text).not.toContain('SECRET-1');
    expect(text).not.toContain('77.7');
  });

  it('gives a browser the page and anything else the data', async () => {
    const item = await battery('SN-1');
    await setValue('gtin', GTIN);
    const link = `${SITE}/api/public/dl/default/dpp/01/0${GTIN}/21/SN-1`;
    const page = `${SITE}/api/public/passport/default/dpp/${record}/items/${item}/page`;
    const browser = 'text/html,application/xhtml+xml,*/*;q=0.8';
    for (const address of [link, page]) {
      expect((await resolve(address, browser)).headers.get('content-type')).toContain('text/html');
      for (const accept of [null, '*/*', 'application/json']) {
        const response = await resolve(address, accept);
        expect(await response.json(), String(accept)).toMatchObject({ granularity: 'item' });
      }
    }
    await passportSettings({
      digital_link: {
        gtin_attribute: 'gtin',
        batch_attribute: null,
        serial_attribute: null,
        target_template: 'https://brand.example/{gtin}'
      }
    });
    expect((await resolve(link)).headers.get('content-type')).toContain('json');
    const { pathname } = new URL(link);
    const redirect = await app.request(pathname, {
      redirect: 'manual',
      headers: { accept: browser }
    });
    expect(redirect.headers.get('location')).toBe(`https://brand.example/0${GTIN}`);
    expect(redirect.headers.get('vary')).toBe('accept');
  });

  it('refuses what is not an active serial item of the record', async () => {
    const other = await newRecord();
    const item = await battery('SN-1', other);
    const path = `${channel}/passport/registry/registrations`;
    expect((await refusal('POST', path, { record, items: [item] })).status).toBe(400);
    expect((await refusal('POST', path, { items: [item] })).status).toBe(400);
    expect((await refusal('POST', path, { record: 'nope' })).status).toBe(404);
  });

  it('refuses to register what the registry could not open', async () => {
    const path = `${channel}/passport/registry/registrations`;
    await passportSettings({ public: false });
    expect((await refusal('POST', path, {})).text).toContain('not public');
    await passportSettings({ serial_items: false });
    expect((await refusal('POST', path, {})).text).toContain('serial items');
    await passportSettings();
    config = configOf({ PUBLIC_APP_URL: 'http://pim.example' });
    openApp();
    expect((await refusal('POST', path, {})).text).toContain('https');
  });

  it('keeps a channel whose passports are registered for good', async () => {
    await configure({ environment: 'production' });
    expect(await testConnection()).toMatchObject({ ok: true });
    await battery('SN-1');
    await register();
    await runJobs();
    const deleted = await refusal('DELETE', channel);
    expect(deleted.status).toBe(409);
    expect(deleted.text).toContain('EU registry');
  });
});

it('leaves channels alone that do not register', async () => {
  const item = await battery('SN-1');
  const page = `/api/public/passport/default/dpp/${record}/items/${item}`;
  expect((await app.request(`${page}/eu`)).status).toBe(404);
  const response = await app.request(`${page}/page`);
  expect(response.headers.get('content-type')).toContain('text/html');
  expect(response.headers.get('vary')).toBe('authorization');
  const listed = await call<{ registry: unknown }>(
    'GET',
    `${channel}/passport/records/${record}/items`
  );
  expect(listed.registry).toBeNull();
});
