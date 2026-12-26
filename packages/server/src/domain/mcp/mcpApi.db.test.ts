import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../app';
import { argon2PasswordHasher } from '../../auth/argon2PasswordHasher';
import { createAuthProvider } from '../../auth/authProviderRegistry';
import { createJwtTokenService } from '../../auth/jwtTokenService';
import { loadServerConfig } from '../../config';
import { createTestDatabase } from '../../db/contract-tests/createTestDatabase';
import type { DatabaseAdapter } from '../../db/database';
import { createAdminUser } from '../auth/createAdminUser';

const config = loadServerConfig({ JWT_SECRET: 'x'.repeat(32) });
const password = 'correct horse';

let db: DatabaseAdapter;
let app: ReturnType<typeof createApp>;
let admin: string;
let clients: Client[];
let productType: string;
let record: string;
let outside: string;

// biome-ignore lint/suspicious/noExplicitAny: the tests read whatever is answered
type Json = any;

const request = async (
  method: string,
  path: string,
  body?: unknown,
  headers: Record<string, string> = { cookie: admin }
) =>
  app.request(`/api${path}`, {
    method,
    headers: { 'content-type': 'application/json', ...headers },
    body: body === undefined ? undefined : JSON.stringify(body)
  });

const json = async (method: string, path: string, body?: unknown): Promise<Json> => {
  const response = await request(method, `/workspaces/default${path}`, body);
  const answer = await response.json();
  expect(response.ok, `${method} ${path}: ${JSON.stringify(answer)}`).toBe(true);
  return answer;
};

const tokenFor = async (body: Record<string, unknown> = {}) => {
  const response = await request('POST', '/auth/tokens', {
    name: 'Agent',
    workspace: 'default',
    capabilities: ['workspace.view', 'data.view', 'data.edit'],
    propose_only: true,
    ...body
  });
  expect(response.status).toBe(201);
  return ((await response.json()) as { id: string; token: string }) ?? null;
};

const connect = async (token: string) => {
  const client = new Client({ name: 'test', version: '1.0.0' });
  const transport = new StreamableHTTPClientTransport(
    new URL('http://test.local/api/workspaces/default/mcp'),
    {
      requestInit: { headers: { authorization: `Bearer ${token}` } },
      fetch: async (url, init) => app.request(new Request(url, init))
    }
  );
  await client.connect(transport);
  clients.push(client);
  return client;
};

const call = async (client: Client, name: string, args: Record<string, unknown> = {}) => {
  const result = await client.callTool({ name, arguments: args });
  const [content] = result.content as { text: string }[];
  const text = content!.text;
  return {
    failed: result.isError === true,
    text,
    data: (result.isError ? undefined : JSON.parse(text)) as Json
  };
};

beforeEach(async () => {
  db = await createTestDatabase();
  await createAdminUser(db, argon2PasswordHasher, { username: 'admin', password });
  app = createApp({
    db,
    config,
    passwordHasher: argon2PasswordHasher,
    authProvider: createAuthProvider('local', { db, passwordHasher: argon2PasswordHasher }),
    tokenService: createJwtTokenService(config.jwt)
  });
  const login = await request('POST', '/auth/login', { username: 'admin', password }, {});
  admin = login.headers
    .getSetCookie()
    .map(cookie => cookie.split(';')[0])
    .join('; ');
  clients = [];

  for (const code of ['en', 'sv']) {
    await json('POST', '/locales', { code, label: code, fallback_code: null });
  }
  await json('POST', '/catalogs', { code: 'retail', label: 'Retail' });
  productType = (
    await json('POST', '/entity-types', {
      code: 'product',
      label: 'Product',
      identifier_types: [
        { code: 'erp', label: 'ERP', format: 'text' },
        { code: 'gtin', label: 'GTIN', format: 'text' }
      ]
    })
  ).id;
  const group = await json('POST', '/attribute-groups', { code: 'basics', label: 'Basics' });
  await json('PATCH', `/entity-types/${productType}`, { base_group_ids: [group.id] });
  await json('POST', '/attributes', {
    code: 'title',
    label: 'Title',
    type: 'text',
    localizable: true,
    scopable: false,
    config: {},
    group_ids: [group.id]
  });
  const create = async (catalogs: string[], sku: string, title: string) => {
    const result = await json('POST', '/records/bulk', {
      records: [
        {
          match: { identifier: { system: 'erp', id: sku } },
          create: { entity_type_id: productType, catalog_codes: catalogs },
          values: []
        }
      ]
    });
    const id = result.results[0].id as string;
    const [attribute] = await json('GET', '/attributes');
    await json('PUT', `/entities/${id}/values/${attribute.id}/en/*/*`, { value: title });
    return id;
  };
  record = await create(['retail'], 'SKU-1', 'Rain jacket');
  outside = await create([], 'SKU-2', 'Wool socks');
});

