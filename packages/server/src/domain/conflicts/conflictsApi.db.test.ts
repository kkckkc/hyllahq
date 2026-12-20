import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../app';
import { argon2PasswordHasher } from '../../auth/argon2PasswordHasher';
import { createAuthProvider } from '../../auth/authProviderRegistry';
import { createJwtTokenService } from '../../auth/jwtTokenService';
import { loadServerConfig } from '../../config';
import type { DatabaseAdapter } from '../../db/database';
import { createTestDatabase } from '../../db/contract-tests/createTestDatabase';
import { createAdminUser } from '../auth/createAdminUser';
import { removeValue, setValue } from '../values/valueService';

const config = loadServerConfig({ JWT_SECRET: 'x'.repeat(32) });
const password = 'correct horse';
const base = '/workspaces/default';
const now = new Date();

let db: DatabaseAdapter;
let app: ReturnType<typeof createApp>;
let admin: string;
let group: string;
let model: string;
let name: string;
let sku: string;

const call = (method: string, path: string, body?: unknown, cookie = admin) =>
  app.request(`/api${path}`, {
    method,
    headers: { 'content-type': 'application/json', cookie },
    body: body === undefined ? undefined : JSON.stringify(body)
  });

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

const path = (attributeId: string, locale = '*') =>
  `${base}/entities/${model}/values/${attributeId}/${locale}/*/*`;

const byHand = (attributeId: string, value: unknown, locale = '*') =>
  call('PUT', path(attributeId, locale), { value });

const fromErp = (attributeId: string, value: unknown, job = 'run-1', locale = '') =>
  setValue(
    db,
    { workspaceId: 'default', job },
    { entityId: model, attributeId, locale, source: 'import:erp' },
    value,
    { skipUnchanged: true }
  );

const fromPlm = (attributeId: string, value: unknown) =>
  setValue(
    db,
    { workspaceId: 'default', job: 'run-plm' },
    { entityId: model, attributeId, source: 'import:plm' },
    value,
    { skipUnchanged: true }
  );

type Conflict = {
  id: string;
  source: string;
  status: string;
  manual_value: unknown;
  upstream_value: unknown;
  revision: string;
  entity: { id: string; title: string };
  attribute: { code: string };
};

const list = async (query = '', cookie = admin) => {
  const response = await call('GET', `${base}/conflicts${query}`, undefined, cookie);
  expect(response.status).toBe(200);
  return (await response.json()) as { items: Conflict[]; total: number };
};

const open = async () => (await list()).items;

const resolve = (
  { id, revision }: Pick<Conflict, 'id' | 'revision'>,
  resolution: string,
  cookie = admin
) => call('POST', `${base}/conflicts/${id}/resolve`, { resolution, revision }, cookie);

const shown = async (attributeId: string, locale = '*') =>
  (
    (await (await call('GET', path(attributeId, locale))).json()) as {
      value: unknown;
    }
  ).value;

beforeEach(async () => {
  db = await createTestDatabase();
  await createAdminUser(db, argon2PasswordHasher, {
    username: 'admin',
    password
  });
  app = createApp({
    passwordHasher: argon2PasswordHasher,
    db,
    config,
    authProvider: createAuthProvider('local', {
      db,
      passwordHasher: argon2PasswordHasher
    }),
    tokenService: createJwtTokenService(config.jwt)
  });
  admin = await login('admin');
  await db.locales.createLocale({
    workspace_id: 'default',
    code: 'en',
    label: 'en',
    fallback_code: null,
    enabled: true,
    created_at: now
  });

  const typeId = randomUUID();
  const familyId = randomUUID();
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
  group = randomUUID();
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
  model = randomUUID();
  await db.entities.createEntity({
    id: model,
    workspace_id: 'default',
    entity_type_id: typeId,
    family_id: familyId,
    parent_id: null,
    variant_definition_id: null,
    axis_key: null,
    status: 'draft',
    created_at: now,
    updated_at: now
  });
  const attribute = async (body: Record<string, unknown>) =>
    (
      (await (
        await call('POST', `${base}/attributes`, {
          group_ids: [group],
          ...body
        })
      ).json()) as { id: string }
    ).id;
  name = await attribute({
    code: 'name',
    label: 'Name',
    type: 'text',
    config: {},
    localizable: true
  });
  sku = await attribute({
    code: 'sku',
    label: 'SKU',
    type: 'text',
    config: {}
  });
});

afterEach(() => db.core.close());

