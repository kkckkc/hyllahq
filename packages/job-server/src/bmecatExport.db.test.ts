import type { DeliveryRun, DeliveryTarget } from '../../api-types/src/deliveriesContract';
import { createApp } from '@hyllahq/server/app';
import { argon2PasswordHasher } from '@hyllahq/server/auth/argon2PasswordHasher';
import { createAuthProvider } from '@hyllahq/server/auth/authProviderRegistry';
import { createJwtTokenService } from '@hyllahq/server/auth/jwtTokenService';
import { loadServerConfig } from '@hyllahq/server/config';
import { createTestDatabase } from '@hyllahq/server/db/contract-tests/createTestDatabase';
import type { DatabaseAdapter } from '@hyllahq/server/db/database';
import { createAdminUser } from '@hyllahq/server/domain/auth/createAdminUser';
import { assignCategory } from '@hyllahq/server/domain/categories/classificationService';
import { etimRelease } from '@hyllahq/server/domain/categories/taxonomy/etimFixture';
import { importTaxonomy } from '@hyllahq/server/domain/categories/taxonomy/importTaxonomy';
import { readTaxonomy } from '@hyllahq/server/domain/categories/taxonomy/readTaxonomy';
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
    id: 'feed-worker',
    name: 'Feed worker',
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

describe('BMEcat delivery', () => {
  it('delivers a classified record with the features of its class', async () => {
    const { parsed, hash } = readTaxonomy('etim', new TextEncoder().encode(etimRelease));
    await db.core.transaction(tx =>
      importTaxonomy(
        tx,
        { workspaceId: 'default', actor: null },
        {
          workspaceId: 'default',
          treeCode: 'etim',
          label: 'ETIM',
          source: 'etim',
          parsed,
          hash,
          retireOldIdsOn: null,
          now: new Date()
        }
      )
    );
    await post(`${base}/channels`, {
      code: 'web',
      label: 'Acme',
      locale_codes: [],
      category_trees: [{ tree_code: 'etim', role: 'classification' }]
    });
    const group = await post<{ id: string }>(`${base}/attribute-groups`, {
      code: 'basic',
      label: 'Basic'
    });
    const title = (
      await post<{ id: string }>(`${base}/attributes`, {
        code: 'name',
        label: 'Name',
        type: 'text',
        config: {},
        group_ids: [group.id]
      })
    ).id;
    const type = await post<{ id: string }>(`${base}/entity-types`, {
      code: 'product',
      label: 'Product',
      can_be_categorized: true,
      base_group_ids: [group.id]
    });
    const activation = await post<{
      family_id: string;
      attributes: { feature_code: string; id: string }[];
    }>(`${base}/etim/trees/etim/classes/EC000001/activate`, { entity_type_id: type.id });
    const attributeOf = (feature: string) =>
      activation.attributes.find(item => item.feature_code === feature)!.id;

    const cable = await post<{ id: string }>(`${base}/entities`, {
      entity_type_id: type.id,
      family_id: activation.family_id,
      status: 'active'
    });
    const setValue = (attribute: string, value: unknown) =>
      json(call('PUT', `${base}/entities/${cable.id}/values/${attribute}/*/*/*`, { value }));
    await setValue(title, 'Cable 3x1.5');
    await setValue(attributeOf('EF000001'), { amount: 1.5, unit: 'mm' });
    await setValue(attributeOf('EF000002'), 'ev000001');
    await setValue(attributeOf('EF000003'), true);
    const category = (await db.categories.listCategories('default', 'etim')).find(
      item => item.external_id === 'EC000001'
    )!;
    await db.core.transaction(tx =>
      assignCategory(tx, { workspaceId: 'default', actor: 'admin' }, cable.id, category)
    );

    const field = (name: string, id: string) => ({ name, source: { type: 'field', field: id } });
    const text = (name: string, value: string) => ({ name, source: { type: 'text', value } });
    const target = await post<DeliveryTarget>(`${channel}/deliveries`, {
      name: 'Catalog',
      method: 'file',
      format: 'bmecat_xml',
      locale: '',
      output_template: [
        text('supplier_aid', 'CAB-1'),
        field('description_short', title),
        text('order_unit', 'MTR'),
        text('price_amount', '12.5'),
        text('price_currency', 'EUR')
      ]
    });
    await post(`${channel}/deliveries/${target.id}/run`, {});
    await runJobs();
    const [run] = await json<DeliveryRun[]>(call('GET', `${channel}/deliveries/${target.id}/runs`));
    expect(run).toMatchObject({ status: 'succeeded', rejected_records: 0, records: 1 });
    const file = await (
      await call('GET', `${channel}/deliveries/${target.id}/runs/${run!.id}/file`)
    ).text();

    expect(file).toContain('<SUPPLIER_AID>CAB-1</SUPPLIER_AID>');
    expect(file).toContain('<DESCRIPTION_SHORT>Cable 3x1.5</DESCRIPTION_SHORT>');
    expect(file).toContain('<REFERENCE_FEATURE_GROUP_ID>EC000001</REFERENCE_FEATURE_GROUP_ID>');
    expect(file).toContain(
      '<REFERENCE_FEATURE_SYSTEM_NAME>ETIM-9.0</REFERENCE_FEATURE_SYSTEM_NAME>'
    );
    expect(file).toContain('<FNAME>EF000001</FNAME><FVALUE>1.5</FVALUE><FUNIT>MMT</FUNIT>');
    expect(file).toContain('<FNAME>EF000002</FNAME><FVALUE>EV000001</FVALUE>');
    expect(file).toContain('<FNAME>EF000003</FNAME><FVALUE>true</FVALUE>');

    const refused = await call('POST', `${channel}/deliveries`, {
      name: 'Unknown column',
      method: 'file',
      format: 'bmecat_xml',
      locale: '',
      output_template: [text('title', 'x')]
    });
    expect(refused.status).toBe(400);
  });
});
