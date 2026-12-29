import type { DeliveryRun, DeliveryTarget } from '../../api-types/src/deliveriesContract';
import type { ChannelReadiness } from '../../api-types/src/readinessContract';
import type { Rule, RulePreview, RuleTotals } from '../../api-types/src/rulesContract';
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
import { createFastPathJob } from '@hyllahq/server/domain/deliveries/fastPathJob';
import { triggerSchedule } from '@hyllahq/server/domain/jobs/scheduling';
import { createReadinessEvaluator } from '@hyllahq/server/domain/readiness/readinessEvaluator';
import { createReleaseJob } from '@hyllahq/server/domain/releases/releaseJob';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createJobServer } from './worker';

const config = loadServerConfig({ JWT_SECRET: 'x'.repeat(32), AI_ENCRYPTION_KEY: 'k'.repeat(32) });
const base = '/workspaces/default';
const deliveries = `${base}/channels/web/deliveries`;
type Update = { operation: string; entity_id: string; values: Record<string, unknown> };

let db: DatabaseAdapter;
let app: ReturnType<typeof createApp>;
let cookie: string;
let name: string;
let stock: string;
let use: string;
let resistance: string;
let slogan: string;
let group: string;
let typeId: string;
let familyId: string;
let sent: unknown[];
let onSend: () => Promise<void>;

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

const set = (id: string, attribute: string, value: unknown, locale = '*') =>
  json(call('PUT', `${base}/entities/${id}/values/${attribute}/${locale}/*/*`, { value }));

const runJobs = async (now?: () => Date) => {
  const senders = {
    ...defaultSenders,
    http: async ({ file }: { file: { bytes: Buffer } }) => {
      await onSend();
      sent.push(JSON.parse(file.bytes.toString('utf8')));
    }
  };
  const server = createJobServer({
    db,
    definitions: [
      createDeliveryJob(db, config, senders),
      createFastPathJob(db, config, senders),
      createReleaseJob(db)
    ],
    id: 'check-worker',
    name: 'Check worker',
    maxConcurrency: 1,
    pollIntervalMs: 5,
    leaseDurationMs: 60_000,
    heartbeatIntervalMs: 1_000,
    pingIntervalMs: 60_000,
    jobTimeoutMs: 60_000,
    shutdownTimeoutMs: 1_000,
    ...(now ? { now } : {})
  });
  for (let pass = 0; pass < 3; pass++) {
    await server.poll();
    await server.idle();
  }
};

const newTarget = (overrides: Record<string, unknown> = {}) =>
  post<DeliveryTarget>(deliveries, {
    name: 'Shop',
    method: 'http',
    config: { url: 'https://example.com/receive' },
    secret: 'delivery-signing-secret',
    fast_path: { fields: [stock], key_fields: [] },
    ...overrides
  });

const deliver = async (target: DeliveryTarget, body = {}) => {
  await post(`${deliveries}/${target.id}/run`, body);
  await runJobs();
};

/** Runs the schedule of the fast path, and returns the updates it sent. */
const update = async (target: DeliveryTarget) => {
  sent = [];
  const schedule = await db.jobs.getScheduleByName(`delivery-fast:${target.id}`);
  await triggerSchedule(db, schedule!.id);
  await runJobs();
  return (sent as { operations: Update[] }[]).flatMap(file => file.operations);
};

const runsOf = (target: DeliveryTarget) =>
  json<DeliveryRun[]>(call('GET', `${deliveries}/${target.id}/runs`));