describe('conflict detection', () => {
  it('raises a conflict when an upstream change hits a value set by hand', async () => {
    await fromErp(sku, 'E-1');
    await byHand(sku, 'by hand');
    // A hand edit over an upstream value is a choice, not a conflict
    expect(await open()).toEqual([]);

    await fromErp(sku, 'E-2', 'run-2');
    const [conflict] = await open();
    expect(conflict).toMatchObject({
      attribute: { code: 'sku' },
      locale: '*',
      channel: '*',
      source: 'import:erp',
      manual_value: 'by hand',
      upstream_value: 'E-2',
      job: 'run-2',
      status: 'open',
      manual_provenance: { source: 'ui', actor: { name: 'admin' } },
      upstream_provenance: { source: 'import:erp', job: 'run-2' }
    });
    // The value set by hand still shows, with the conflict to review
    expect(await (await call('GET', path(sku))).json()).toMatchObject({
      value: 'by hand',
      conflicts: [{ source: 'import:erp', value: 'E-2', conflict_id: conflict!.id }]
    });
  });

  it('raises one when an upstream source first writes over a value set by hand', async () => {
    await byHand(name, 'Chair', 'en');
    await fromErp(name, 'Stool', 'run-1', 'en');
    expect(await open()).toMatchObject([{ locale: 'en', upstream_value: 'Stool' }]);
    // Nothing to review when upstream agrees
    await byHand(sku, 'S-1');
    await fromErp(sku, 'S-1');
    expect(await open()).toHaveLength(1);
  });

  it('keeps one open conflict per source and address, updated by further changes', async () => {
    await byHand(sku, 'by hand');
    await fromErp(sku, 'E-1');
    await fromErp(sku, 'E-2', 'run-2');
    // Sent again unchanged, as a reapplied import does
    await fromErp(sku, 'E-2', 'run-3');
    expect(await open()).toMatchObject([{ upstream_value: 'E-2', job: 'run-2' }]);
    expect(await list('?job=run-2')).toMatchObject({ total: 1 });
    expect(await (await call('GET', `${base}/conflicts/count`)).json()).toEqual({ open: 1 });
  });

  it('closes a conflict as superseded when it no longer holds', async () => {
    await byHand(sku, 'by hand');
    await fromErp(sku, 'E-1');
    await byHand(sku, 'E-1');
    expect(await open()).toEqual([]);
    expect(await list('?status=superseded')).toMatchObject({ total: 1 });

    await byHand(sku, 'by hand again');
    await fromErp(sku, 'E-2');
    await removeValue(
      db,
      { workspaceId: 'default' },
      { entityId: model, attributeId: sku, source: 'import:erp' }
    );
    expect(await open()).toEqual([]);
  });

  it('follows a hand edit that still differs from upstream', async () => {
    await byHand(sku, 'by hand');
    await fromErp(sku, 'E-1');
    await byHand(sku, 'by hand, edited');
    expect(await open()).toMatchObject([
      { manual_value: 'by hand, edited', upstream_value: 'E-1' }
    ]);
  });

  it('flags an owning upstream source that takes over from a value set by hand', async () => {
    await call('PATCH', `${base}/attributes/${sku}`, {
      sources: ['import:erp', 'ui']
    });
    await fromErp(sku, 'E-1');
    // A hand edit loses to the owner straight away, but stays to review on the next change
    await call('PATCH', `${base}/attributes/${sku}`, {
      sources: ['ui', 'import:erp']
    });
    await byHand(sku, 'by hand');
    await call('PATCH', `${base}/attributes/${sku}`, {
      sources: ['import:erp', 'ui']
    });
    await fromErp(sku, 'E-2');

    expect(await shown(sku)).toBe('E-2');
    const [conflict] = await open();
    expect(await (await call('GET', path(sku))).json()).toMatchObject({
      conflicts: [{ source: 'ui', value: 'by hand', conflict_id: conflict!.id }]
    });
  });
});

