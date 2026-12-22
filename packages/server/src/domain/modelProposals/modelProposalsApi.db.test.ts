import { randomUUID } from 'node:crypto';
import type { ModelDraft, ModelProposalReport } from '@hyllahq/api-types/modelProposalContract';
import type { ModelDocument } from '@hyllahq/api-types/modelTransferContract';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../app';
import { argon2PasswordHasher } from '../../auth/argon2PasswordHasher';
import { createAuthProvider } from '../../auth/authProviderRegistry';
import { createJwtTokenService } from '../../auth/jwtTokenService';
import { loadServerConfig } from '../../config';
import { createTestDatabase } from '../../db/contract-tests/createTestDatabase';
import type { DatabaseAdapter } from '../../db/database';
import type { ModelRequest } from '../ai/aiModel';
import { createAdminUser } from '../auth/createAdminUser';

const config = loadServerConfig({ JWT_SECRET: 'x'.repeat(32), OPENAI_API_KEY: 'key' });
const password = 'correct horse';
const base = '/workspaces/default';
const now = new Date();

const SAMPLE = [
  'SKU,Name EN,Name SV,Brand,Colour,Stock',
  'A-1,Runner,Löpare,Nike,Red,4',
  'A-2,Walker,Vandrare,Puma,Blue,0'
].join('\n');

const ANSWER = {
  entity_types: [
    { code: 'product', label: 'Product', reference: false },
    { code: 'brand', label: 'Brand', reference: true }
  ],
  families: [{ entity_type: 'product', code: 'shoes', label: 'Shoes' }],
  groups: [
    { code: 'basics', label: 'Basics', entity_type: 'product', families: [] },
    { code: 'shoe_details', label: 'Shoe details', entity_type: 'product', families: ['shoes'] }
  ],
  attributes: [
    {
      code: 'product_name',
      label: 'Name',
      type: 'text',
      localizable: true,
      title: true,
      groups: ['basics']
    },
    { code: 'colour', label: 'Colour', type: 'select', groups: ['shoe_details'] },
    { code: 'stock', label: 'Stock', type: 'number', groups: ['basics'] },
    {
      code: 'brand',
      label: 'Brand',
      type: 'entity_reference',
      target: 'brand',
      groups: ['basics']
    }
  ],
  columns: [
    { column: 'c1', attribute: null },
    { column: 'c2', attribute: 'product_name', locale: 'en' },
    { column: 'c3', attribute: 'product_name', locale: 'sv' },
    { column: 'c4', attribute: 'brand' },
    { column: 'c5', attribute: 'colour' },
    { column: 'c6', attribute: 'stock' }
  ],
  main: {
    entity_type: 'product',
    family: 'shoes',
    identifier_column: 'c1',
    identifier_system: 'erp'
  }
};

type Proposal = { draft: ModelDraft; notes: string[]; row_count: number; model: string };
type Applied = ModelProposalReport & { applied: boolean };

let db: DatabaseAdapter;
let app: ReturnType<typeof createApp>;
let admin: string;
let asked: ModelRequest[];
let answer: string;

const call = (method: string, path: string, body?: unknown, cookie = admin) =>
  app.request(`/api${path}`, {
    method,
    headers: {
      cookie,
      ...(body instanceof FormData ? {} : { 'content-type': 'application/json' })
    },
    body: body === undefined ? undefined : body instanceof FormData ? body : JSON.stringify(body)
  });

const send = async <T>(method: string, path: string, body?: unknown) => {
  const response = await call(method, path, body);
  const text = await response.text();
  expect(response.ok, `${method} ${path}: ${response.status} ${text}`).toBe(true);
  return JSON.parse(text) as T;
};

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

const sample = (content = SAMPLE, fields: Record<string, string> = {}) => {
  const form = new FormData();
  form.set('file', new File([content], 'sample.csv', { type: 'text/csv' }));
  for (const [name, value] of Object.entries(fields)) form.set(name, value);
  return form;
};

const propose = (content = SAMPLE) =>
  send<Proposal>('POST', `${base}/model-proposals`, sample(content));
const preview = (draft: ModelDraft) =>
  send<ModelProposalReport>('POST', `${base}/model-proposals/preview`, { draft });
const apply = (draft: ModelDraft, plan_hash: string) =>
  send<Applied>('POST', `${base}/model-proposals/apply`, { draft, plan_hash });
const exported = () => send<ModelDocument>('GET', `${base}/model`);

