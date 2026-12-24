import type { DeliveryRun, DeliveryTarget } from '../../api-types/src/deliveriesContract';
import type { GdsnItemStatus, GdsnResponseResult } from '../../api-types/src/gdsn';
import { createApp } from '@hyllahq/server/app';
import { argon2PasswordHasher } from '@hyllahq/server/auth/argon2PasswordHasher';
import { createAuthProvider } from '@hyllahq/server/auth/authProviderRegistry';
import { createJwtTokenService } from '@hyllahq/server/auth/jwtTokenService';
import { loadServerConfig } from '@hyllahq/server/config';
import { createTestDatabase } from '@hyllahq/server/db/contract-tests/createTestDatabase';
import type { DatabaseAdapter } from '@hyllahq/server/db/database';
import { createAdminUser } from '@hyllahq/server/domain/auth/createAdminUser';
import { assignCategory } from '@hyllahq/server/domain/categories/classificationService';
import { importTaxonomy } from '@hyllahq/server/domain/categories/taxonomy/importTaxonomy';
import { readTaxonomy } from '@hyllahq/server/domain/categories/taxonomy/readTaxonomy';
import { createDeliveryJob } from '@hyllahq/server/domain/deliveries/deliveryJob';
import { createGdsnResponseJob } from '@hyllahq/server/domain/deliveries/gdsnResponseJob';
import { fingerprintOf } from '@hyllahq/server/domain/deliveries/senders/sftpSender';
import { enqueueJob } from '@hyllahq/server/domain/jobs/enqueueJob';
import { unzipSync } from 'fflate';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createJobServer } from './worker';

const config = loadServerConfig({
  JWT_SECRET: 'x'.repeat(32),
  AI_ENCRYPTION_KEY: 'k'.repeat(32),
  WEBHOOK_ALLOW_PRIVATE_NETWORKS: 'true'
});
const base = '/workspaces/default';
const channel = `${base}/channels/web`;
const EACH = '7300000000011';
const CASE = '17300000000018';
let db: DatabaseAdapter;
let app: ReturnType<typeof createApp>;
let cookie: string;

const call = (method: string, path: string, body?: unknown) =>
  app.request(`/api${path}`, {
    method,
    headers: {
      ...(body instanceof FormData ? {} : { 'content-type': 'application/json' }),
      cookie
    },
    body: body === undefined || body instanceof FormData ? body : JSON.stringify(body)
  });

const json = async <T>(response: Response | Promise<Response>): Promise<T> => {
  const resolved = await response;
  const body: unknown = await resolved.json();
  if (!resolved.ok) throw new Error(`${resolved.status} ${JSON.stringify(body)}`);
  return body as T;
};

const post = <T>(path: string, body: unknown) => json<T>(call('POST', path, body));

/** What the fake SFTP server holds in the response directory, and what was moved where. */
const inbox = new Map<string, string>();
const moved: string[] = [];
const fakeSftp = () => ({
  connect: async () => ({}) as never,
  end: async () => true,
  list: async () =>
    [...inbox].map(([name, content]) => ({
      type: '-',
      name,
      size: content.length,
      modifyTime: 1
    })) as never,
  get: async (path: string) => Buffer.from(inbox.get(path.split('/').at(-1)!)!) as never,
  mkdir: async () => '',
  rename: async (from: string, to: string) => {
    inbox.delete(from.split('/').at(-1)!);
    moved.push(to);
    return '';
  }
});