describe('conflict review', () => {
  const raise = async () => {
    await byHand(sku, 'by hand');
    await fromErp(sku, 'E-1');
    return (await open())[0]!;
  };

  it('accepts the upstream value, setting the value set by hand aside', async () => {
    const conflict = await raise();
    const response = await resolve(conflict, 'accept');
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      status: 'accepted',
      resolved_by: { name: 'admin' },
      resolved_at: expect.any(String)
    });
    expect(await shown(sku)).toBe('E-1');
    const candidates = (await (
      await call('GET', `${base}/entities/${model}/value-candidates`)
    ).json()) as { source: string; state: string; value: unknown }[];
    expect(candidates).toContainEqual(
      expect.objectContaining({
        source: 'ui',
        state: 'rejected',
        value: 'by hand'
      })
    );
    expect(await list('?status=accepted')).toMatchObject({ total: 1 });
  });

  it('rejects the upstream value, which stays rejected until upstream changes again', async () => {
    const conflict = await raise();
    expect((await resolve(conflict, 'reject')).status).toBe(200);
    expect(await shown(sku)).toBe('by hand');

    expect(await fromErp(sku, 'E-1', 'run-2')).toBe(false);
    expect(await open()).toEqual([]);

    await fromErp(sku, 'E-2', 'run-3');
    expect(await open()).toMatchObject([{ upstream_value: 'E-2', job: 'run-3' }]);
  });

  it('keeps the value set by hand over an owning source when rejected', async () => {
    await call('PATCH', `${base}/attributes/${sku}`, {
      sources: ['import:erp', 'ui']
    });
    await call('PATCH', `${base}/attributes/${sku}`, {
      sources: ['ui', 'import:erp']
    });
    await byHand(sku, 'by hand');
    await call('PATCH', `${base}/attributes/${sku}`, {
      sources: ['import:erp', 'ui']
    });
    await fromErp(sku, 'E-1');
    expect(await shown(sku)).toBe('E-1');

    const [conflict] = await open();
    expect((await resolve(conflict!, 'reject')).status).toBe(200);
    expect(await shown(sku)).toBe('by hand');
  });

  it('dismisses a conflict, leaving both values to precedence', async () => {
    const conflict = await raise();
    expect(await (await resolve(conflict, 'dismiss')).json()).toMatchObject({
      status: 'dismissed'
    });
    expect(await shown(sku)).toBe('by hand');
    expect(await (await call('GET', path(sku))).json()).toMatchObject({
      conflicts: [{ source: 'import:erp', conflict_id: null }]
    });
  });

  it('records the review in the history of the record', async () => {
    const conflict = await raise();
    await resolve(conflict, 'accept');
    const changes = await db.values.listChanges('default', 0, Number.MAX_SAFE_INTEGER);
    expect(changes.at(-1)).toMatchObject({
      entity_id: model,
      source: 'ui',
      old_state: 'active',
      new_state: 'rejected'
    });
  });

  it('records a dismissal in history and audit, leaving the candidates as they are', async () => {
    const conflict = await raise();
    const candidates = () => db.values.listCandidates('default', [model]);
    const before = await candidates();
    const head = await db.events.headSequence('default');

    expect((await resolve(conflict, 'dismiss')).status).toBe(200);

    expect(await candidates()).toEqual(before);
    expect(await shown(sku)).toBe('by hand');
    const get = async (url: string) => (await call('GET', `${base}${url}`)).json();
    const sequence = await db.events.headSequence('default');
    expect(sequence).toBe(head + 1);
    const key = `${sku}||||import:erp`;
    const values = { manual_value: 'by hand', upstream_value: 'E-1' };
    expect(await get(`/entities/${model}/history/${sequence}`)).toMatchObject({
      version: {
        actor: expect.any(String),
        message: 'Dismissed the conflict with the value from import:erp'
      },
      changes: [
        {
          kind: 'conflict',
          target_key: key,
          old_value: { status: 'open', ...values },
          new_value: { status: 'dismissed', ...values }
        }
      ]
    });
    const admins = await db.auth.getUserByUsername('admin');
    expect(await get(`/audit?entity_id=${model}&limit=1`)).toMatchObject({
      items: [
        {
          sequence,
          actor: admins!.id,
          target_kind: 'value',
          target_id: sku,
          old_value: { locale: '', channel: '', source: 'import:erp', status: 'open' },
          new_value: { locale: '', channel: '', source: 'import:erp', status: 'dismissed' }
        }
      ]
    });
    expect(await get(`/events?after=${head}`)).toMatchObject({ events: [], position: sequence });

    const restored = await call('POST', `${base}/entities/${model}/history/${head}/restore`);
    expect(await restored.json()).toEqual({ sequence: null });
  });

  it('refuses a conflict that is resolved already or has changed', async () => {
    const conflict = await raise();
    expect((await resolve(conflict, 'dismiss')).status).toBe(200);
    expect((await resolve(conflict, 'accept')).status).toBe(409);
    expect((await resolve({ id: 'missing', revision: '' }, 'accept')).status).toBe(404);
    expect((await resolve(conflict, 'maybe')).status).toBe(400);
  });

  const reviewState = async () => ({
    open: await open(),
    candidates: await db.values.listCandidates('default', [model])
  });

  it.each([
    ['upstream value', () => fromErp(sku, 'E-2', 'run-2')],
    ['value set by hand', () => byHand(sku, 'by hand, edited')]
  ])('refuses a decision made before the %s changed', async (_, change) => {
    const reviewed = await raise();
    await change();
    const before = await reviewState();
    expect(before.open).toMatchObject([{ id: reviewed.id }]);

    for (const resolution of ['accept', 'reject', 'dismiss']) {
      expect((await resolve(reviewed, resolution)).status).toBe(409);
    }
    expect(await reviewState()).toEqual(before);
    expect((await resolve(before.open[0]!, 'accept')).status).toBe(200);
  });

  it('gives the record the revision of the conflict, unchanged by the same value again', async () => {
    const reviewed = await raise();
    await fromErp(sku, 'E-1', 'run-2');
    const read = (await (await call('GET', path(sku))).json()) as {
      conflicts: { conflict_id: string; conflict_revision: string }[];
    };
    expect(read.conflicts).toMatchObject([
      { conflict_id: reviewed.id, conflict_revision: reviewed.revision }
    ]);
    expect((await resolve(reviewed, 'accept')).status).toBe(200);
  });

  it('holds reviewers to the records, locales and attributes they can reach', async () => {
    await byHand(name, 'Chair', 'en');
    await fromErp(name, 'Stool', 'run-1', 'en');
    const conflict = (await open())[0]!;

    const other = randomUUID();
    await db.attributes.createGroup({
      id: other,
      workspace_id: 'default',
      code: 'other',
      label: 'Other',
      scope_kind: 'global',
      scope_id: null,
      sort_order: 0,
      sources: null,
      created_at: now,
      updated_at: now
    });
    const user = async (username: string, role: string, attribute_groups: string[]) => {
      const created = await db.auth.createUser({
        id: randomUUID(),
        username,
        email: null,
        display_name: username,
        auth_provider: 'local',
        password_hash: await argon2PasswordHasher.hash(password),
        is_active: true,
        is_admin: false,
        created_at: now,
        updated_at: now
      });
      await db.workspaces.setMemberGrants(
        'default',
        created.id,
        [{ role_id: role, catalogs: [], locales: [], attribute_groups }],
        now
      );
      return login(username);
    };

    const outsider = await user('outsider', 'editor', [other]);
    expect((await list('', outsider)).total).toBe(0);
    expect((await resolve(conflict, 'accept', outsider)).status).toBe(403);

    const viewer = await user('viewer', 'viewer', []);
    expect((await list('', viewer)).total).toBe(1);
    expect((await resolve(conflict, 'accept', viewer)).status).toBe(403);

    const editor = await user('editor', 'editor', [group]);
    expect((await resolve(conflict, 'dismiss', editor)).status).toBe(200);

    // The decision holds both values, so history shows it only to those who can read them
    const version = `${base}/entities/${model}/history/${await db.events.headSequence('default')}`;
    const changes = async (cookie: string) =>
      (
        (await (await call('GET', version, undefined, cookie)).json()) as {
          changes: unknown[];
        }
      ).changes;
    expect(await changes(viewer)).toMatchObject([{ kind: 'conflict' }]);
    expect(await changes(outsider)).toEqual([]);
  });
});