beforeEach(async () => {
  sent = [];
  onSend = async () => undefined;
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
  for (const [code, fallback_code] of [
    ['en', null],
    ['sv', 'en']
  ] as const) {
    await db.locales.createLocale({
      workspace_id: 'default',
      code,
      label: code,
      fallback_code,
      enabled: true,
      created_at: new Date()
    });
  }
  const channel = (code: string, extra = {}) =>
    post(`${base}/channels`, {
      code,
      label: code,
      locale_codes: [],
      syndication_level: 1,
      ...extra
    });
  await channel('web');
  await channel('stores');
  await channel('nordic', { locale_codes: ['en', 'sv'] });
  group = (
    await post<{ id: string }>(`${base}/attribute-groups`, { code: 'basic', label: 'Basic' })
  ).id;
  const attribute = async (code: string, type: string, extra = {}) =>
    (
      await post<{ id: string }>(`${base}/attributes`, {
        code,
        label: code,
        type,
        config: {},
        group_ids: [group],
        ...extra
      })
    ).id;
  name = await attribute('name', 'text');
  stock = await attribute('stock', 'number');
  slogan = await attribute('slogan', 'text', { localizable: true });
  use = await attribute('use', 'select', {
    config: {
      options: [
        { code: 'outdoor', label: 'Outdoor' },
        { code: 'indoor', label: 'Indoor' }
      ]
    }
  });
  resistance = await attribute('resistance', 'number', { overridable: true });
  const type = await post<{ id: string; default_family_id: string }>(`${base}/entity-types`, {
    code: 'product',
    label: 'Product',
    base_group_ids: [group]
  });
  typeId = type.id;
  familyId = type.default_family_id;
});

afterEach(() => db.core.close());

const MESSAGE = 'Outdoor jackets need at least 10,000 mm';

const on = (attribute_id: string, op: string, rest = {}) => ({
  field: 'attribute',
  attribute_id,
  op,
  ...rest
});
const all = (...conditions: unknown[]) => ({ match: 'all', conditions });

const jacketCheck = ({ check, ...extra }: Record<string, unknown> = {}) => ({
  name: 'Water resistance',
  status: 'active',
  record_filter: all(on(use, 'any_of', { values: ['outdoor'] })),
  locales: ['*'],
  channels: ['web'],
  check: {
    requirement: all(on(resistance, 'range', { min: '10000' })),
    severity: 'blocking',
    message: MESSAGE,
    ...(check as object | undefined)
  },
  ...extra
});

const create = (rule: object, code = 'water') =>
  post<Rule>(`${base}/rules`, { code, entity_type_id: typeId, rule });
const change = (id: string, rule: object) => call('PUT', `${base}/rules/${id}`, { rule });

const product = async (values: Record<string, unknown> = {}, extra = {}) => {
  const { id } = await post<{ id: string }>(`${base}/entities`, {
    entity_type_id: typeId,
    status: 'active',
    ...extra
  });
  for (const [attribute, value] of Object.entries(values)) await set(id, attribute, value);
  return id;
};
const jacket = (mm?: number, extra = {}) =>
  product({ [use]: 'outdoor', ...(mm === undefined ? {} : { [resistance]: mm }) }, extra);

const checksOf = async (id: string, channel = 'web') => {
  const { channels } = await json<{ channels: ChannelReadiness[] }>(
    call('GET', `${base}/entities/${id}/readiness`)
  );
  const found = channels.find(one => one.channel === channel)!;
  return { status: found.status, issues: found.issues.filter(({ code }) => code === 'check') };
};

const historyOf = (id: string) => json(call('GET', `${base}/entities/${id}/history`));

/** The status the record list filters on, once it is up to date. */
const storedStatus = async (id: string) => {
  const evaluator = createReadinessEvaluator({ db, pollIntervalMs: 5 });
  await evaluator.tick();
  return (await db.readiness.listForRoot('default', id)).find(row => row.channel === 'web')?.status;
};

const totals = (rule: object, extra = {}) =>
  post<RuleTotals>(`${base}/rules/preview/totals`, { entity_type_id: typeId, rule, ...extra });
const preview = (rule: object, extra = {}) =>
  post<RulePreview>(`${base}/rules/preview`, { entity_type_id: typeId, rule, ...extra });

