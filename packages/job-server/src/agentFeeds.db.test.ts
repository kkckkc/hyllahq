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
import { exportExtras, loadExportShaping } from '@hyllahq/server/domain/variants/flattenExport';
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
  // A delivery may queue the delisting that follows it
  for (let pass = 0; pass < 3; pass++) {
    await server.poll();
    await server.idle();
  }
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

describe('OpenAI product feed', () => {
  it('delivers each variant with its options, and rewrites the file without archived ones', async () => {
    await post(`${base}/channels`, {
      code: 'web',
      label: 'Web',
      locale_codes: [],
      syndication_level: 1
    });
    const group = await post<{ id: string }>(`${base}/attribute-groups`, {
      code: 'basic',
      label: 'Basic'
    });
    const attribute = async (code: string, label: string, type = 'text', config = {}) =>
      (
        await post<{ id: string }>(`${base}/attributes`, {
          code,
          label,
          type,
          config,
          group_ids: [group.id]
        })
      ).id;
    const title = await attribute('name', 'Name');
    const colour = await attribute('colour', 'Colour', 'select', {
      options: [
        { code: 'red', label: 'Signal red' },
        { code: 'blue', label: 'Blue' }
      ]
    });
    const type = await post<{ id: string; default_family_id: string }>(`${base}/entity-types`, {
      code: 'product',
      label: 'Product',
      base_group_ids: [group.id]
    });
    const definition = await post<{ id: string }>(
      `${base}/families/${type.default_family_id}/variant-definitions`,
      {
        code: 'colours',
        label: 'Colours',
        levels: [{ axes: [colour], attributes: [] }]
      }
    );
    const create = (body: Record<string, unknown>) =>
      post<{ id: string }>(`${base}/entities`, {
        entity_type_id: type.id,
        status: 'active',
        ...body
      });
    const chair = await create({ variant_definition_id: definition.id });
    await json(
      call('PUT', `${base}/entities/${chair.id}/values/${title}/*/*/*`, { value: 'Chair' })
    );
    const red = await create({ parent_id: chair.id, axis_values: { [colour]: 'red' } });
    const blue = await create({ parent_id: chair.id, axis_values: { [colour]: 'blue' } });

    const field = (name: string, id: string) => ({ name, source: { type: 'field', field: id } });
    const text = (name: string, value: string) => ({ name, source: { type: 'text', value } });
    const columns = [
      field('title', title),
      text('description', 'A chair'),
      text('url', 'https://shop.example/chair'),
      text('brand', 'Acme'),
      text('seller_name', 'Acme Store'),
      text('image_url', 'https://shop.example/chair.jpg'),
      text('availability', 'in_stock'),
      text('price', '12.00 USD'),
      text('target_countries', 'US'),
      text('store_country', 'US')
    ];
    const refused = await call('POST', `${channel}/deliveries`, {
      name: 'Unknown column',
      method: 'file',
      format: 'openai_jsonl',
      locale: '',
      output_template: [text('item_group_id', 'x')]
    });
    expect(refused.status).toBe(400);
    const target = await post<DeliveryTarget>(`${channel}/deliveries`, {
      name: 'ChatGPT',
      method: 'file',
      format: 'openai_jsonl',
      locale: '',
      output_template: columns
    });

    const deliver = async () => {
      await post(`${channel}/deliveries/${target.id}/run`, {});
      await runJobs();
      const [run] = await json<DeliveryRun[]>(
        call('GET', `${channel}/deliveries/${target.id}/runs`)
      );
      expect(run).toMatchObject({ status: 'succeeded', rejected_records: 0 });
      const file = await call('GET', `${channel}/deliveries/${target.id}/runs/${run!.id}/file`);
      return (await file.text())
        .trimEnd()
        .split('\n')
        .map(line => JSON.parse(line) as Record<string, unknown>);
    };

    const first = await deliver();
    expect(first).toHaveLength(2);
    expect(first.find(item => item['item_id'] === red.id)).toMatchObject({
      title: 'Chair',
      group_id: chair.id,
      listing_has_variations: true,
      variant_dict: { Colour: 'Signal red' },
      target_countries: ['US']
    });

    // An axis the reader cannot see is not named among the options
    const shaping = await loadExportShaping(
      db,
      (await db.locales.getChannel('default', 'web'))!,
      ''
    );
    const extras = (readable: () => boolean) =>
      exportExtras(db, shaping, red.id, chair.id, readable);
    expect((await extras(() => true)).options).toEqual([{ name: 'Colour', value: 'Signal red' }]);
    expect(await extras(() => false)).toEqual({ group_id: chair.id });

    // The channel export does not carry what only feeds read
    const exported = await json<object[]>(call('GET', `${channel}/export`));
    expect(exported[0]).not.toHaveProperty('options');

    await post(`${base}/entities/${blue.id}/archive`, { reason: 'discontinued', when: 'now' });
    await runJobs();
    const file = await json<DeliveryRun[]>(call('GET', `${channel}/deliveries/${target.id}/runs`));
    expect(file[0]).toMatchObject({ status: 'succeeded', delist: true });
    const rewritten = await call(
      'GET',
      `${channel}/deliveries/${target.id}/runs/${file[0]!.id}/file`
    );
    const lines = (await rewritten.text()).trimEnd().split('\n');
    expect(lines.map(line => (JSON.parse(line) as { item_id: string }).item_id)).toEqual([red.id]);
  });

  it('takes a required field by its name once the channel has one, and no other', async () => {
    await post(`${base}/channels`, { code: 'web', label: 'Web', locale_codes: [] });
    const group = await post<{ id: string }>(`${base}/attribute-groups`, {
      code: 'basic',
      label: 'Basic'
    });
    const type = await post<{ id: string }>(`${base}/entity-types`, {
      code: 'product',
      label: 'Product',
      base_group_ids: [group.id]
    });
    const attributes = await Promise.all(
      ['name', 'colour'].map(code =>
        post<{ id: string }>(`${base}/attributes`, {
          code,
          label: code,
          type: 'text',
          config: {},
          group_ids: [group.id]
        })
      )
    );
    const [name, colour] = attributes.map(({ id }) => id);
    const chair = await post<{ id: string }>(`${base}/entities`, {
      entity_type_id: type.id,
      status: 'active'
    });
    for (const [id, value] of [
      [name, 'Chair'],
      [colour, 'Red']
    ]) {
      await json(call('PUT', `${base}/entities/${chair.id}/values/${id}/*/*/*`, { value }));
    }

    const texts = {
      description: 'A chair',
      url: 'https://shop.example/chair',
      brand: 'Acme',
      seller_name: 'Acme Store',
      image_url: 'https://shop.example/chair.jpg',
      availability: 'in_stock',
      price: '12.00 USD',
      target_countries: 'US',
      store_country: 'US'
    };
    const automatic = (column: string) => ({ name: column, source: { type: 'automatic' } });
    const target = {
      name: 'ChatGPT',
      method: 'file',
      locale: '',
      output_template: [
        automatic('item_id'),
        automatic('title'),
        ...Object.entries(texts).map(([column, value]) => ({
          name: column,
          source: { type: 'text', value }
        }))
      ]
    };
    // Only a format with names of its own knows what to send for them
    for (const format of ['json', 'csv']) {
      expect((await call('POST', `${channel}/deliveries`, { ...target, format })).status).toBe(400);
    }
    const { id, output_template } = await post<DeliveryTarget>(`${channel}/deliveries`, {
      ...target,
      format: 'openai_jsonl'
    });
    expect(output_template).toEqual(target.output_template);

    const deliver = async () => {
      await post(`${channel}/deliveries/${id}/run`, {});
      await runJobs();
      const [run] = await json<DeliveryRun[]>(call('GET', `${channel}/deliveries/${id}/runs`));
      return run!;
    };
    const refused = await call('POST', `${channel}/deliveries/${id}/run`, {});
    expect(refused.status).toBe(400);
    expect(await refused.json()).toMatchObject({ data: { missing_sources: ['title'] } });

    await json(
      call('PATCH', channel, {
        attribute_mappings: [
          { attribute_id: name, target_field: 'title' },
          { attribute_id: colour, target_field: 'color' }
        ]
      })
    );
    const run = await deliver();
    expect(run).toMatchObject({ status: 'succeeded', rejected_records: 0 });
    const file = await call('GET', `${channel}/deliveries/${id}/runs/${run.id}/file`);
    const item = JSON.parse(await file.text()) as Record<string, unknown>;
    expect(item).toMatchObject({
      item_id: chair.id,
      title: 'Chair',
      ...texts,
      target_countries: ['US']
    });
    expect(item).not.toHaveProperty('color');
  });
});
