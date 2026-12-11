import { randomUUID } from 'node:crypto';
import { createApp } from '@hyllahq/server/app';
import { argon2PasswordHasher } from '@hyllahq/server/auth/argon2PasswordHasher';
import { createAuthProvider } from '@hyllahq/server/auth/authProviderRegistry';
import { createJwtTokenService } from '@hyllahq/server/auth/jwtTokenService';
import { loadServerConfig } from '@hyllahq/server/config';
import type { DatabaseAdapter } from '@hyllahq/server/db/database';
import { createDatabase } from '@hyllahq/server/db/factory';
import { createAdminUser } from '@hyllahq/server/domain/auth/createAdminUser';
import { parseCsv } from '@hyllahq/server/domain/transfers/csv';
import { createTransferJobs } from '@hyllahq/server/domain/transfers/transferJobs';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createJobServer } from './worker';

const config = loadServerConfig({ JWT_SECRET: 'x'.repeat(32), IMPORT_MAX_FILE_BYTES: '2000' });
const password = 'correct horse';
const base = '/workspaces/default';
const now = new Date();

let db: DatabaseAdapter;
let app: ReturnType<typeof createApp>;
let cookie: string;
let name: string;
let weight: string;
let chair: string;
let table: string;

const call = (method: string, path: string, body?: unknown) =>
  app.request(`/api${path}`, {
    method,
    headers: { 'content-type': 'application/json', cookie },
    body: body === undefined ? undefined : JSON.stringify(body)
  });

const json = async <T = Record<string, unknown>>(response: Response | Promise<Response>) =>
  (await (await response).json()) as T;

const upload = (text: string, fileName = 'products.csv') => {
  const form = new FormData();
  form.append('file', new File([text], fileName, { type: 'text/csv' }));
  return app.request(`/api${base}/transfers/files`, {
    method: 'POST',
    headers: { cookie },
    body: form
  });
};