describe('a check', () => {
  it('blocks the channels it is for until the value is as required', async () => {
    const id = await jacket(5000);
    const indoor = await product({ [use]: 'indoor' });
    const rule = await create(jacketCheck());
    expect(rule).toMatchObject({ actions: [], problem: null, check: { message: MESSAGE } });

    expect(await checksOf(id)).toMatchObject({
      status: 'blocked',
      issues: [
        {
          severity: 'blocking',
          message: MESSAGE,
          attribute_id: resistance,
          locale: null,
          rule_id: rule.id,
          rule_name: 'Water resistance',
          entity_ids: [id]
        }
      ]
    });
    expect(await checksOf(id, 'stores')).toEqual({ status: 'ready', issues: [] });
    expect(await checksOf(indoor)).toEqual({ status: 'ready', issues: [] });
    expect(await storedStatus(id)).toBe('not_ready');

    await set(id, resistance, 10_000);
    expect(await checksOf(id)).toEqual({ status: 'ready', issues: [] });
    expect(await storedStatus(id)).toBe('ready');
  });

  it('fails without a value, and is on the list of issues of the record', async () => {
    const id = await jacket();
    await create(jacketCheck());
    const { issues } = await json<{ issues: object[] }>(
      call('GET', `${base}/entities/${id}/validation`)
    );
    expect(issues).toEqual([
      {
        attribute_id: resistance,
        locale: null,
        catalog: null,
        channel: 'web',
        code: 'check',
        message: `${MESSAGE} (web)`
      }
    ]);
  });

  it('only warns when it says so', async () => {
    const id = await jacket(1);
    await create(jacketCheck({ check: { severity: 'warning' } }));
    expect(await checksOf(id)).toMatchObject({ status: 'warning', issues: [{ code: 'check' }] });
    expect(await storedStatus(id)).toBe('ready');
  });

  it('is gone once the rule is paused or deleted, and back when it is resumed', async () => {
    const id = await jacket(1);
    const { id: rule } = await create(jacketCheck());
    expect(await storedStatus(id)).toBe('not_ready');
    const setStatus = (status: string) => post(`${base}/rules/${rule}/status`, { status });
    await setStatus('paused');
    expect((await checksOf(id)).issues).toEqual([]);
    expect(await storedStatus(id)).toBe('ready');
    await setStatus('active');
    expect(await storedStatus(id)).toBe('not_ready');
    await json(call('DELETE', `${base}/rules/${rule}`));
    expect(await storedStatus(id)).toBe('ready');
  });

  it('writes nothing and queues no run', async () => {
    const id = await jacket(1);
    const before = {
      values: await db.values.listCandidates('default', [id]),
      history: await historyOf(id)
    };
    const { id: rule } = await create(jacketCheck());
    await change(rule, jacketCheck({ name: 'Renamed' }));
    expect(await db.values.listCandidates('default', [id])).toEqual(before.values);
    expect(await historyOf(id)).toEqual(before.history);
    expect((await db.rules.getRule('default', rule))!.last_run).toBeNull();
    expect((await call('POST', `${base}/rules/${rule}/remove-values`)).status).toBe(400);
  });

  it('judges the variants a channel is sent, with what they inherit', async () => {
    const definition = await post<{ id: string }>(
      `${base}/families/${familyId}/variant-definitions`,
      { code: 'uses', label: 'Names', levels: [{ axes: [name], attributes: [] }] }
    );
    const model = await jacket(undefined, { variant_definition_id: definition.id });
    const variant = (axis: string) =>
      product({}, { parent_id: model, axis_values: { [name]: axis } });
    const good = await variant('Good');
    const bad = await variant('Bad');
    await set(good, resistance, 20_000);
    await create(jacketCheck());
    expect((await checksOf(model)).issues).toMatchObject([{ entity_ids: [bad] }]);
    expect(await totals(jacketCheck())).toMatchObject({ total: 3, matched: 2, failing: 1 });
    // The channel is not sent the model itself
    const { issues } = await json<{ issues: object[] }>(
      call('GET', `${base}/entities/${model}/validation`)
    );
    expect(issues).toEqual([]);
  });

  it('is judged in each language as it is sent, with fallbacks', async () => {
    const sloganCheck = (locales: string[]) =>
      jacketCheck({
        locales,
        channels: ['nordic'],
        check: { requirement: all(on(slogan, 'is_not_empty')) }
      });
    const id = await jacket();
    await create(sloganCheck(['en', 'sv']));
    expect((await checksOf(id, 'nordic')).issues.map(({ locale }) => locale)).toEqual(['en', 'sv']);
    await set(id, slogan, 'Torr', 'sv');
    expect((await checksOf(id, 'nordic')).issues.map(({ locale }) => locale)).toEqual(['en']);
    const other = await jacket();
    await set(other, slogan, 'Dry', 'en');
    expect((await checksOf(other, 'nordic')).issues).toEqual([]);
  });
});