const runJobs = async () => {
  const server = createJobServer({
    db,
    definitions: [createDeliveryJob(db, config), createGdsnResponseJob(db, config, fakeSftp)],
    id: 'gdsn-worker',
    name: 'GDSN worker',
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
  inbox.clear();
  moved.length = 0;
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
});

afterEach(async () => {
  await db.core.close();
});

/** A case of twelve units, and a delivery target for them. */
const setUp = async () => {
  await post(`${base}/channels`, { code: 'web', label: 'Retail', locale_codes: [] });
  const group = await post<{ id: string }>(`${base}/attribute-groups`, {
    code: 'basic',
    label: 'Basic'
  });
  const attribute = async (code: string) =>
    (
      await post<{ id: string }>(`${base}/attributes`, {
        code,
        label: code,
        type: 'text',
        config: {},
        group_ids: [group.id]
      })
    ).id;
  const ids = {
    gtin: await attribute('gtin'),
    name: await attribute('name'),
    unit: await attribute('unit')
  };
  const type = await post<{ id: string }>(`${base}/entity-types`, {
    code: 'product',
    label: 'Product',
    can_be_categorized: true,
    base_group_ids: [group.id]
  });
  const record = async (gtin: string, unit: string) => {
    const { id } = await post<{ id: string }>(`${base}/entities`, {
      entity_type_id: type.id,
      status: 'active'
    });
    for (const [key, value] of Object.entries({ gtin, name: 'Drill', unit })) {
      await json(
        call('PUT', `${base}/entities/${id}/values/${ids[key as keyof typeof ids]}/*/*/*`, {
          value
        })
      );
    }
    return id;
  };
  const each = await record(EACH, 'BASE_UNIT_OR_EACH');
  const box = await record(CASE, 'CASE');
  await post(`${base}/relation-types`, {
    code: 'contains',
    label: 'Contains',
    source_label: 'Contains',
    target_label: 'Packed in',
    acyclic: true,
    fields: [{ key: 'quantity', label: 'Quantity', kind: 'integer', required: true }]
  });
  await post(`${base}/relations`, {
    type_code: 'contains',
    source_id: box,
    target_id: each,
    data: { quantity: 12 }
  });

  const field = (name: string, id: string) => ({ name, source: { type: 'field', field: id } });
  const text = (name: string, value: string) => ({ name, source: { type: 'text', value } });
  const settings = {
    information_provider_gln: '7300000000004',
    information_provider_name: 'Acme',
    data_pool_gln: '7300000000028',
    target_market: '752',
    recipient_glns: ['7300000000035'],
    hierarchy: { relation_type: 'contains', quantity_field: 'quantity' }
  };
  const template = [
    field('gtin', ids.gtin),
    field('functional_name', ids.name),
    field('description_short', ids.name),
    field('trade_item_unit_descriptor', ids.unit),
    text('brand_name', 'Acme'),
    text('gpc_brick', '10000159')
  ];
  return { ids, each, box, settings, template };
};

const createTarget = (body: Record<string, unknown>) =>
  post<DeliveryTarget>(`${channel}/deliveries`, {
    name: 'Pool',
    method: 'file',
    format: 'gdsn_xml',
    locale: '',
    ...body
  });

const deliver = async (target: string) => {
  await post(`${channel}/deliveries/${target}/run`, {});
  await runJobs();
  const [run] = await json<DeliveryRun[]>(call('GET', `${channel}/deliveries/${target}/runs`));
  return run!;
};

const messagesOf = async (target: string, run: DeliveryRun) => {
  const response = await call('GET', `${channel}/deliveries/${target}/runs/${run.id}/file`);
  const files = unzipSync(new Uint8Array(await response.arrayBuffer()));
  return Object.values(files).map(bytes => new TextDecoder().decode(bytes));
};

const respond = (target: string, content: string) => {
  const form = new FormData();
  form.set('file', new File([content], 'response.xml', { type: 'application/xml' }));
  return post<GdsnResponseResult>(`${channel}/deliveries/${target}/responses`, form);
};

const confirmation = (state: string) => `<catalogueItemConfirmation>
  <catalogueItemConfirmationState>
    <catalogueItemConfirmationStateCode>${state}</catalogueItemConfirmationStateCode>
    <recipientGLN>7300000000035</recipientGLN>
  </catalogueItemConfirmationState>
  <catalogueItemReference><gtin>${CASE}</gtin><targetMarketCountryCode>752</targetMarketCountryCode></catalogueItemReference>
  ${
    state === 'REJECTED'
      ? `<catalogueItemConfirmationStatusDetail><catalogueItemConfirmationStatus>
           <confirmationStatusCode>C1</confirmationStatusCode>
           <confirmationStatusCodeDescription>Too heavy</confirmationStatusCodeDescription>
         </catalogueItemConfirmationStatus></catalogueItemConfirmationStatusDetail>`
      : ''
  }
</catalogueItemConfirmation>`;

const statusOf = (id: string) => json<GdsnItemStatus[]>(call('GET', `${base}/entities/${id}/gdsn`));
const rejectionsOf = (id: string) =>
  json<{ reason: string }[]>(call('GET', `${channel}/rejections?entity_id=${id}`));

describe('GDSN exchange', () => {
  it('sends what is new or changed, and shows what the pool answers', async () => {
    const { ids, each, box, settings, template } = await setUp();
    const target = await createTarget({ gdsn: settings, output_template: template });

    const position = await db.events.headSequence('default');
    const first = await deliver(target.id);
    expect(first).toMatchObject({ status: 'succeeded', records: 2, rejected_records: 0 });
    expect(await db.deliveries.getRun(target.id, first.id)).toMatchObject({
      history_sequence: position
    });
    const [notification, publication] = await messagesOf(target.id, first);
    expect(notification).toContain('<documentCommandHeader type="ADD">');
    expect(notification).toContain('<quantity>12</quantity>');
    expect(publication).toContain('<publishToGLN>7300000000035</publishToGLN>');
    expect(await statusOf(box)).toMatchObject([{ entity_id: box, status: 'sent' }]);

    expect(await deliver(target.id)).toMatchObject({ status: 'succeeded', records: 0, bytes: 0 });

    expect(await respond(target.id, confirmation('REJECTED'))).toEqual({
      matched: 1,
      unmatched: 0,
      rejected: 1
    });
    // The same file again changes nothing
    await respond(target.id, confirmation('REJECTED'));
    expect((await rejectionsOf(box)).map(item => item.reason)).toEqual([
      '7300000000035: Too heavy'
    ]);
    expect(await statusOf(box)).toMatchObject([
      { status: 'rejected', responses: [{ messages: [{ code: 'C1', text: 'Too heavy' }] }] }
    ]);

    await respond(target.id, confirmation('SYNCHRONISED'));
    expect(await rejectionsOf(box)).toEqual([]);
    expect(await statusOf(box)).toMatchObject([{ status: 'synchronised' }]);

    await json(
      call('PUT', `${base}/entities/${each}/values/${ids.name}/*/*/*`, { value: 'Hammer drill' })
    );
    const changed = await deliver(target.id);
    expect(changed).toMatchObject({ status: 'succeeded', records: 2 });
    const [refresh] = await messagesOf(target.id, changed);
    expect(refresh).toContain('<documentCommandHeader type="CHANGE_BY_REFRESH">');
    expect(refresh).toContain('Hammer drill');
    expect(await statusOf(box)).toMatchObject([{ status: 'sent', responses: [] }]);
  });

  it('holds back invalid items with what contains them', async () => {
    const { ids, each, settings, template } = await setUp();
    await json(call('PUT', `${base}/entities/${each}/values/${ids.gtin}/*/*/*`, { value: '123' }));
    const target = await createTarget({ gdsn: settings, output_template: template });
    const run = await deliver(target.id);
    expect(run).toMatchObject({ status: 'failed', rejected_records: 2 });
    expect(await statusOf(each)).toEqual([]);
  });

  it('refuses settings it cannot deliver with', async () => {
    const { settings, template } = await setUp();
    const create = (body: Record<string, unknown>) =>
      call('POST', `${channel}/deliveries`, {
        name: 'Pool',
        method: 'file',
        format: 'gdsn_xml',
        locale: '',
        output_template: template,
        ...body
      });
    expect((await create({})).status).toBe(400);
    expect((await create({ gdsn: { ...settings, data_pool_gln: '7300000000000' } })).status).toBe(
      400
    );
    expect(
      (
        await create({
          gdsn: { ...settings, hierarchy: { relation_type: 'contains', quantity_field: 'nope' } }
        })
      ).status
    ).toBe(400);
    expect((await create({ gdsn: { ...settings, response_path: 'in' } })).status).toBe(400);
  });

  it('fetches responses over SFTP and files away what it has read', async () => {
    const { box, settings, template } = await setUp();
    const target = await createTarget({
      method: 'sftp',
      config: {
        host: '127.0.0.1',
        username: 'acme',
        host_key_sha256: fingerprintOf(Buffer.from('key'))
      },
      secret: 'password',
      gdsn: { ...settings, response_path: 'in' },
      output_template: template
    });
    const schedule = await db.jobs.getScheduleByName(`gdsn-responses:${target.id}`);
    expect(schedule).toMatchObject({ job_type: 'delivery.gdsn-responses' });

    // The items sent are what responses match; an SFTP delivery itself needs a server
    await db.deliveries.saveGdsnItem({
      target_id: target.id,
      entity_id: box,
      workspace_id: 'default',
      gtin: CASE,
      data: {
        entity_id: box,
        gtin: CASE,
        fields: {},
        texts: {},
        brick: null,
        brick_name: null,
        children: []
      },
      content_hash: 'a',
      message_id: 'm',
      transaction_id: 't',
      command: 'ADD',
      status: 'sent',
      accepted: false,
      rejection_ids: [],
      sent_at: new Date()
    });
    inbox.set('answer.xml', confirmation('REJECTED'));
    inbox.set('other.xml', '<order/>');
    await enqueueJob(db, createGdsnResponseJob(db, config), { target_id: target.id });
    await runJobs();

    expect(await statusOf(box)).toMatchObject([{ status: 'rejected' }]);
    expect(await rejectionsOf(box)).toHaveLength(1);
    expect(inbox.size).toBe(0);
    expect(moved.map(path => path.replace(/\d+-/, '')).sort()).toEqual([
      'in/failed/other.xml',
      'in/processed/answer.xml'
    ]);

    await call('DELETE', `${channel}/deliveries/${target.id}`);
    expect(await db.jobs.getScheduleByName(`gdsn-responses:${target.id}`)).toBeNull();
  });

  it('tells the pool when a record is archived', async () => {
    const { each, box, settings, template } = await setUp();
    const target = await createTarget({ gdsn: settings, output_template: template });
    await deliver(target.id);
    await post(`${base}/entities/${box}/archive`, { reason: 'discontinued', when: 'now' });
    await runJobs();
    const [run] = await json<DeliveryRun[]>(call('GET', `${channel}/deliveries/${target.id}/runs`));
    expect(run).toMatchObject({ delist: true, status: 'succeeded', records: 1 });
    const response = await call('GET', `${channel}/deliveries/${target.id}/runs/${run!.id}/file`);
    expect(await response.text()).toContain('<discontinuedDateTime>');
    expect(await statusOf(each)).toMatchObject([{ status: 'sent' }]);
  });

  it('takes the brick from the GPC classification of the channel', async () => {
    const release = `<schema dateUtc="2026-06-01"><segment code="50000000" text="Food">
      <family code="50200000" text="Beverages"><class code="50202200" text="Alcohol">
      <brick code="10000159" text="Beer"/></class></family></segment></schema>`;
    const { parsed, hash } = readTaxonomy('gpc', new TextEncoder().encode(release));
    await db.core.transaction(tx =>
      importTaxonomy(
        tx,
        { workspaceId: 'default', actor: null },
        {
          workspaceId: 'default',
          treeCode: 'gpc',
          label: 'GPC',
          source: 'gpc',
          parsed,
          hash,
          retireOldIdsOn: null,
          now: new Date()
        }
      )
    );
    const { each, box, settings, template } = await setUp();
    await json(
      call('PATCH', channel, {
        category_trees: [{ tree_code: 'gpc', role: 'classification' }]
      })
    );
    const brick = (await db.categories.listCategories('default', 'gpc')).find(
      item => item.external_id === '10000159'
    )!;
    for (const id of [each, box]) {
      await db.core.transaction(tx =>
        assignCategory(tx, { workspaceId: 'default', actor: 'admin' }, id, brick)
      );
    }
    const target = await createTarget({
      gdsn: settings,
      output_template: template.filter(column => column.name !== 'gpc_brick')
    });
    const run = await deliver(target.id);
    expect(run).toMatchObject({ status: 'succeeded', records: 2 });
    const [notification] = await messagesOf(target.id, run);
    expect(notification).toContain(
      '<gpcCategoryCode>10000159</gpcCategoryCode><gpcCategoryName>Beer</gpcCategoryName>'
    );
  });
});