/** Runs queued jobs to the end, as a job server would. */
const runJobs = async () => {
  const server = createJobServer({
    db,
    definitions: createTransferJobs(db),
    id: 'worker',
    name: 'Worker',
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

const value = async (entity: string, attribute: string, locale = '*') =>
  (
    await json<{ value: unknown } | null>(
      call('GET', `${base}/entities/${entity}/values/${attribute}/${locale}/*`)
    )
  )?.value;

beforeEach(async () => {
  db = await createDatabase({ driver: 'sqlite', path: ':memory:' });
  await createAdminUser(db, argon2PasswordHasher, { username: 'admin', password });
  app = createApp({
    passwordHasher: argon2PasswordHasher,
    db,
    config,
    authProvider: createAuthProvider('local', { db, passwordHasher: argon2PasswordHasher }),
    tokenService: createJwtTokenService(config.jwt)
  });
  const login = await app.request('/api/auth/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ username: 'admin', password })
  });
  cookie = login.headers
    .getSetCookie()
    .map(c => c.split(';')[0])
    .join('; ');

  await db.locales.createLocale({
    workspace_id: 'default',
    code: 'en',
    label: 'English',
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
  const group = randomUUID();
  await db.attributes.createGroup({
    id: group,
    workspace_id: 'default',
    code: 'all',
    label: 'All',
    scope_kind: 'global',
    scope_id: null,
    sort_order: 0,
    created_at: now,
    updated_at: now
  });
  await db.entities.setEntityTypeGroups('default', typeId, [group]);

  const attribute = async (body: Record<string, unknown>) =>
    (
      await json<{ id: string }>(
        call('POST', `${base}/attributes`, { group_ids: [group], ...body })
      )
    ).id;
  name = await attribute({
    code: 'name',
    label: 'Name',
    type: 'text',
    config: {},
    localizable: true
  });
  weight = await attribute({
    code: 'weight',
    label: 'Weight',
    type: 'number',
    config: { decimals: 1 }
  });

  const entity = async (erp: string) => {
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
    await db.externalIdentifiers.add({
      workspace_id: 'default',
      entity_id: id,
      system: 'erp',
      id: erp,
      created_at: now
    });
    return id;
  };
  chair = await entity('E-1');
  table = await entity('E-2');
});

afterEach(() => db.core.close());

const mapping = (fileId: string) => ({
  file_id: fileId,
  match: { column: 'ERP', system: 'erp' },
  columns: [
    { column: 'Name', attribute_id: name, locale: 'en' },
    { column: 'Weight', attribute_id: weight }
  ]
});

describe('imports', () => {
  it('reads the columns and first rows of an upload', async () => {
    const response = await upload('ERP;Name;Weight\r\nE-1;Chair;4,5\r\n\r\nE-2;Table;12\r\n');
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      name: 'products.csv',
      columns: ['ERP', 'Name', 'Weight'],
      sample_rows: [
        ['E-1', 'Chair', '4,5'],
        ['E-2', 'Table', '12']
      ],
      row_count: 2
    });
  });

  it('refuses files that are too large, not UTF-8 or without column names', async () => {
    expect((await upload('a,b\n'.repeat(1000))).status).toBe(400);
    const latin1 = new Uint8Array([0x61, 0x0a, 0xe5, 0x0a]);
    const form = new FormData();
    form.append('file', new File([latin1], 'x.csv'));
    expect(
      (
        await app.request(`/api${base}/transfers/files`, {
          method: 'POST',
          headers: { cookie },
          body: form
        })
      ).status
    ).toBe(400);
    expect((await upload('a,,c\n1,2,3\n')).status).toBe(400);
    expect((await upload('a,a\n1,2\n')).status).toBe(400);
  });

  it('applies values row by row and reports the records that failed', async () => {
    const file = await json<{ id: string }>(
      upload(
        [
          'ERP,Name,Weight',
          'E-1,Chair,4.5',
          'E-404,Ghost,1',
          'E-2,Table,heavy',
          ',Nameless,2',
          'E-2,,12.5'
        ].join('\n')
      )
    );

    const started = await json(call('POST', `${base}/transfers/imports`, mapping(file.id)));
    expect(started).toMatchObject({ kind: 'import', status: 'queued', name: 'products.csv' });
    // A file is imported once
    expect((await call('POST', `${base}/transfers/imports`, mapping(file.id))).status).toBe(400);

    await runJobs();

    const run = await json(call('GET', `${base}/transfers/runs/${started['id']}`));
    expect(run).toMatchObject({
      status: 'succeeded',
      progress: { total: 5, done: 5, changed: 3, failed: 3 },
      can_resume: false
    });
    expect(await value(chair, name, 'en')).toBe('Chair');
    expect(await value(chair, weight)).toBe(4.5);
    // The rest of a row applies when one of its values fails; empty cells change nothing
    expect(await value(table, name, 'en')).toBe('Table');
    expect(await value(table, weight)).toBe(12.5);

    const errors = await json<{ items: Record<string, unknown>[]; next: number | null }>(
      call('GET', `${base}/transfers/runs/${started['id']}/errors`)
    );
    expect(errors.next).toBeNull();
    expect(errors.items).toMatchObject([
      { record_ref: 'row 3', record_key: 'E-404', code: 'unknown_record' },
      {
        record_ref: 'row 4',
        record_key: 'E-2',
        entity_id: table,
        field: 'weight:*:*',
        code: 'invalid_value'
      },
      { record_ref: 'row 5', record_key: null, code: 'missing_identifier' }
    ]);

    const report = await call('GET', `${base}/transfers/runs/${started['id']}/errors.csv`);
    expect(report.status).toBe(200);
    const rows = parseCsv(await report.text());
    expect(rows[0]).toEqual(['row', 'identifier', 'entity', 'field', 'code', 'message']);
    expect(rows).toHaveLength(4);
  });

  it('records each row as one version under the import source, and skips unchanged values', async () => {
    const text = 'ERP,Name,Weight\nE-1,Chair,4.5\n';
    const first = await json<{ id: string }>(upload(text));
    await call('POST', `${base}/transfers/imports`, mapping(first.id));
    await runJobs();
    const second = await json<{ id: string }>(upload(text));
    const again = await json(call('POST', `${base}/transfers/imports`, mapping(second.id)));
    await runJobs();

    expect(await json(call('GET', `${base}/transfers/runs/${again['id']}`))).toMatchObject({
      status: 'succeeded',
      progress: { done: 1, changed: 0, failed: 0 }
    });
    const candidates = await json<{ attribute_id: string; source: string }[]>(
      call('GET', `${base}/entities/${chair}/value-candidates`)
    );
    expect(candidates.map(candidate => candidate.source)).toEqual(['import', 'import']);
    const history = await json<{ items: Record<string, unknown>[] }>(
      call('GET', `${base}/entities/${chair}/history`)
    );
    expect(history.items).toMatchObject([
      { source: 'import', message: 'Import of products.csv', change_count: 2 }
    ]);
  });

  it('checks the mapping before it starts', async () => {
    const file = await json<{ id: string }>(upload('ERP,Name\nE-1,Chair\n'));
    const start = (body: Record<string, unknown>) =>
      call('POST', `${base}/transfers/imports`, { ...mapping(file.id), ...body });

    expect((await start({ columns: [{ column: 'Weight', attribute_id: weight }] })).status).toBe(
      400
    );
    expect((await start({ columns: [{ column: 'Name', attribute_id: name }] })).status).toBe(400);
    expect((await start({ match: { column: 'SKU', system: 'erp' } })).status).toBe(400);
  });
});

describe('runs', () => {
  it('lists the imports and exports of the workspace, and only resumes failed ones', async () => {
    const file = await json<{ id: string }>(upload('ERP,Name\nE-1,Chair\n'));
    const started = await json(
      call('POST', `${base}/transfers/imports`, {
        ...mapping(file.id),
        columns: [{ column: 'Name', attribute_id: name, locale: 'en' }]
      })
    );

    const list = await json<{ items: { id: string }[]; total: number }>(
      call('GET', `${base}/transfers/runs?kind=import`)
    );
    expect(list.total).toBe(1);
    expect(list.items[0]?.id).toBe(started['id']);
    expect((await json(call('GET', `${base}/transfers/runs?kind=export`)))['total']).toBe(0);

    expect((await call('POST', `${base}/transfers/runs/${started['id']}/resume`)).status).toBe(409);
    expect(
      await json(call('POST', `${base}/transfers/runs/${started['id']}/cancel`))
    ).toMatchObject({ status: 'cancelled', can_resume: true });
    expect(
      await json(call('POST', `${base}/transfers/runs/${started['id']}/resume`))
    ).toMatchObject({ status: 'queued' });
    await runJobs();
    expect(await value(chair, name, 'en')).toBe('Chair');
    expect((await call('GET', `${base}/transfers/runs/${randomUUID()}`)).status).toBe(404);
  });
});

describe('exports', () => {
  it('writes the values of the records to a file to download', async () => {
    await call('PUT', `${base}/entities/${chair}/values/${name}/en/*`, {
      value: 'Chair, "the" best'
    });
    await call('PUT', `${base}/entities/${chair}/values/${weight}/*/*`, { value: 4.5 });

    const started = await json(
      call('POST', `${base}/transfers/exports`, {
        attribute_ids: [name, weight],
        locales: ['en'],
        identifier_system: 'erp'
      })
    );
    await runJobs();

    const run = await json(call('GET', `${base}/transfers/runs/${started['id']}`));
    expect(run).toMatchObject({ status: 'succeeded', progress: { total: 2, done: 2, changed: 2 } });
    const download = await call('GET', `${base}/transfers/runs/${started['id']}/file`);
    expect(download.status).toBe(200);
    const rows = parseCsv(await download.text());
    expect(rows[0]).toEqual(['id', 'erp', 'status', 'name@en', 'weight']);
    expect(
      rows.slice(1).toSorted((a, b) => (a[1] as string).localeCompare(b[1] as string))
    ).toEqual([
      [chair, 'E-1', 'draft', 'Chair, "the" best', '4.5'],
      [table, 'E-2', 'draft', '', '']
    ]);
  });
});