describe('using upstream with more than one source', () => {
  const raise = async (erp = 'E-1', plm = 'P-1') => {
    await byHand(sku, 'by hand');
    await fromErp(sku, erp);
    await fromPlm(sku, plm);
    const conflicts = await open();
    const from = (source: string) => conflicts.find(conflict => conflict.source === source)!;
    return { erp: from('import:erp'), plm: from('import:plm') };
  };

  const setSources = async (sources: string[]) =>
    expect((await call('PATCH', `${base}/attributes/${sku}`, { sources })).status).toBe(200);

  const expectRefused = async (conflict: Conflict, reason: string) => {
    const response = await resolve(conflict, 'accept');
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ message: expect.stringContaining(reason) });
    expect(await shown(sku)).toBe('by hand');
    expect(await list()).toMatchObject({ total: 2 });
  };

  it('refuses a source that loses a tie, and accepts the one that wins it', async () => {
    const { erp, plm } = await raise();
    await expectRefused(
      plm,
      'import:erp has the same precedence as import:plm and comes first by name. ' +
        'Choose Keep mine for import:erp first'
    );
    expect((await resolve(erp, 'accept')).status).toBe(200);
    expect(await shown(sku)).toBe('E-1');
  });

  it('accepts the losing source once the other value is rejected', async () => {
    const { erp, plm } = await raise();
    expect((await resolve(erp, 'reject')).status).toBe(200);
    expect((await resolve(plm, 'accept')).status).toBe(200);
    expect(await shown(sku)).toBe('P-1');
  });

  it('refuses a source that another takes precedence over', async () => {
    await setSources(['ui', 'import:plm', 'import:erp']);
    const { erp, plm } = await raise();
    await expectRefused(erp, 'import:plm takes precedence over import:erp');
    expect((await resolve(plm, 'accept')).status).toBe(200);
    expect(await shown(sku)).toBe('P-1');
  });

  it('refuses a source that may no longer write the attribute', async () => {
    const { erp } = await raise();
    await setSources(['ui', 'import:plm']);
    await expectRefused(erp, 'does not let import:erp write it');
  });

  it('accepts either source when both hold the same value', async () => {
    const { plm } = await raise('same', 'same');
    expect((await resolve(plm, 'accept')).status).toBe(200);
    expect(await shown(sku)).toBe('same');
  });
});
