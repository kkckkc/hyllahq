import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../app';
import { argon2PasswordHasher } from '../../auth/argon2PasswordHasher';
import { createAuthProvider } from '../../auth/authProviderRegistry';
import { createJwtTokenService } from '../../auth/jwtTokenService';
import { loadServerConfig } from '../../config';
import { createTestDatabase } from '../../db/contract-tests/createTestDatabase';
import type { DatabaseAdapter } from '../../db/database';
import { createAdminUser } from '../auth/createAdminUser';
import type { EmailMessage } from '../email/emailDelivery';
import { createEmailJobs, createEmailSender } from '../email/emailJobs';

const config = loadServerConfig({
  JWT_SECRET: 'x'.repeat(32),
  EMAIL_PROVIDER: 'log',
  EMAIL_FROM: 'hyllahq@example.com',
  PUBLIC_APP_URL: 'http://pim.test'
});
const password = 'correct horse';
const base = '/workspaces/default';
const now = new Date();

let db: DatabaseAdapter;
let app: ReturnType<typeof createApp>;
let admin: string;
let sku: string;
let nameId: string;
let typeId: string;
let familyId: string;
let boot: string;
let shoe: string;
let other: string;
let acme: { id: string };
let acmeUser: string;
let rivalUser: string;
let outbox: EmailMessage[];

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

const createSupplierUser = async (username: string, supplierId: string) => {
  const user = await db.auth.createUser({
    id: randomUUID(),
    username,
    email: `${username}@example.com`,
    display_name: username,
    auth_provider: 'local',
    password_hash: await argon2PasswordHasher.hash(password),
    is_active: true,
    is_admin: false,
    created_at: now,
    updated_at: now
  });
  await db.suppliers.addSupplierUser(supplierId, user.id, now);
  return login(username);
};