describe('saving a check', () => {
  const refused = async (rule: object) => {
    const response = await call('POST', `${base}/rules`, {
      code: 'water',
      entity_type_id: typeId,
      rule
    });
    expect(response.status).toBe(400);
    return JSON.stringify(await response.json());
  };

  it('refuses what cannot be judged', async () => {
    expect(await refused(jacketCheck({ channels: ['gone'] }))).toContain("'gone' not found");
    expect(await refused(jacketCheck({ locales: ['en'] }))).toContain('varies by locale');
    const localized = { check: { requirement: all(on(slogan, 'is_not_empty')) } };
    expect(await refused(jacketCheck(localized))).toContain('choose which');
    await refused(jacketCheck({ channels: ['*'] }));
    await refused(jacketCheck({ check: { requirement: all() } }));
    await refused(jacketCheck({ check: { message: ' ' } }));
    const action = { kind: 'default', attribute_id: name, value: 'x' };
    await refused(jacketCheck({ mode: 'fill_empty', actions: [action] }));
    await refused(jacketCheck({ mode: 'fill_empty', actions: [], check: null, channels: ['*'] }));
  });

  it('takes back what it answered', async () => {
    const {
      id,
      code: _code,
      entity_type_id: _type,
      problem: _problem,
      ...rest
    } = await create(jacketCheck());
    const response = await change(id, rest);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ check: rest.check, channels: ['web'] });
  });

  it('does not turn into a rule that writes once activated, but a draft does', async () => {
    const writes = {
      name: 'Name',
      status: 'active',
      record_filter: all(),
      locales: ['*'],
      channels: ['*'],
      mode: 'fill_empty',
      actions: [{ kind: 'default', attribute_id: name, value: 'x' }]
    };
    const { id } = await create(jacketCheck());
    expect((await change(id, writes)).status).toBe(400);
    const { id: writer } = await create(writes, 'writer');
    expect((await change(writer, jacketCheck())).status).toBe(400);

    const draft = await post<Rule>(`${base}/rules/drafts`, {
      code: 'draft',
      entity_type_id: typeId,
      draft: {
        name: 'Draft',
        record_filter: all(),
        locales: [],
        channels: [],
        mode: 'fill_empty',
        output: 'write',
        actions: [],
        check: { requirement: all({ field: null }), severity: 'blocking', message: '' }
      }
    });
    expect(draft).toMatchObject({ check: null, draft: { check: { message: '' } } });
    expect((await change(draft.id, jacketCheck())).status).toBe(200);
  });
});

describe('trying a check', () => {
  it('counts what fails and is live, and lists it', async () => {
    const live = await jacket(1);
    const good = await jacket(20_000);
    await deliver(await newTarget());
    const never = await jacket(2);
    await product({ [use]: 'indoor' });

    expect(await totals(jacketCheck())).toMatchObject({
      total: 4,
      done: 4,
      next: null,
      matched: 3,
      failing: 2,
      failing_live: 1,
      set: 0
    });
    // Live in another channel does not count
    expect(await totals(jacketCheck({ channels: ['stores'] }))).toMatchObject({
      failing: 2,
      failing_live: 0
    });

    const { records } = await preview(jacketCheck());
    const failure = (isLive: boolean) => [
      { locale: '*', channel: 'web', catalog: '*', conditions: [0], live: isLive }
    ];
    expect(new Map(records.map(one => [one.entity_id, one.failures]))).toEqual(
      new Map([
        [live, failure(true)],
        [never, failure(false)]
      ])
    );
    const chosen = await preview(jacketCheck(), { entity_ids: [good] });
    expect(chosen.records).toMatchObject([{ matches: true, failures: [], changes: [] }]);
    // Nothing is saved
    expect(await db.rules.listRules('default')).toEqual([]);
  });
});