beforeEach(async () => {
  asked = [];
  answer = JSON.stringify(ANSWER);
  db = await createTestDatabase();
  await createAdminUser(db, argon2PasswordHasher, { username: 'admin', password });
  app = createApp({
    passwordHasher: argon2PasswordHasher,
    db,
    config,
    authProvider: createAuthProvider('local', { db, passwordHasher: argon2PasswordHasher }),
    tokenService: createJwtTokenService(config.jwt),
    aiModel: async request => {
      asked.push(request);
      return answer;
    }
  });
  admin = await login('admin');
  for (const [code, label] of [
    ['en', 'English'],
    ['sv', 'Swedish']
  ]) {
    if (!(await db.locales.getLocale('default', code!))) {
      await send('POST', `${base}/locales`, { code, label });
    }
  }
});

afterEach(async () => {
  await db.core.close();
});

describe('model proposals', () => {
  it('changes nothing until the proposal is applied', async () => {
    const before = await exported();
    const { draft, row_count } = await propose();
    expect(row_count).toBe(2);
    expect(asked).toHaveLength(1);
    const report = await preview(draft);
    expect(report.problems).toEqual([]);
    expect(report.changes.every(change => change.action !== 'remove')).toBe(true);
    expect(await exported()).toEqual(before);
  });

  it('creates types, families, attributes, a reference entity and an import source', async () => {
    const { draft } = await propose();
    const report = await preview(draft);
    expect(report.unmapped_columns).toEqual([{ column: 'Brand', reason: 'reference' }]);
    expect(await apply(draft, report.plan_hash)).toMatchObject({ applied: true, problems: [] });

    const model = await exported();
    const type = (code: string) => model.entity_types!.find(item => item.code === code);
    expect(type('product')!.base_groups).toEqual(['basics']);
    expect(type('brand')!.base_groups).toHaveLength(1);
    expect(model.families).toContainEqual(
      expect.objectContaining({ code: 'shoes', groups: ['shoe_details'] })
    );
    expect(model.attributes!.find(item => item.code === 'brand')).toMatchObject({
      type: 'entity_reference',
      config: { entity_types: ['brand'] }
    });
    expect(model.attributes!.find(item => item.code === 'colour')!.config).toMatchObject({
      options: [{ code: 'red' }, { code: 'blue' }]
    });
    expect(model.import_sources).toMatchObject([{ code: 'erp', create: { family: 'shoes' } }]);

    // The same file can be imported with it
    const file = await send<{ id: string }>('POST', `${base}/transfers/files`, sample());
    const sources = await send<{ id: string }[]>('GET', `${base}/import-sources`);
    const started = await call('POST', `${base}/transfers/imports`, {
      file_id: file.id,
      source_id: sources[0]!.id
    });
    expect(started.ok, await started.text()).toBe(true);
  });

  it('extends a type without touching what it has', async () => {
    const first = await propose();
    await apply(first.draft, (await preview(first.draft)).plan_hash);
    const before = await exported();

    answer = JSON.stringify({
      ...ANSWER,
      groups: [{ code: 'extra', label: 'Extra', entity_type: 'product', families: [] }],
      attributes: [
        { code: 'material', label: 'Material', type: 'text', groups: ['extra'] },
        { code: 'stock', label: 'In stock', type: 'number', groups: ['extra'] }
      ]
    });
    const { draft } = await propose();
    draft.import_source = null;
    const report = await preview(draft);
    expect(report.changes.map(c => `${c.action} ${c.section}/${c.key}`)).toEqual([
      'add attribute_groups/extra',
      'add attributes/material',
      'change entity_types/product'
    ]);
    expect((await apply(draft, report.plan_hash)).applied).toBe(true);

    const after = await exported();
    expect(after.entity_types!.find(item => item.code === 'product')).toEqual({
      ...before.entity_types!.find(item => item.code === 'product'),
      base_groups: ['basics', 'extra']
    });
    expect(after.attributes!.find(item => item.code === 'stock')).toEqual(
      before.attributes!.find(item => item.code === 'stock')
    );
    expect(after.import_sources).toEqual(before.import_sources);
  });

  it('applies nothing when there is a problem or the preview is out of date', async () => {
    const { draft } = await propose();
    const { plan_hash } = await preview(draft);
    const before = await exported();

    expect((await apply(draft, 'other')).applied).toBe(false);
    const invalid = structuredClone(draft);
    invalid.attributes[0]!.code = 'Not A Code';
    const refused = await preview(invalid);
    expect(refused.problems).not.toEqual([]);
    expect((await apply(invalid, refused.plan_hash)).applied).toBe(false);
    expect(await exported()).toEqual(before);

    await send('POST', `${base}/attributes`, {
      code: 'stock',
      label: 'S',
      type: 'text',
      config: {}
    });
    const late = await apply(draft, plan_hash);
    expect(late).toMatchObject({ applied: false, problems: [{ key: 'stock' }] });
  });

  it('refuses an outdated import-source mapping when an existing attribute changes', async () => {
    const content = SAMPLE.replace('Red,4', 'Red,4.25');
    const first = await propose(content);
    expect(first.draft.attributes.find(a => a.code === 'stock')?.config).toMatchObject({
      decimals: 2
    });
    expect((await apply(first.draft, (await preview(first.draft)).plan_hash)).applied).toBe(true);

    const { draft } = await propose(content);
    const planned = await preview(draft);
    expect(planned.problems).toEqual([]);
    expect(planned.unmapped_columns).toEqual([{ column: 'Brand', reason: 'reference' }]);

    const attributes = await send<{ id: string; code: string }[]>('GET', `${base}/attributes`);
    const stock = attributes.find(attribute => attribute.code === 'stock')!;
    await send('PATCH', `${base}/attributes/${stock.id}`, { config: { decimals: 0 } });
    const before = await exported();

    const refused = await apply(draft, planned.plan_hash);
    expect(refused.applied).toBe(false);
    expect(refused.plan_hash).not.toBe(planned.plan_hash);
    expect(refused.changes).toEqual(planned.changes);
    expect(refused.problems).toEqual([]);
    expect(refused.unmapped_columns).toEqual([
      { column: 'Brand', reason: 'reference' },
      { column: 'Stock', reason: 'values' }
    ]);
    expect(await exported()).toEqual(before);

    expect((await apply(draft, refused.plan_hash)).applied).toBe(true);
    const source = (await exported()).import_sources!.find(
      s => s.code === draft.import_source!.code
    );
    expect(source!.columns.map(column => column.column)).toContain('Colour');
    expect(source!.columns.map(column => column.column)).not.toContain('Stock');
  });

  it('leaves out columns that another family for new records does not have', async () => {
    const { draft } = await propose();
    const planned = await preview(draft);
    draft.import_source!.create!.family = 'default';
    const before = await exported();
    expect((await apply(draft, planned.plan_hash)).applied).toBe(false);
    expect(await exported()).toEqual(before);

    const report = await preview(draft);
    expect(report.problems).toEqual([]);
    expect(report.unmapped_columns).toEqual([
      { column: 'Brand', reason: 'reference' },
      { column: 'Colour', reason: 'not_in_family' }
    ]);
    expect((await apply(draft, report.plan_hash)).applied).toBe(true);
    const [source] = (await exported()).import_sources!;
    expect(source!.create).toMatchObject({ entity_type: 'product', family: 'default' });
    expect(source!.columns.map(column => column.column)).toEqual(['Name EN', 'Name SV', 'Stock']);
  });

  it('is for those who may edit the schema', async () => {
    const user = await db.auth.createUser({
      id: randomUUID(),
      username: 'editor',
      email: null,
      display_name: 'editor',
      auth_provider: 'local',
      password_hash: await argon2PasswordHasher.hash(password),
      is_active: true,
      is_admin: false,
      created_at: now,
      updated_at: now
    });
    await db.workspaces.setMemberGrants(
      'default',
      user.id,
      [{ role_id: 'editor', catalogs: [], locales: [], attribute_groups: [] }],
      now
    );
    const response = await call('POST', `${base}/model-proposals`, sample(), await login('editor'));
    expect(response.status).toBe(403);
    expect(asked).toEqual([]);
  });

  it('tells what is wrong with a file before asking, and when the answer is of no use', async () => {
    const status = async (form: FormData) =>
      (await call('POST', `${base}/model-proposals`, form)).status;
    expect(await status(sample('A,B\n'))).toBe(400);
    const wide = Array.from({ length: 151 }, (_, n) => `c${n}`).join(',');
    expect(await status(sample(`${wide}\n${wide}`))).toBe(400);
    expect(asked).toEqual([]);
    answer = 'I would rather not';
    expect(await status(sample())).toBe(502);
  });

  it('is offered only while the workspace has a model to ask', async () => {
    const providers = async () =>
      (await send<{ providers: { models: boolean }[] }>('GET', `${base}/ai/status`)).providers;
    expect((await providers()).some(provider => provider.models)).toBe(true);
    await send('PUT', `${base}/ai/config`, {
      enabled: false,
      provider: 'openai',
      base_url: null,
      model: null,
      temperature: null,
      system_prompt: null
    });
    expect((await providers()).some(provider => provider.models)).toBe(false);
    expect((await call('POST', `${base}/model-proposals`, sample())).status).toBe(400);
  });
});