const createRecord = async () => {
  const id = randomUUID();
  await db.entities.createEntity({
    id,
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
  return id;
};

const createSupplier = async (code: string, name: string) =>
  (await (await call('POST', `${base}/suppliers`, { code, name })).json()) as { id: string };

const createRequest = async (supplierId: string, extra: Record<string, unknown> = {}) => {
  const response = await call('POST', `${base}/suppliers/${supplierId}/requests`, {
    name: 'Spring range',
    instructions: 'Fill in all',
    due_date: '2027-03-01',
    attribute_ids: [sku, nameId],
    locales: ['en'],
    ...extra
  });
  expect(response.status).toBe(201);
  return (await response.json()) as { id: string };
};

const live = async (entity: string, attribute: string, locale = '*') =>
  (
    (await (
      await call('GET', `${base}/entities/${entity}/values/${attribute}/${locale}/*/*`)
    ).json()) as {
      value?: unknown;
    }
  ).value ?? null;

/** Sends what is queued, as the job server would. */
const deliver = async () => {
  const sender = createEmailSender(config.email!, {
    name: 'test',
    send: async message => {
      outbox.push(message);
      return { id: 'sent' };
    }
  });
  const jobs = createEmailJobs(db, sender);
  for (const run of (await db.jobs.listRuns({ limit: 100, offset: 0 })).items.reverse()) {
    if (run.status !== 'queued') continue;
    const job = jobs.find(definition => definition.type === run.job_type)!;
    await job.handler({
      runId: run.id,
      payload: job.payloadSchema.parse(run.payload),
      attempt: 1,
      signal: new AbortController().signal,
      workspaceId: null,
      createdBy: null,
      checkpoint: null,
      commitChunk: async () => {}
    });
    await db.jobs.cancelQueuedRun(run.id, new Date());
  }
};

beforeEach(async () => {
  outbox = [];
  db = await createTestDatabase();
  await createAdminUser(db, argon2PasswordHasher, { username: 'admin', password });
  app = createApp({
    passwordHasher: argon2PasswordHasher,
    db,
    config,
    authProvider: createAuthProvider('local', { db, passwordHasher: argon2PasswordHasher }),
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
  typeId = randomUUID();
  familyId = randomUUID();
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
  const attribute = async (body: Record<string, unknown>) =>
    (
      (await (
        await call('POST', `${base}/attributes`, { group_ids: [group], ...body })
      ).json()) as {
        id: string;
      }
    ).id;
  nameId = await attribute({
    code: 'name',
    label: 'Name',
    type: 'text',
    config: {},
    localizable: true
  });
  sku = await attribute({ code: 'sku', label: 'SKU', type: 'text', config: {} });

  [boot, shoe, other] = [await createRecord(), await createRecord(), await createRecord()];
  acme = await createSupplier('acme', 'Acme');
  const rival = await createSupplier('rival', 'Rival');
  await call('PUT', `${base}/suppliers/${acme.id}/products`, { entity_ids: [boot, shoe] });
  await call('PUT', `${base}/suppliers/${rival.id}/products`, { entity_ids: [other] });
  acmeUser = await createSupplierUser('acme-user', acme.id);
  rivalUser = await createSupplierUser('rival-user', rival.id);
});

afterEach(async () => {
  await db.core.close();
});

describe('supplier portal', () => {
  it('keeps suppliers out of the workspace and tells the web app', async () => {
    const me = await (await call('GET', '/auth/me', undefined, acmeUser)).json();
    expect(me).toMatchObject({ supplier_only: true, is_admin: false });
    expect((await call('GET', `${base}/entities`, undefined, acmeUser)).status).toBe(403);
    expect((await call('GET', `${base}/suppliers`, undefined, acmeUser)).status).toBe(403);
    expect(await (await call('GET', '/auth/me')).json()).toMatchObject({ supplier_only: false });
    // Someone who is no supplier has no portal
    expect((await call('GET', '/supplier/requests')).status).toBe(403);
  });

  it('shows a supplier only its own requests and records', async () => {
    const request = await createRequest(acme.id);
    expect(await (await call('GET', '/supplier/requests', undefined, acmeUser)).json()).toEqual([
      expect.objectContaining({
        id: request.id,
        supplier_name: 'Acme',
        product_count: 2,
        sent_count: 0,
        due_date: '2027-03-01'
      })
    ]);
    expect(await (await call('GET', '/supplier/requests', undefined, rivalUser)).json()).toEqual(
      []
    );
    expect(
      (await call('GET', `/supplier/requests/${request.id}`, undefined, rivalUser)).status
    ).toBe(404);

    const detail = await (
      await call('GET', `/supplier/requests/${request.id}`, undefined, acmeUser)
    ).json();
    expect(detail.products.map((product: { id: string }) => product.id).sort()).toEqual(
      [boot, shoe].sort()
    );
    expect(detail.attributes.map((attribute: { code: string }) => attribute.code).sort()).toEqual([
      'name',
      'sku'
    ]);
  });

  it('refuses a request for records the supplier does not hold', async () => {
    const response = await call('POST', `${base}/suppliers/${acme.id}/requests`, {
      name: 'Sneaky',
      attribute_ids: [sku],
      entity_ids: [other]
    });
    expect(response.status).toBe(400);
  });

  it('sends values for review, returns rejections with the reason and applies approved ones', async () => {
    const request = await createRequest(acme.id);
    const items = [
      { attribute_id: sku, locale: '*', value: 'BOOT-1' },
      { attribute_id: nameId, locale: 'en', value: 'Boot' }
    ];
    const submit = (cookie = acmeUser, entity = boot, body = items) =>
      call(
        'POST',
        `/supplier/requests/${request.id}/submit`,
        { entity_id: entity, items: body },
        cookie
      );

    // Checked without being sent
    expect(
      await (
        await call(
          'POST',
          `/supplier/requests/${request.id}/validate`,
          { entity_id: boot, items },
          acmeUser
        )
      ).json()
    ).toEqual({ errors: {} });
    expect(await live(boot, sku)).toBeNull();

    // Only what was asked for, only for records of the request
    expect(
      (await submit(acmeUser, boot, [{ attribute_id: randomUUID(), locale: '*', value: 'x' }]))
        .status
    ).toBe(400);
    expect(
      (await submit(acmeUser, boot, [{ attribute_id: nameId, locale: 'sv', value: 'x' }])).status
    ).toBe(400);
    expect((await submit(acmeUser, other)).status).toBe(404);
    expect((await submit(rivalUser)).status).toBe(404);

    const sent = await submit();
    expect(sent.status).toBe(200);
    expect(await sent.json()).toEqual({ status: 'pending' });
    // Nothing is applied before it is reviewed
    expect(await live(boot, sku)).toBeNull();
    expect((await submit()).status).toBe(409);

    const pending = (await (
      await call('GET', `${base}/change-requests?status=pending`)
    ).json()) as { items: { id: string; title: string; author: { name: string } }[] };
    expect(pending.items).toHaveLength(1);
    expect(pending.items[0]).toMatchObject({
      title: 'Acme: Spring range',
      author: { name: 'acme-user' }
    });

    expect(
      (
        await call('POST', `${base}/change-requests/${pending.items[0]!.id}/reject`, {
          comment: 'The name is missing the size'
        })
      ).status
    ).toBe(200);
    const rejected = await (
      await call('GET', `/supplier/requests/${request.id}`, undefined, acmeUser)
    ).json();
    expect(rejected).toMatchObject({ sent_count: 1, rejected_count: 1 });
    expect(
      rejected.products.find((product: { id: string }) => product.id === boot).submission
    ).toMatchObject({ status: 'rejected', comment: 'The name is missing the size' });

    const again = await submit(acmeUser, boot, [
      { attribute_id: sku, locale: '*', value: 'BOOT-1' },
      { attribute_id: nameId, locale: 'en', value: 'Boot, size 42' }
    ]);
    expect(await again.json()).toEqual({ status: 'pending' });
    const open = (await (await call('GET', `${base}/change-requests?status=pending`)).json()) as {
      items: { id: string }[];
    };
    expect(open.items).toHaveLength(1);
    expect(
      (await call('POST', `${base}/change-requests/${open.items[0]!.id}/approve`, {})).status
    ).toBe(200);
    expect(await live(boot, sku)).toBe('BOOT-1');
    expect(await live(boot, nameId, 'en')).toBe('Boot, size 42');

    // The record now shows what is set
    const detail = await (
      await call('GET', `/supplier/requests/${request.id}`, undefined, acmeUser)
    ).json();
    expect(detail).toMatchObject({ sent_count: 1, rejected_count: 0 });
  });

  it('refuses values for a closed request', async () => {
    const request = await createRequest(acme.id);
    expect(
      (await call('POST', `${base}/suppliers/${acme.id}/requests/${request.id}/close`, {})).status
    ).toBe(200);
    const response = await call(
      'POST',
      `/supplier/requests/${request.id}/submit`,
      { entity_id: boot, items: [{ attribute_id: sku, locale: '*', value: 'x' }] },
      acmeUser
    );
    expect(response.status).toBe(409);
  });

  it('gives the team a file template', async () => {
    const request = await createRequest(acme.id);
    const template = (await (
      await call('GET', `${base}/suppliers/${acme.id}/requests/${request.id}/template`)
    ).json()) as { filename: string; content: string };
    const [header, ...rows] = template.content.trim().split('\r\n');
    expect(header).toBe('id,title,name [en],sku');
    expect(rows.map(row => row.split(',')[0]).sort()).toEqual([boot, shoe].sort());
  });

  it('invites a person to a supplier, apart from the members of the workspace', async () => {
    const created = await call('POST', `${base}/suppliers/${acme.id}/invites`, {
      email: 'New.Person@example.com'
    });
    expect(created.status).toBe(201);
    expect(await (await call('GET', `${base}/invites`)).json()).toEqual([]);
    expect(await (await call('GET', `${base}/suppliers/${acme.id}/users`)).json()).toMatchObject({
      invites: [{ email: 'new.person@example.com', status: 'pending' }]
    });

    await deliver();
    const token = /#([\w-]+)/.exec(outbox.at(-1)!.text)![1]!;
    const accepted = await app.request('/api/auth/invites/accept', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ token, name: 'Sanna Virtanen', password: 'orange-kettle-42' })
    });
    expect(accepted.status).toBe(200);
    const cookie = accepted.headers
      .getSetCookie()
      .map(value => value.split(';')[0])
      .join('; ');
    expect(await (await call('GET', '/auth/me', undefined, cookie)).json()).toMatchObject({
      supplier_only: true
    });
    const user = (await db.auth.getUserByEmail('new.person@example.com'))!;
    expect(await db.workspaces.listUserGrants(user.id)).toEqual([]);
    expect((await db.suppliers.listSuppliersOfUser(user.id)).map(s => s.code)).toEqual(['acme']);
  });
});