afterEach(async () => {
  await Promise.all(clients.map(client => client.close()));
  await db.core.close();
});

describe('the MCP server', () => {
  it('lets an agent describe, search and read', async () => {
    const client = await connect((await tokenFor()).token);

    const { tools } = await client.listTools();
    expect(tools.map(tool => tool.name).sort()).toEqual([
      'describe_model',
      'get_proposal',
      'get_record',
      'list_proposals',
      'propose_changes',
      'search_categories',
      'search_records',
      'withdraw_proposal'
    ]);

    const model = await call(client, 'describe_model');
    expect(model.data.attributes).toEqual([expect.objectContaining({ code: 'title' })]);
    expect(model.data.entity_types).toContainEqual(expect.objectContaining({ code: 'product' }));

    const found = await call(client, 'search_records', { query: 'jacket' });
    expect(found.data.items).toEqual([expect.objectContaining({ id: record })]);
    const paged = await call(client, 'search_records', { entity_type: 'product' });
    expect(paged.data.total).toBe(2);

    const read = await call(client, 'get_record', {
      identifier: { system: 'erp', id: 'SKU-1' },
      locale: 'en'
    });
    expect(read.data.record.id).toBe(record);
    expect(read.data.values).toEqual([
      expect.objectContaining({ attribute: 'title', value: 'Rain jacket' })
    ]);
  });

  it('searches by conditions that name things by code', async () => {
    const [group] = await json('GET', '/attribute-groups');
    const colour = await json('POST', '/attributes', {
      code: 'colour',
      label: 'Colour',
      type: 'select',
      config: { options: [{ code: 'red', label: 'Red' }] },
      group_ids: [group.id]
    });
    await json('PUT', `/entities/${record}/values/${colour.id}/*/*/*`, { value: 'red' });
    await json('PATCH', `/entity-types/${productType}`, { can_be_categorized: true });
    await json('POST', '/category-trees', { code: 'web', label: 'Web', kind: 'master' });
    const category = await json('POST', '/category-trees/web/categories', {
      code: 'jackets',
      label: 'All jackets',
      parent_id: null
    });
    await json('POST', `/entities/${record}/categories`, { category_id: category.id });
    const client = await connect((await tokenFor()).token);
    const search = (conditions: unknown[], more = {}) =>
      call(client, 'search_records', { entity_type: 'product', conditions, ...more });
    const ids = async (conditions: unknown[], more = {}) => {
      const found = await search(conditions, more);
      expect(found.failed, found.text).toBe(false);
      return found.data.items.map((item: Json) => item.id).sort();
    };

    const model = await call(client, 'describe_model');
    expect(model.data.attributes).toContainEqual(
      expect.objectContaining({ code: 'colour', tests: expect.arrayContaining(['none_of']) })
    );
    expect(model.data.catalogs).toEqual([expect.objectContaining({ code: 'retail' })]);
    const [type] = model.data.entity_types.filter((one: Json) => one.code === 'product');
    expect(type.identifier_systems).toHaveLength(2);
    const categories = await call(client, 'search_categories', { tree: 'web', query: 'jack' });
    expect(categories.data).toEqual([
      { code: 'jackets', label: 'All jackets', path: ['All jackets'] }
    ]);

    const red = { field: 'attribute', attribute: 'colour', op: 'any_of', values: ['red'] };
    const jackets = { field: 'category', op: 'any_of', tree: 'web', values: ['jackets'] };
    const retail = { field: 'catalog', op: 'any_of', values: ['retail'] };
    const [family] = type.families;
    expect(await ids([red])).toEqual([record]);
    expect(await ids([{ ...red, op: 'none_of' }])).toEqual([outside]);
    expect(await ids([{ field: 'attribute', attribute: 'colour', op: 'is_empty' }])).toEqual([
      outside
    ]);
    expect(await ids([jackets, retail])).toEqual([record]);
    expect(await ids([{ field: 'uncategorized', tree: 'web' }])).toEqual([outside]);
    const both = [record, outside].sort();
    expect(await ids([{ field: 'family', op: 'any_of', values: [family.code] }])).toEqual(both);
    expect(await ids([red, { field: 'text', text: 'socks' }], { match: 'any' })).toEqual(both);
    expect(await ids([red], { query: 'socks' })).toEqual([]);
    expect(await ids([red], { query: 'jacket', catalog: 'retail' })).toEqual([record]);

    for (const [condition, message] of [
      [{ ...red, attribute: 'nope' }, "No attribute 'nope'"],
      [{ ...red, values: ['green'] }, "No option of attribute 'colour' with code 'green'"],
      [{ field: 'family', op: 'any_of', values: ['nope'] }, "No family 'nope'"],
      [{ ...jackets, values: ['nope'] }, "No category 'nope'"],
      [{ ...jackets, tree: 'nope' }, "No category tree 'nope'"],
      [{ ...retail, values: ['nope'] }, "No catalog 'nope'"],
      [{ field: 'channel', channel: 'nope' }, "No channel 'nope'"],
      [{ field: 'outdated', locale: 'nope' }, "No locale 'nope'"]
    ] as const) {
      expect(await search([condition])).toMatchObject({ failed: true, text: message });
    }
    expect((await search([red], { match: 'any', query: 'jacket' })).failed).toBe(true);
    const untyped = await call(client, 'search_records', { query: 'jacket', conditions: [red] });
    expect(untyped.failed).toBe(true);

    const limited = await connect(
      (await tokenFor({ catalogs: ['retail'], locales: ['sv'] })).token
    );
    const others = await call(limited, 'search_records', {
      entity_type: 'product',
      conditions: [{ ...red, op: 'none_of' }]
    });
    expect(others.data.items).toEqual([]);
    const unreadable = await call(limited, 'search_records', {
      entity_type: 'product',
      conditions: [{ field: 'attribute', attribute: 'title', op: 'is_empty', locale: 'en' }]
    });
    expect(unreadable.failed).toBe(true);
  });

  it('turns writes into proposals that a person approves', async () => {
    const client = await connect((await tokenFor()).token);
    const title = async () =>
      (await call(client, 'get_record', { id: record, locale: 'en' })).data.values[0].value;

    const proposed = await call(client, 'propose_changes', {
      record_id: record,
      title: 'Clearer title',
      changes: [{ attribute: 'title', locale: 'en', value: 'Waterproof jacket' }]
    });
    expect(proposed.data.status).toBe('pending');
    expect(await title()).toBe('Rain jacket');

    await json('POST', `/change-requests/${proposed.data.id}/approve`, {});
    expect(await title()).toBe('Waterproof jacket');
    const listed = await call(client, 'list_proposals');
    expect(listed.data.items).toEqual([
      expect.objectContaining({ id: proposed.data.id, status: 'approved' })
    ]);
  });

  it('withdraws a proposal and explains what it refuses', async () => {
    const client = await connect((await tokenFor()).token);
    const propose = (changes: unknown) =>
      call(client, 'propose_changes', { record_id: record, title: 'Change', changes });

    const unknown = await propose([{ attribute: 'nope', value: 'x' }]);
    expect(unknown).toMatchObject({ failed: true, text: "No attribute 'nope'" });
    const invalid = await propose([{ attribute: 'title', locale: 'en', value: 3 }]);
    expect(invalid.failed).toBe(true);

    const proposed = await propose([{ attribute: 'title', locale: 'sv', value: 'Regnjacka' }]);
    const withdrawn = await call(client, 'withdraw_proposal', { id: proposed.data.id });
    expect(withdrawn.data.status).toBe('withdrawn');
  });

  it('keeps a limited token within its catalog and locales', async () => {
    const { token } = await tokenFor({ catalogs: ['retail'], locales: ['sv'] });
    const client = await connect(token);

    const paged = await call(client, 'search_records', { entity_type: 'product' });
    expect(paged.data.items.map((item: Json) => item.id)).toEqual([record]);
    expect((await call(client, 'get_record', { id: outside })).failed).toBe(true);
    const read = await call(client, 'get_record', { id: record, locale: 'en' });
    expect(read.text).not.toContain('Rain jacket');
    for (const locale of [undefined, 'sv']) {
      const own = await call(client, 'get_record', { id: record, locale });
      expect(own.failed, own.text).toBe(false);
      expect(own.text, String(locale)).not.toContain('Rain jacket');
    }

    for (const [record_id, locale] of [
      [outside, 'sv'],
      [record, 'en']
    ]) {
      const refused = await call(client, 'propose_changes', {
        record_id,
        title: 'Change',
        changes: [{ attribute: 'title', locale, value: 'x' }]
      });
      expect(refused.failed, `${record_id} ${locale}`).toBe(true);
    }
  });

  it('refuses sessions, revoked tokens and other workspaces', async () => {
    const list = { jsonrpc: '2.0', id: 1, method: 'tools/list' };
    expect((await request('POST', '/workspaces/default/mcp', list)).status).toBe(403);

    const { id, token } = await tokenFor();
    const headers = { authorization: `Bearer ${token}` };
    expect((await request('POST', '/workspaces/other/mcp', list, headers)).status).toBe(403);
    await request('DELETE', `/auth/tokens/${id}`);
    expect((await request('POST', '/workspaces/default/mcp', list, headers)).status).toBe(401);
  });
});