describe('delivery', () => {
  it('rejects a record that fails, but still updates one that is live', async () => {
    const bad = await jacket(1);
    const good = await jacket(20_000);
    await set(bad, stock, 1);
    const target = await newTarget();
    await deliver(target);
    await create(jacketCheck());

    // The fast path goes by what the target holds
    await set(bad, stock, 5);
    expect(await update(target)).toEqual([
      { operation: 'update', entity_id: bad, values: { [stock]: 5 } }
    ]);

    await deliver(target);
    const [run] = await runsOf(target);
    expect(run).toMatchObject({ status: 'succeeded', records: 1, rejected_records: 1 });
    expect(await db.deliveries.listRejections(run!.id, 10, 0)).toMatchObject([
      { entity_id: bad, field: 'Water resistance', reason: { code: 'check', message: MESSAGE } }
    ]);
    const exported = await json<{ entity_id: string }[]>(
      call('GET', `${base}/channels/web/export?locale=*`)
    );
    expect(exported.map(({ entity_id }) => entity_id)).toEqual([good]);
  });

  it('sends a record that only gets a warning', async () => {
    await jacket(1);
    await create(jacketCheck({ check: { severity: 'warning' } }));
    const target = await newTarget();
    await deliver(target);
    expect((await runsOf(target))[0]).toMatchObject({ records: 1, rejected_records: 0 });
  });

  it('keeps a record that fails out of a release', async () => {
    const bad = await jacket(1);
    const good = await jacket(20_000);
    await create(jacketCheck());
    const { id } = await post<{ id: string }>(`${base}/channels/web/releases`, {
      name: 'Spring',
      locale: '',
      selection: { entity_type_id: typeId, ids: [bad, good] }
    });
    await runJobs();
    const snapshot = JSON.stringify(await db.releases.readSnapshot('default', 'web', '', id));
    expect(snapshot).toContain(good);
    expect(snapshot).not.toContain(bad);
  });
});

describe('what a user cannot read', () => {
  it('is not told by a check, which still keeps the record back', async () => {
    const secret = (
      await post<{ id: string }>(`${base}/attribute-groups`, { code: 'secret', label: 'Secret' })
    ).id;
    await json(call('PATCH', `${base}/attributes/${resistance}`, { group_ids: [secret] }));
    await json(
      call('PATCH', `${base}/entity-types/${typeId}`, { base_group_ids: [group, secret] })
    );
    const id = await jacket(1);
    await create(jacketCheck());
    const target = await newTarget();
    const admin = cookie;

    const user = await db.auth.createUser({
      id: 'limited',
      email: null,
      auth_provider: 'local',
      username: 'limited',
      display_name: 'Limited',
      password_hash: await argon2PasswordHasher.hash('correct horse'),
      is_active: true,
      is_admin: false,
      created_at: new Date(),
      updated_at: new Date()
    });
    const { id: role } = await post<{ id: string }>(`${base}/roles`, {
      label: 'Modeller',
      capabilities: ['workspace.view', 'schema.edit']
    });
    const grant = (role_id: string, attribute_groups: string[] = []) => ({
      role_id,
      catalogs: [],
      locales: [],
      attribute_groups
    });
    await db.workspaces.setMemberGrants(
      'default',
      user.id,
      [grant(role), grant('viewer', [group])],
      new Date()
    );
    const session = await call('POST', '/auth/login', {
      username: 'limited',
      password: 'correct horse'
    });
    cookie = session.headers
      .getSetCookie()
      .map(value => value.split(';')[0])
      .join('; ');
    expect((await checksOf(id)).issues).toEqual([]);
    expect(await totals(jacketCheck())).toMatchObject({
      restricted: true,
      total: 1,
      matched: 0,
      failing: 0
    });
    expect(await preview(jacketCheck())).toMatchObject({ restricted: true, records: [] });
    expect((await preview(jacketCheck(), { entity_ids: [id] })).records).toMatchObject([
      { matches: null, unmet: [], failures: [] }
    ]);

    cookie = admin;
    await deliver(target);
    expect((await runsOf(target))[0]).toMatchObject({ rejected_records: 1 });
  });
});
