import { randomUUID } from 'node:crypto';
import type { PortalFilePreview } from '@hyllahq/api-types/supplierPortalContract';
import ExcelJS from 'exceljs';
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
let numberId: string;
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

const previewFile = (
  requestId: string,
  file: File,
  cookie = acmeUser,
  choice?: { sheet: string; headerRow: number }
) => {
  const form = new FormData();
  form.set('file', file);
  if (choice) {
    form.set('sheet', choice.sheet);
    form.set('header_row', String(choice.headerRow));
  }
  return app.request(`/api/supplier/requests/${requestId}/file/preview`, {
    method: 'POST',
    headers: { cookie },
    body: form
  });
};

const csv = (text: string) => new File([text], 'template.csv', { type: 'text/csv' });

const submitRows = (requestId: string, rows: unknown[], cookie = acmeUser) =>
  call('POST', `/supplier/requests/${requestId}/file/submit`, { rows }, cookie);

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

  numberId = await attribute({
    code: 'weight',
    label: 'Weight',
    type: 'number',
    config: { decimals: 2 }
  });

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

  it('previews a template, reports row errors and sends only valid rows for approval', async () => {
    const request = await createRequest(acme.id, { attribute_ids: [sku, nameId, numberId] });
    const path = `/supplier/requests/${request.id}`;
    const downloaded = await call('GET', `${path}/template`, undefined, acmeUser);
    expect(await downloaded.json()).toMatchObject({
      content: expect.stringContaining('id,title,name [en],sku,weight')
    });
    expect((await call('GET', `${path}/template`, undefined, rivalUser)).status).toBe(404);

    const file = csv(
      `id,title,weight,name [en],sku\n${boot},Boot,"12,5",Boot,BOOT-1\n\n${shoe},Shoe,nope,Shoe,SHOE-1\n${other},Other,1,Other,OTHER\n`
    );
    const response = await previewFile(request.id, file);
    expect(response.status).toBe(200);
    const preview: PortalFilePreview = await response.json();
    expect(preview.file_errors).toEqual([]);
    expect(preview.rows.map(row => [row.row, row.status])).toEqual([
      [2, 'ready'],
      [4, 'error'],
      [5, 'error']
    ]);
    expect(preview.rows[0]?.items).toContainEqual({
      attribute_id: numberId,
      locale: '*',
      value: 12.5
    });
    expect(preview.rows[1]?.errors[0]?.column).toBe('weight');
    expect(preview.rows[2]?.errors[0]?.column).toBe('id');
    expect(await live(boot, sku)).toBeNull();
    expect(
      (await (await call('GET', `${base}/change-requests?status=pending`)).json()).items
    ).toEqual([]);

    const sent = await submitRows(
      request.id,
      preview.rows.filter(row => row.status === 'ready')
    );
    expect(await sent.json()).toEqual([{ row: 2, entity_id: boot, status: 'pending', errors: [] }]);
    expect(await live(boot, sku)).toBeNull();
    expect(await live(shoe, sku)).toBeNull();
    const pending = (await (await call('GET', `${base}/change-requests?status=pending`)).json())
      .items;
    expect(pending).toHaveLength(1);
    expect(
      (await call('POST', `${base}/change-requests/${pending[0].id}/approve`, {})).status
    ).toBe(200);
    expect(await live(boot, numberId)).toBe(12.5);
    expect(await live(boot, nameId, 'en')).toBe('Boot');
    expect(await live(shoe, sku)).toBeNull();
  });

  it('reads an Excel sheet and header row, preserving worksheet row numbers', async () => {
    const request = await createRequest(acme.id);
    const book = new ExcelJS.Workbook();
    book.addWorksheet('Cover').addRow(['Instructions']);
    const sheet = book.addWorksheet('Products');
    sheet.addRow(['Data request']);
    sheet.addRow(['id', 'title', 'sku', 'name [en]']);
    sheet.getCell('A5').value = boot;
    sheet.getCell('C5').value = 'BOOT';
    sheet.getCell('A6').value = shoe;
    const file = new File([new Uint8Array(await book.xlsx.writeBuffer())], 'template.xlsx');
    const first = await (await previewFile(request.id, file)).json();
    expect(first).toMatchObject({
      sheets: ['Cover', 'Products'],
      sheet: 'Cover',
      file_errors: expect.any(Array)
    });
    expect(first.file_errors).toHaveLength(1);
    const response = await previewFile(request.id, file, acmeUser, {
      sheet: 'Products',
      headerRow: 2
    });
    expect(response.status).toBe(200);
    const preview: PortalFilePreview = await response.json();
    expect(preview).toMatchObject({ sheet: 'Products', header_row: 2, file_errors: [] });
    expect(preview.rows).toMatchObject([
      { row: 5, status: 'ready', items: [{ attribute_id: sku, locale: '*', value: 'BOOT' }] },
      { row: 6, status: 'skipped', items: [] }
    ]);
  });

  it('limits previews and confirmed rows to the request and current assignments', async () => {
    const request = await createRequest(acme.id, { entity_ids: [boot], attribute_ids: [sku] });
    const file = csv(`id,title,sku\n${boot},Boot,BOOT\n${shoe},Shoe,SHOE\n`);
    expect((await previewFile(request.id, file, rivalUser)).status).toBe(404);
    expect((await previewFile(request.id, file, admin)).status).toBe(403);
    const unknown = await (await previewFile(request.id, csv('id,title,weight\n'))).json();
    expect(unknown.file_errors).toHaveLength(1);
    const duplicate = await (
      await previewFile(request.id, csv(`id,title,sku\n${boot},Boot,1\n${boot},Boot,2\n`))
    ).json();
    expect(duplicate.rows.map((row: { status: string }) => row.status)).toEqual(['error', 'error']);
    const preview: PortalFilePreview = await (await previewFile(request.id, file)).json();
    expect(preview.rows.map(row => row.status)).toEqual(['ready', 'error']);
    const bad = await submitRows(request.id, [
      {
        row: 2,
        entity_id: boot,
        items: [{ attribute_id: nameId, locale: 'en', value: 'Unrequested' }]
      },
      { row: 3, entity_id: shoe, items: [{ attribute_id: sku, locale: '*', value: 'Unrequested' }] }
    ]);
    expect((await bad.json()).map((row: { status: string }) => row.status)).toEqual([
      'error',
      'error'
    ]);
    expect((await submitRows(request.id, [preview.rows[0]], rivalUser)).status).toBe(404);
    await call('PUT', `${base}/suppliers/${acme.id}/products`, { entity_ids: [shoe] });
    const removed = await submitRows(request.id, [preview.rows[0]]);
    expect(await removed.json()).toMatchObject([{ status: 'error' }]);
    const removedPreview = await (await previewFile(request.id, file)).json();
    expect(removedPreview.rows.map((row: { status: string }) => row.status)).toEqual([
      'error',
      'error'
    ]);
    expect(
      (await (await call('GET', `/supplier/requests/${request.id}`, undefined, acmeUser)).json())
        .products
    ).toEqual([]);
    await call('POST', `${base}/suppliers/${acme.id}/requests/${request.id}/close`, {});
    expect((await previewFile(request.id, file)).status).toBe(409);
    expect((await submitRows(request.id, [preview.rows[0]])).status).toBe(409);
  });

  it('revalidates each confirmed row and reports ownership and locale errors', async () => {
    const request = await createRequest(acme.id);
    const wrongLocale = await (await previewFile(request.id, csv('id,title,name [sv]\n'))).json();
    expect(wrongLocale.file_errors).toEqual(["Column 'name [sv]' was not requested"]);
    const duplicate = await (await previewFile(request.id, csv('id,title,sku,sku\n'))).json();
    expect(duplicate.file_errors).toEqual(["Column 'sku' appears twice"]);
    const preview: PortalFilePreview = await (
      await previewFile(
        request.id,
        csv(`id,title,sku,name [en]\n${boot},Boot,BOOT,New boot\n${shoe},Shoe,,New shoe\n`)
      )
    ).json();
    expect(preview.rows.map(row => row.status)).toEqual(['ready', 'ready']);

    // The policy changes after the supplier previewed the file.
    expect(
      (await call('PATCH', `${base}/attributes/${sku}`, { sources: ['import:erp'] })).status
    ).toBe(200);
    const response = await submitRows(request.id, preview.rows);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject([
      {
        row: 2,
        status: 'error',
        errors: [{ column: 'sku', message: expect.stringContaining('import:erp') }]
      },
      { row: 3, status: 'pending', errors: [] }
    ]);
    const result = await (
      await previewFile(request.id, csv(`id,title,sku,name [en]\n${boot},Boot,BOOT,New boot\n`))
    ).json();
    expect(result.rows).toMatchObject([{ status: 'error', errors: [{ column: 'sku' }] }]);
    const wrongItem = await submitRows(request.id, [
      { row: 2, entity_id: boot, items: [{ attribute_id: nameId, locale: 'sv', value: 'Boot' }] }
    ]);
    expect(await wrongItem.json()).toMatchObject([{ status: 'error' }]);
    const detail = await (
      await call('GET', `/supplier/requests/${request.id}`, undefined, acmeUser)
    ).json();
    expect(detail.sent_count).toBe(1);
    expect(
      detail.products.find((product: { id: string }) => product.id === boot).submission
    ).toBeNull();
    expect(await live(boot, nameId, 'en')).toBeNull();
  });

  it('serializes manual and file submissions and preserves rejected rows after a failed correction', async () => {
    const request = await createRequest(acme.id, { attribute_ids: [numberId] });
    const items = [{ attribute_id: numberId, locale: '*', value: 12.5 }];
    const [manual, batch] = await Promise.all([
      call('POST', `/supplier/requests/${request.id}/submit`, { entity_id: boot, items }, acmeUser),
      submitRows(request.id, [{ row: 2, entity_id: boot, items }])
    ]);
    const result = await batch.json();
    expect(Number(manual.status === 200) + Number(result[0].status === 'pending')).toBe(1);
    const pending = (await (await call('GET', `${base}/change-requests?status=pending`)).json())
      .items;
    expect(pending).toHaveLength(1);
    const id = pending[0].id;
    const pendingPreview = await (
      await previewFile(request.id, csv(`id,title,weight\n${boot},Boot,7\n`))
    ).json();
    expect(pendingPreview.rows[0].status).toBe('error');
    expect(
      (await call('POST', `${base}/change-requests/${id}/reject`, { comment: 'Adjust weight' }))
        .status
    ).toBe(200);
    const bad = await submitRows(request.id, [
      { row: 2, entity_id: boot, items: [{ ...items[0], value: 'bad' }] }
    ]);
    expect(await bad.json()).toMatchObject([{ status: 'error' }]);
    const rejected = await db.changeRequests.getRequest('default', id);
    expect(rejected).toMatchObject({ status: 'rejected', decision_comment: 'Adjust weight' });
    const corrected = await submitRows(request.id, [
      { row: 2, entity_id: boot, items: [{ ...items[0], value: 5 }] }
    ]);
    expect(await corrected.json()).toMatchObject([{ status: 'pending' }]);
    expect(await db.changeRequests.getRequest('default', id)).toMatchObject({ status: 'pending' });
    expect(await live(boot, numberId)).toBeNull();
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
