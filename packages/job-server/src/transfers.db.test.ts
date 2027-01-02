import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { createApp } from '@hyllahq/server/app';
import { argon2PasswordHasher } from '@hyllahq/server/auth/argon2PasswordHasher';
import { createAuthProvider } from '@hyllahq/server/auth/authProviderRegistry';
import { createJwtTokenService } from '@hyllahq/server/auth/jwtTokenService';
import { loadServerConfig } from '@hyllahq/server/config';
import type { DatabaseAdapter } from '@hyllahq/server/db/database';
import { createTestDatabase } from '@hyllahq/server/db/contract-tests/createTestDatabase';
import { allowIdentifiers } from '@hyllahq/server/db/contract-tests/identifierTypes';
import { createAdminUser } from '@hyllahq/server/domain/auth/createAdminUser';
import { createAssetFetchJob } from '@hyllahq/server/domain/transfers/assetFetchJob';
import { parseCsv } from '@hyllahq/server/domain/transfers/csv';
import { createTransferJobs } from '@hyllahq/server/domain/transfers/transferJobs';
import { createMemoryStorage } from '@hyllahq/server/storage/memoryStorage';
import ExcelJS from 'exceljs';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createJobServer } from './worker';
import { everyDefaultAssetRole } from '@hyllahq/server/domain/assets/defaultAssetRoles';

const config = loadServerConfig({ JWT_SECRET: 'x'.repeat(32), IMPORT_MAX_FILE_BYTES: '20000' });
const password = 'correct horse';
const base = '/workspaces/default';
const now = new Date();

let db: DatabaseAdapter;
let app: ReturnType<typeof createApp>;
let cookie: string;
let name: string;
let weight: string;
let colour: string;
let related: string;
let chair: string;
let table: string;
let typeId: string;
let familyId: string;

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

const XLSX_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

/** A workbook of a note sheet and a product sheet whose columns are named on its second row. */
const workbook = async () => {
  const book = new ExcelJS.Workbook();
  book.addWorksheet('Notes').addRow(['Nothing to import here']);
  const sheet = book.addWorksheet('Products');
  sheet.addRow(['Price list from the supplier']);
  sheet.addRow(['ERP', 'Name', 'Weight']);
  sheet.addRow(['E-1', 'Chair', 4.5]);
  sheet.addRow(['E-404', 'Ghost', 1]);
  sheet.addRow(['E-2', 'Table', 12]);
  return new Uint8Array(await book.xlsx.writeBuffer());
};

const uploadWorkbook = async () => {
  const form = new FormData();
  form.append('file', new File([await workbook()], 'prices.xlsx', { type: XLSX_TYPE }));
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
    definitions: [
      ...createTransferJobs(db),
      createAssetFetchJob(db, createMemoryStorage(), {
        maxFileBytes: 1000,
        fetchAllowPrivateNetworks: true,
        fetchTimeoutMs: 5_000
      })
    ],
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
      call('GET', `${base}/entities/${entity}/values/${attribute}/${locale}/*/*`)
    )
  )?.value;

beforeEach(async () => {
  db = await createTestDatabase();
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
  typeId = randomUUID();
  familyId = randomUUID();
  await db.entities.createEntityType({
    asset_roles: everyDefaultAssetRole(),
    id: typeId,
    workspace_id: 'default',
    code: 'product',
    label: 'Product',
    can_be_categorized: true,
    plugin: null,
    sort_order: 0,
    created_at: now,
    updated_at: now
  });
  await allowIdentifiers(db, typeId, 'erp', 'gtin');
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
  colour = await attribute({
    code: 'colour',
    label: 'Colour',
    type: 'select',
    config: {
      options: [
        { code: 'red', label: 'Red' },
        { code: 'blue', label: 'Blue' }
      ]
    }
  });
  related = await attribute({
    code: 'related',
    label: 'Related',
    type: 'entity_reference',
    config: { entity_types: ['product'], multiple: true }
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

  it('reads an Excel workbook: its sheets, then the columns of the sheet and header row chosen', async () => {
    const response = await uploadWorkbook();
    expect(response.status).toBe(200);
    const file = await json<{ id: string }>(response);
    expect(file).toMatchObject({
      name: 'prices.xlsx',
      sheets: ['Notes', 'Products'],
      sheet: 'Notes',
      header_row: 1,
      columns: ['Nothing to import here']
    });

    const preview = await json(
      call('POST', `${base}/transfers/files/${file.id}/preview`, {
        sheet: 'Products',
        header_row: 2
      })
    );
    expect(preview).toMatchObject({
      sheet: 'Products',
      header_row: 2,
      columns: ['ERP', 'Name', 'Weight'],
      sample_rows: [
        ['E-1', 'Chair', '4.5'],
        ['E-404', 'Ghost', '1'],
        ['E-2', 'Table', '12']
      ],
      row_count: 3
    });
    // A row with nothing in it cannot name columns, and a sheet must exist
    expect(
      (
        await call('POST', `${base}/transfers/files/${file.id}/preview`, {
          sheet: 'Products',
          header_row: 9
        })
      ).status
    ).toBe(400);
    expect(
      (await call('POST', `${base}/transfers/files/${file.id}/preview`, { sheet: 'Nope' })).status
    ).toBe(400);
    // A CSV file has no sheets
    const csv = await json<{ id: string }>(upload('a,b\n1,2\n'));
    expect(
      (await call('POST', `${base}/transfers/files/${csv.id}/preview`, { sheet: 'x' })).status
    ).toBe(400);
  });

  it('imports the sheet and header row chosen of a workbook', async () => {
    const file = await json<{ id: string }>(uploadWorkbook());
    const started = await json(
      call('POST', `${base}/transfers/imports`, {
        ...mapping(file.id),
        sheet: 'Products',
        header_row: 2
      })
    );
    await runJobs();

    const run = await json(call('GET', `${base}/transfers/runs/${started['id']}`));
    expect(run).toMatchObject({
      status: 'succeeded',
      progress: { total: 3, done: 3, changed: 2, failed: 1 }
    });
    expect(await value(chair, name, 'en')).toBe('Chair');
    expect(await value(table, weight)).toBe(12);
    const errors = await json<{ items: Record<string, unknown>[] }>(
      call('GET', `${base}/transfers/runs/${started['id']}/errors`)
    );
    expect(errors.items).toMatchObject([
      { record_ref: 'row 3', record_key: 'E-404', code: 'unknown_record' }
    ]);
    // The first sheet has no such column
    const other = await json<{ id: string }>(uploadWorkbook());
    expect((await call('POST', `${base}/transfers/imports`, mapping(other.id))).status).toBe(400);
  });

  it('refuses files that are too large, not UTF-8 or without column names', async () => {
    expect((await upload('a,b\n'.repeat(10000))).status).toBe(400);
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
        field: 'weight:*:*:*',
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

  it('leaves what search and records show current after a row of several values', async () => {
    const file = await json<{ id: string }>(upload('ERP,Name,Weight\nE-1,Chair,4.5\n'));
    await json(call('POST', `${base}/transfers/imports`, mapping(file.id)));
    await runJobs();

    expect((await db.values.getResolved('default', chair)) ?? {}).toMatchObject({
      [name]: { 'en||': 'Chair' },
      [weight]: { '||': 4.5 }
    });
    const found = await db.entities.searchEntities('default', {
      entity_type_id: typeId,
      filter: {
        match: 'all',
        conditions: [
          { field: 'attribute', attribute_id: weight, op: 'range', min: '4.5', max: '4.5' },
          { field: 'text', text: 'chair' }
        ]
      },
      limit: 10,
      offset: 0
    });
    expect(found.items.map(item => item.entity.id)).toEqual([chair]);
  });

  it('records each row as one version under the import source, and skips unchanged values', async () => {
    const text = 'ERP,Name,Weight\nE-1,Chair,4.5\n';
    const first = await json<{ id: string }>(upload(text));
    const run = await json(call('POST', `${base}/transfers/imports`, mapping(first.id)));
    await runJobs();
    const second = await json<{ id: string }>(upload(text));
    const again = await json(call('POST', `${base}/transfers/imports`, mapping(second.id)));
    await runJobs();

    expect(await json(call('GET', `${base}/transfers/runs/${again['id']}`))).toMatchObject({
      status: 'succeeded',
      progress: { done: 1, changed: 0, failed: 0 }
    });
    const candidates = await json<
      { attribute_id: string; source: string; provenance: Record<string, unknown> }[]
    >(call('GET', `${base}/entities/${chair}/value-candidates`));
    expect(candidates.map(candidate => candidate.source)).toEqual(['import', 'import']);
    // Each value records the run that wrote it and where in the file it was read
    expect(candidates.find(candidate => candidate.attribute_id === name)?.provenance).toMatchObject(
      {
        source: 'import',
        actor: { name: expect.any(String) },
        token: null,
        job: run['id'],
        raw_ref: "products.csv, row 2, column 'Name'"
      }
    );
    const history = await json<{ items: Record<string, unknown>[] }>(
      call('GET', `${base}/entities/${chair}/history`)
    );
    expect(history.items).toMatchObject([
      { source: 'import', message: 'Import of products.csv', change_count: 2, job: run['id'] }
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

type Run = { id: string; status: string; progress: Record<string, number | null> };

const candidatesOf = async (entity: string) =>
  json<{ attribute_id: string; locale: string; source: string; value: unknown }[]>(
    call('GET', `${base}/entities/${entity}/value-candidates`)
  );

const versionsOf = async (entity: string) =>
  (await json<{ items: unknown[] }>(call('GET', `${base}/entities/${entity}/history`))).items
    .length;

const errorsOf = async (run: string) =>
  (
    await json<{ items: Record<string, unknown>[] }>(
      call('GET', `${base}/transfers/runs/${run}/errors`)
    )
  ).items;

describe('import sources', () => {
  const createSource = async (body: Record<string, unknown> = {}) =>
    json<{ id: string; code: string }>(
      call('POST', `${base}/import-sources`, {
        code: 'erp',
        name: 'ERP',
        match: { column: 'ERP', system: 'erp' },
        columns: [
          { column: 'Name', attribute_id: name, locale: 'en' },
          { column: 'Weight', attribute_id: weight },
          { column: 'Colour', attribute_id: colour, value_map: { RD: 'red', BL: 'blue' } },
          { column: 'Related', attribute_id: related, reference_system: 'erp' }
        ],
        ...body
      })
    );

  /** Uploads a file and imports it through the source, then returns the finished run. */
  const importWith = async (
    sourceId: string,
    text: string,
    extra: Record<string, unknown> = {}
  ) => {
    const file = await json<{ id: string }>(upload(text));
    const started = await call('POST', `${base}/transfers/imports`, {
      file_id: file.id,
      source_id: sourceId,
      ...extra
    });
    expect(started.status).toBe(200);
    const run = await json<Run>(started);
    await runJobs();
    return json<Run>(call('GET', `${base}/transfers/runs/${run.id}`));
  };

  const header = 'ERP,Name,Weight,Colour,Related\n';

  it('saves, lists, changes and deletes sources, checking their mapping', async () => {
    const source = await createSource();
    expect(source).toMatchObject({ code: 'erp', name: 'ERP', create: null });
    expect(
      (
        await call('POST', `${base}/import-sources`, {
          code: 'erp',
          name: 'Again',
          match: { column: 'ERP', system: 'erp' },
          columns: [{ column: 'Weight', attribute_id: weight }]
        })
      ).status
    ).toBe(409);

    const invalid = (columns: unknown[]) =>
      call('POST', `${base}/import-sources`, {
        code: 'other',
        name: 'Other',
        match: { column: 'ERP', system: 'erp' },
        columns
      });
    expect(
      (await invalid([{ column: 'Weight', attribute_id: weight, value_map: { a: 'b' } }])).status
    ).toBe(400);
    expect(
      (await invalid([{ column: 'Colour', attribute_id: colour, value_map: { RD: 'green' } }]))
        .status
    ).toBe(400);
    expect(
      (await invalid([{ column: 'Weight', attribute_id: weight, reference_system: 'erp' }])).status
    ).toBe(400);
    expect(
      (
        await invalid([
          { column: 'Weight', attribute_id: weight },
          { column: 'Mass', attribute_id: weight }
        ])
      ).status
    ).toBe(400);

    const updated = await json(
      call('PUT', `${base}/import-sources/${source.id}`, {
        name: 'The ERP',
        match: { column: 'SKU', system: 'erp' },
        columns: [{ column: 'Weight', attribute_id: weight }]
      })
    );
    expect(updated).toMatchObject({ code: 'erp', name: 'The ERP', match: { column: 'SKU' } });
    expect(await json<unknown[]>(call('GET', `${base}/import-sources`))).toHaveLength(1);
    const log = await json<{ items: { target_kind: string; action: string }[] }>(
      call('GET', `${base}/audit?kind=import_source`)
    );
    expect(log.items.map(item => item.action).sort()).toEqual(['create', 'update']);

    expect((await call('DELETE', `${base}/import-sources/${source.id}`)).status).toBe(200);
    expect((await call('GET', `${base}/import-sources/${source.id}`)).status).toBe(404);
  });

  it('writes values as the source, mapping codes and references', async () => {
    const source = await createSource();
    const run = await importWith(source.id, `${header}E-1,Chair,4.5,RD,E-2\nE-2,Table,12,BL,\n`);
    expect(run).toMatchObject({
      status: 'succeeded',
      progress: { total: 2, done: 2, changed: 2, failed: 0, unchanged: 0 }
    });
    expect(await value(chair, colour)).toBe('red');
    expect(await value(table, colour)).toBe('blue');
    expect(await value(chair, related)).toEqual([table]);
    expect(new Set((await candidatesOf(chair)).map(candidate => candidate.source))).toEqual(
      new Set(['import:erp'])
    );
  });

  it('reports codes and references the mapping cannot resolve on their record', async () => {
    const source = await createSource();
    const run = await importWith(source.id, `${header}E-1,Chair,4.5,XX,E-9\nE-2,Table,12,BL,\n`);
    expect(run.progress).toMatchObject({ done: 2, changed: 2, failed: 1 });
    expect(await errorsOf(run.id)).toMatchObject([
      { record_ref: 'row 2', entity_id: chair, field: 'colour:*:*:*', code: 'unmapped_value' },
      { record_ref: 'row 2', entity_id: chair, field: 'related:*:*:*', code: 'unknown_reference' }
    ]);
    expect(await value(chair, name, 'en')).toBe('Chair');
    expect(await value(table, colour)).toBe('blue');
  });

  it('applies only the rows and values that changed since the last import', async () => {
    const source = await createSource();
    await importWith(source.id, `${header}E-1,Chair,4.5,RD,\nE-2,Table,12,BL,\n`);
    const versions = await versionsOf(chair);

    const same = await importWith(source.id, `${header}E-1,Chair,4.5,RD,\nE-2,Table,12,BL,\n`);
    expect(same.progress).toMatchObject({ done: 2, changed: 0, unchanged: 2, failed: 0 });
    expect(await versionsOf(chair)).toBe(versions);

    const one = await importWith(source.id, `${header}E-1,Chair,5,RD,\nE-2,Table,12,BL,\n`);
    expect(one.progress).toMatchObject({ done: 2, changed: 1, unchanged: 1 });
    expect(await value(chair, weight)).toBe(5);
    const history = await json<{ items: { change_count: number }[] }>(
      call('GET', `${base}/entities/${chair}/history`)
    );
    expect(history.items[0]?.change_count).toBe(1);

    // Applying everything again changes nothing and leaves no empty versions
    const all = await importWith(source.id, `${header}E-1,Chair,5,RD,\nE-2,Table,12,BL,\n`, {
      reapply: true
    });
    expect(all.progress).toMatchObject({ done: 2, changed: 0, unchanged: 0 });
    expect(await versionsOf(chair)).toBe(versions + 1);
  });

  it('applies every row again once the mapping changes', async () => {
    const source = await createSource();
    await importWith(source.id, `${header}E-1,Chair,4.5,RD,\n`);
    await call('PUT', `${base}/import-sources/${source.id}`, {
      name: 'ERP',
      match: { column: 'ERP', system: 'erp' },
      columns: [{ column: 'Colour', attribute_id: colour, value_map: { RD: 'blue' } }]
    });
    const run = await importWith(source.id, `${header}E-1,Chair,4.5,RD,\n`);
    expect(run.progress).toMatchObject({ changed: 1, unchanged: 0 });
    expect(await value(chair, colour)).toBe('blue');
  });

  it("clears the source's own value for an empty cell, keeping values set by hand", async () => {
    const source = await createSource();
    await importWith(source.id, `${header}E-1,Chair,4.5,RD,\n`);
    await call('PUT', `${base}/entities/${chair}/values/${name}/en/*/*`, { value: 'Armchair' });

    const run = await importWith(source.id, `${header}E-1,,,RD,\n`);
    expect(run.progress).toMatchObject({ changed: 1, failed: 0 });
    expect(await value(chair, weight)).toBeUndefined();
    expect(await value(chair, name, 'en')).toBe('Armchair');
    expect((await candidatesOf(chair)).map(c => [c.attribute_id, c.source]).sort()).toEqual(
      [
        [colour, 'import:erp'],
        [name, 'ui']
      ].sort()
    );

    // A one-off import keeps values for empty cells unless asked
    const file = await json<{ id: string }>(upload('ERP,Colour\nE-1,\n'));
    await call('POST', `${base}/transfers/imports`, {
      file_id: file.id,
      match: { column: 'ERP', system: 'erp' },
      columns: [{ column: 'Colour', attribute_id: colour }],
      source: 'import:erp'
    });
    await runJobs();
    expect(await value(chair, colour)).toBe('red');
  });

  it('reports values the attribute does not let the source write, applying the rest', async () => {
    await call('PATCH', `${base}/attributes/${weight}`, { sources: ['ui'] });
    const source = await createSource();
    const run = await importWith(source.id, `${header}E-1,Chair,4.5,RD,\n`);
    expect(run.progress).toMatchObject({ done: 1, changed: 1, failed: 1 });
    expect(await errorsOf(run.id)).toMatchObject([
      { entity_id: chair, field: 'weight:*:*:*', code: 'source_not_allowed' }
    ]);
    expect(await value(chair, weight)).toBeUndefined();
    expect(await value(chair, colour)).toBe('red');
  });

  it('applies the precedence an attribute inherits from its group', async () => {
    const { group_ids } = await json<{ group_ids: string[] }>(
      call('GET', `${base}/attributes/${weight}`)
    );
    const handmade = await json<{ id: string }>(
      call('POST', `${base}/attribute-groups`, {
        code: 'handmade',
        label: 'Handmade',
        sources: ['ui']
      })
    );
    await call('PATCH', `${base}/attributes/${weight}`, { group_ids: [...group_ids, handmade.id] });
    const source = await createSource();
    const run = await importWith(source.id, `${header}E-1,Chair,4.5,RD,\n`);
    expect(await errorsOf(run.id)).toMatchObject([
      { entity_id: chair, field: 'weight:*:*:*', code: 'source_not_allowed' }
    ]);
    expect(await value(chair, weight)).toBeUndefined();
  });

  it('lets an owning source win over a value set by hand', async () => {
    await call('PATCH', `${base}/attributes/${name}`, { sources: ['import:erp', 'ui'] });
    const source = await createSource();
    await call('PUT', `${base}/entities/${chair}/values/${name}/en/*/*`, { value: 'Armchair' });
    await importWith(source.id, `${header}E-1,Chair,4.5,RD,\n`);
    expect(await value(chair, name, 'en')).toBe('Chair');
  });

  it('raises a conflict to review when an import changes a value set by hand', async () => {
    const source = await createSource();
    await call('PUT', `${base}/entities/${chair}/values/${name}/en/*/*`, { value: 'Armchair' });
    const first = await importWith(source.id, `${header}E-1,Chair,4.5,RD,\n`);
    expect(await value(chair, name, 'en')).toBe('Armchair');

    type Conflicts = {
      items: { id: string; job: string; upstream_value: unknown; revision: string }[];
    };
    const conflicts = await json<Conflicts>(call('GET', `${base}/conflicts`));
    expect(conflicts.items).toMatchObject([{ job: first.id, upstream_value: 'Chair' }]);
    expect(await json(call('GET', `${base}/conflicts/count?job=${first.id}`))).toEqual({
      open: 1
    });

    // Applied again, the same value raises nothing new
    await importWith(source.id, `${header}E-1,Chair,4.5,RD,\n`, { reapply: true });
    expect((await json<Conflicts>(call('GET', `${base}/conflicts`))).items).toHaveLength(1);

    // Kept by hand, the import value stays rejected when the same file comes again
    const [conflict] = conflicts.items;
    const kept = await call('POST', `${base}/conflicts/${conflict!.id}/resolve`, {
      resolution: 'reject',
      revision: conflict!.revision
    });
    expect(kept.status).toBe(200);
    const again = await importWith(source.id, `${header}E-1,Chair,4.5,RD,\n`, { reapply: true });
    expect(again.progress).toMatchObject({ changed: 0, failed: 0 });
    expect((await json<Conflicts>(call('GET', `${base}/conflicts`))).items).toEqual([]);
    expect(await value(chair, name, 'en')).toBe('Armchair');
  });

  it('retries a row with errors on the next import', async () => {
    const source = await createSource();
    const first = await importWith(source.id, `${header}E-1,Chair,heavy,RD,\n`);
    expect(first.progress).toMatchObject({ failed: 1 });
    const again = await importWith(source.id, `${header}E-1,Chair,heavy,RD,\n`);
    expect(again.progress).toMatchObject({ failed: 1, unchanged: 0 });
  });

  it('creates records for identifiers no record has, when the source says so', async () => {
    await call('POST', `${base}/catalogs`, { code: 'web', label: 'Web' });
    const source = await createSource({
      create: { entity_type_id: typeId, family_id: familyId, catalog_codes: ['web'] }
    });
    const run = await importWith(source.id, `${header}E-3,Stool,2,BL,E-1\n`);
    expect(run.progress).toMatchObject({ done: 1, changed: 1, failed: 0 });

    const stool = (await json<{ id: string }>(call('GET', `${base}/identifiers/erp/E-3`))).id;
    expect(await value(stool, name, 'en')).toBe('Stool');
    expect(await value(stool, related)).toEqual([chair]);
    const history = await json<{ items: { change_count: number }[] }>(
      call('GET', `${base}/entities/${stool}/history`)
    );
    expect(history.items).toHaveLength(1);

    const unknown = await importWith(
      (await createSource({ code: 'plm' })).id,
      'ERP,Name,Weight,Colour,Related\nE-4,Bench,,,\n'
    );
    expect(await errorsOf(unknown.id)).toMatchObject([{ code: 'unknown_record' }]);
  });

  it('refuses a source and a mapping together, and a source that is gone', async () => {
    const source = await createSource();
    const file = await json<{ id: string }>(upload(`${header}E-1,Chair,1,RD,\n`));
    expect(
      (
        await call('POST', `${base}/transfers/imports`, {
          ...mapping(file.id),
          source_id: source.id
        })
      ).status
    ).toBe(400);
    expect(
      (
        await call('POST', `${base}/transfers/imports`, {
          file_id: file.id,
          source_id: 'missing'
        })
      ).status
    ).toBe(404);
    expect((await call('POST', `${base}/transfers/imports`, { file_id: file.id })).status).toBe(
      400
    );
  });
  describe('pushed JSON records', () => {
    const tokenWith = async (capabilities: string[]) =>
      (
        await json<{ token: string }>(
          call('POST', '/auth/tokens', { name: 'ERP', workspace: 'default', capabilities })
        )
      ).token;

    const pushAs = (token: string, sourceId: string, body: Record<string, unknown>) =>
      app.request(`/api${base}/import-sources/${sourceId}/records`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
        body: JSON.stringify(body)
      });

    /** Pushes records with a token that may edit data, then returns the finished run. */
    const push = async (sourceId: string, records: unknown[], extra = {}) => {
      const token = await tokenWith(['workspace.view', 'data.view', 'data.edit']);
      const started = await pushAs(token, sourceId, { records, ...extra });
      expect(started.status).toBe(200);
      const run = await json<Run & { kind: string }>(started);
      expect(run.kind).toBe('import');
      await runJobs();
      return json<Run>(call('GET', `${base}/transfers/runs/${run.id}`));
    };

    it('writes values as the source, with the token and record as provenance', async () => {
      const source = await createSource();
      const run = await push(source.id, [
        { ERP: 'E-1', Name: 'Chair', Weight: 4.5, Colour: 'RD', Related: ['E-2'] },
        { ERP: 'E-2', Name: 'Table', Weight: '12', Colour: 'BL' }
      ]);
      expect(run).toMatchObject({
        status: 'succeeded',
        progress: { total: 2, done: 2, changed: 2, failed: 0, unchanged: 0 }
      });
      expect(await value(chair, name, 'en')).toBe('Chair');
      expect(await value(chair, weight)).toBe(4.5);
      expect(await value(table, weight)).toBe(12);
      expect(await value(chair, colour)).toBe('red');
      expect(await value(chair, related)).toEqual([table]);
      const candidates = await json<
        { attribute_id: string; source: string; provenance: Record<string, unknown> }[]
      >(call('GET', `${base}/entities/${chair}/value-candidates`));
      expect(new Set(candidates.map(candidate => candidate.source))).toEqual(
        new Set(['import:erp'])
      );
      expect(
        candidates.find(candidate => candidate.attribute_id === weight)?.provenance
      ).toMatchObject({
        job: run.id,
        token: { name: 'ERP' },
        raw_ref: expect.stringMatching(/^erp-.*\.json, record 1, field 'Weight'$/)
      });
    });

    it('skips records unchanged since the source applied them, from a file or a push', async () => {
      const source = await createSource();
      await importWith(source.id, `${header}E-1,Chair,4.5,RD,\n`);
      const same = await push(source.id, [
        { ERP: 'E-1', Name: 'Chair', Weight: '4.5', Colour: 'RD', Related: '' }
      ]);
      expect(same.progress).toMatchObject({ changed: 0, unchanged: 1 });

      const records = [
        { ERP: 'E-1', Name: 'Chair' },
        { ERP: 'E-2', Name: 'Table' }
      ];
      await push(source.id, records);
      const again = await push(source.id, [records[0], { ERP: 'E-2', Name: 'Desk' }]);
      expect(again.progress).toMatchObject({ done: 2, changed: 1, unchanged: 1 });
      expect(await value(table, name, 'en')).toBe('Desk');
      const all = await push(source.id, records, { reapply: true });
      expect(all.progress).toMatchObject({ unchanged: 0 });
    });

    it('keeps the value of a property left out and removes it for null', async () => {
      const source = await createSource();
      await push(source.id, [{ ERP: 'E-1', Name: 'Chair', Weight: 4.5 }]);
      await push(source.id, [{ ERP: 'E-1', Name: 'Armchair' }]);
      expect(await value(chair, weight)).toBe(4.5);
      await push(source.id, [{ ERP: 'E-1', Weight: null }]);
      expect(await value(chair, weight)).toBeUndefined();
      expect(await value(chair, name, 'en')).toBe('Armchair');
    });

    it('reports the records that failed and applies the rest', async () => {
      const source = await createSource();
      const run = await push(source.id, [
        { Name: 'Nameless' },
        { ERP: 'E-1', Weight: 'heavy', Colour: 'XX' },
        { ERP: 'E-2', Name: 'Table', Colour: 4 },
        { ERP: 'E-9', Name: 'Ghost' }
      ]);
      expect(run.progress).toMatchObject({ done: 4, failed: 4 });
      expect(await errorsOf(run.id)).toMatchObject([
        { record_ref: 'record 1', code: 'missing_identifier' },
        { record_ref: 'record 2', field: 'weight:*:*:*', code: 'invalid_value' },
        { record_ref: 'record 2', field: 'colour:*:*:*', code: 'unmapped_value' },
        { record_ref: 'record 3', field: 'colour:*:*:*', code: 'unmapped_value' },
        { record_ref: 'record 4', record_key: 'E-9', code: 'unknown_record' }
      ]);
      expect(await value(table, name, 'en')).toBe('Table');
    });

    it('creates records when the source says so, matching numeric identifiers', async () => {
      const source = await createSource({
        create: { entity_type_id: typeId, family_id: familyId, catalog_codes: [] }
      });
      const run = await push(source.id, [{ ERP: 3, Name: 'Stool' }]);
      expect(run.progress).toMatchObject({ changed: 1, failed: 0 });
      const stool = (await json<{ id: string }>(call('GET', `${base}/identifiers/erp/3`))).id;
      expect(await value(stool, name, 'en')).toBe('Stool');
    });

    it('creates no record with an identifier its type does not take', async () => {
      const create = { entity_type_id: typeId, family_id: familyId, catalog_codes: [] };
      const mapping = {
        name: 'SKU',
        columns: [{ column: 'Name', attribute_id: name, locale: 'en' }],
        create
      };
      const undefinedType = await call('POST', `${base}/import-sources`, {
        ...mapping,
        code: 'sku',
        match: { column: 'ERP', system: 'sku' }
      });
      expect(undefinedType.status).toBe(400);
      expect(await undefinedType.text()).toContain('cannot have sku identifiers');

      await call('PATCH', `${base}/entity-types/${typeId}/identifier-types/erp`, {
        format: 'digits'
      });
      const source = await createSource({ create });
      const run = await push(source.id, [
        { ERP: 'N-1', Name: 'Stool' },
        { ERP: 77, Name: 'Bench' }
      ]);
      expect(run.progress).toMatchObject({ changed: 1, failed: 1 });
      expect(await errorsOf(run.id)).toMatchObject([
        { record_key: 'N-1', code: 'identifier_format' }
      ]);
    });

    it('refuses pushes that are not records, too many, too large or not allowed', async () => {
      const source = await createSource();
      const token = await tokenWith(['workspace.view', 'data.view', 'data.edit']);
      const status = async (body: Record<string, unknown>, id = source.id, as = token) =>
        (await pushAs(as, id, body)).status;
      expect(await status({ records: [] })).toBe(400);
      expect(await status({ records: ['E-1'] })).toBe(400);
      expect(await status({ records: Array.from({ length: 1001 }, () => ({ ERP: 'E-1' })) })).toBe(
        400
      );
      expect(await status({ records: [{ ERP: 'E-1', Name: 'x'.repeat(30000) }] })).toBe(400);
      expect(await status({ records: [{ ERP: 'E-1' }] }, 'missing')).toBe(404);
      const reader = await tokenWith(['workspace.view', 'data.view']);
      expect(await status({ records: [{ ERP: 'E-1' }] }, source.id, reader)).toBe(403);
    });
  });
});

describe('import structure', () => {
  const importColumns = async (
    text: string,
    columns: Record<string, unknown>[],
    extra: Record<string, unknown> = {}
  ) => {
    const file = await json<{ id: string }>(upload(text));
    const started = await json<Run>(
      call('POST', `${base}/transfers/imports`, {
        file_id: file.id,
        match: { column: 'ERP', system: 'erp' },
        columns,
        ...extra
      })
    );
    await runJobs();
    return json<Run>(call('GET', `${base}/transfers/runs/${started.id}`));
  };

  const categoriesOf = async (entity: string) =>
    (await json<{ code: string }[]>(call('GET', `${base}/entities/${entity}/categories`)))
      .map(category => category.code)
      .sort();

  it('places records in categories, reporting codes that do not exist', async () => {
    await call('POST', `${base}/category-trees`, { code: 'shop', label: 'Shop', kind: 'channel' });
    for (const code of ['seating', 'office']) {
      await call('POST', `${base}/category-trees/shop/categories`, { code, label: code });
    }
    const columns = [{ kind: 'category', column: 'Cats', tree_code: 'shop' }];
    const run = await importColumns('ERP,Cats\nE-1,seating|office\nE-2,seating|nowhere\n', columns);
    expect(run.progress).toMatchObject({ done: 2, changed: 2, failed: 1 });
    expect(await categoriesOf(chair)).toEqual(['office', 'seating']);
    // The rest of the row still applies
    expect(await categoriesOf(table)).toEqual(['seating']);
    expect(await errorsOf(run.id)).toMatchObject([
      { record_key: 'E-2', field: 'Cats', code: 'unknown_category' }
    ]);

    // Importing again adds nothing
    const again = await importColumns('ERP,Cats\nE-1,seating|office\n', columns, {
      source: 'import:again'
    });
    expect(again.progress).toMatchObject({ changed: 0, failed: 0 });
    expect(await categoriesOf(chair)).toEqual(['office', 'seating']);
  });

  it('pins records in a smart category unless they match its criteria', async () => {
    await call('POST', `${base}/category-trees`, { code: 'shop', label: 'Shop', kind: 'channel' });
    const { entity_type_id } = (await db.entities.getEntity('default', chair))!;
    for (const [code, status] of [
      ['same', (await db.entities.getEntity('default', chair))!.status],
      ['gone', 'archived']
    ]) {
      await call('POST', `${base}/category-trees/shop/categories`, {
        code,
        label: code,
        rule: { entity_type_id, status }
      });
    }
    const run = await importColumns('ERP,Cats\nE-1,same|gone\n', [
      { kind: 'category', column: 'Cats', tree_code: 'shop' }
    ]);
    expect(run.progress).toMatchObject({ changed: 1, failed: 0 });
    const placed = await json<{ code: string; reason: string }[]>(
      call('GET', `${base}/entities/${chair}/categories`)
    );
    expect(placed.map(one => `${one.code}:${one.reason}`).sort()).toEqual([
      'gone:pinned',
      'same:rule'
    ]);
  });

  it('fetches and links the files of asset columns, reporting each URL that fails', async () => {
    const files: Record<string, string> = {
      '/sheet.pdf': '%PDF-1.4 sheet',
      '/copy.pdf': '%PDF-1.4 sheet',
      '/notes.txt': 'plain text that is no asset',
      '/large.pdf': `%PDF-1.4 ${'x'.repeat(2000)}`
    };
    const requested: string[] = [];
    const server = createServer((request, response) => {
      requested.push(request.url!);
      const body = files[request.url!];
      if (body === undefined) return response.writeHead(404).end();
      return response.end(body);
    });
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    try {
      const roles = await db.assetLinks.listRoles('default');
      const role = roles.find(candidate => candidate.kinds.includes('document'))!.code;
      const documents = [{ kind: 'asset', column: 'Files', role_code: role }];
      const urls = ['sheet.pdf', 'missing.pdf', 'notes.txt', 'large.pdf']
        .map(file => `${origin}/${file}`)
        .join('|');

      const run = await importColumns(
        `ERP,Files\nE-1,${urls}\nE-2,${origin}/copy.pdf|ftp://example.com/a.pdf\n`,
        documents
      );
      expect(run.progress).toMatchObject({ done: 2, failed: 0 });
      await runJobs();

      const links = await db.assetLinks.listLinks('default', [chair, table]);
      expect(links).toHaveLength(2);
      // The same file at two URLs is one asset
      expect(new Set(links.map(link => link.asset_id)).size).toBe(1);

      const runs = await json<{ items: Run[] }>(call('GET', `${base}/transfers/runs`));
      const fetch = runs.items.find(item => item.id !== run.id)!;
      expect(fetch).toMatchObject({
        status: 'succeeded',
        name: 'Assets of products.csv',
        progress: { done: 2, changed: 2, failed: 2 }
      });
      expect((await errorsOf(fetch.id)).map(error => error.code)).toEqual([
        'asset_fetch_failed',
        'asset_rejected',
        'asset_rejected',
        'asset_fetch_failed'
      ]);

      // Importing again links nothing more
      await importColumns(`ERP,Files\nE-1,${origin}/sheet.pdf\n`, documents);
      await runJobs();
      expect(await db.assetLinks.listLinks('default', [chair, table])).toHaveLength(2);
      expect(requested.filter(url => url === '/sheet.pdf')).toHaveLength(2);

      // Nothing is fetched for a role that records of the type do not accept
      const { entity_type_id: id } = (await db.entities.getEntity('default', table))!;
      await db.entities.updateEntityType({
        id,
        workspace_id: 'default',
        asset_roles: [],
        updated_at: new Date()
      });
      requested.length = 0;
      await importColumns(`ERP,Files\nE-2,${origin}/sheet.pdf\n`, documents, {
        source: 'import:refused'
      });
      await runJobs();
      expect(requested).toEqual([]);
      const { items } = await json<{ items: Run[] }>(call('GET', `${base}/transfers/runs`));
      const messages = await Promise.all(items.map(item => errorsOf(item.id)));
      expect(messages.flat().map(error => error.code)).toContain('asset_link_failed');
    } finally {
      server.close();
    }
  });

  it('relates records by identifier, reporting those it cannot find', async () => {
    await call('POST', `${base}/relation-types`, { code: 'accessory_of', label: 'Accessory of' });
    const columns = [
      { kind: 'relation', column: 'Accessories', relation_type_code: 'accessory_of', system: 'erp' }
    ];
    const run = await importColumns('ERP,Accessories\nE-1,E-2|E-404\n', columns);
    expect(run.progress).toMatchObject({ done: 1, changed: 1, failed: 1 });
    expect(await errorsOf(run.id)).toMatchObject([
      { record_key: 'E-1', field: 'Accessories', code: 'unknown_relation_target' }
    ]);
    const relations = await json<{ direction: string; other_id: string }[]>(
      call('GET', `${base}/entities/${chair}/relations`)
    );
    expect(relations).toMatchObject([{ direction: 'outgoing', other_id: table }]);

    // Again, and from the other end, which is the same relation
    await importColumns('ERP,Accessories\nE-1,E-2\n', columns, { reapply: true });
    const inverse = [{ ...columns[0], direction: 'incoming' }];
    await importColumns('ERP,Accessories\nE-2,E-1\n', inverse);
    expect(await json<unknown[]>(call('GET', `${base}/entities/${chair}/relations`))).toHaveLength(
      1
    );
  });

  it('creates variants under a parent, in file order', async () => {
    const definition = await json<{ id: string }>(
      call('POST', `${base}/families/${familyId}/variant-definitions`, {
        code: 'by_colour',
        label: 'By colour',
        levels: [{ axes: [colour], attributes: [name] }]
      })
    );
    const root = randomUUID();
    await db.entities.createEntity({
      id: root,
      workspace_id: 'default',
      entity_type_id: typeId,
      family_id: familyId,
      parent_id: null,
      variant_definition_id: definition.id,
      axis_key: null,
      status: 'draft',
      created_at: now,
      updated_at: now
    });
    await db.externalIdentifiers.add({
      workspace_id: 'default',
      entity_id: root,
      system: 'erp',
      id: 'P-1',
      created_at: now
    });

    const create = { entity_type_id: typeId, family_id: familyId, catalog_codes: [] };
    const columns = [
      { kind: 'parent', column: 'Parent', system: 'erp' },
      { column: 'Colour', attribute_id: colour },
      { column: 'Name', attribute_id: name, locale: 'en' }
    ];
    const source = await json<{ id: string }>(
      call('POST', `${base}/import-sources`, {
        code: 'variants',
        name: 'Variants',
        match: { column: 'ERP', system: 'erp' },
        columns,
        create
      })
    );
    const file = await json<{ id: string }>(
      upload(
        [
          'ERP,Parent,Colour,Name',
          'V-1,P-1,red,Red chair',
          'V-2,P-1,blue,Blue chair',
          'V-3,P-404,blue,Orphan',
          'V-4,P-1,,No colour',
          'E-1,P-1,red,Chair'
        ].join('\n')
      )
    );
    const started = await json<Run>(
      call('POST', `${base}/transfers/imports`, { file_id: file.id, source_id: source.id })
    );
    await runJobs();
    const run = await json<Run>(call('GET', `${base}/transfers/runs/${started.id}`));
    expect(run.progress).toMatchObject({ done: 5, failed: 3 });
    expect(await errorsOf(run.id)).toMatchObject([
      { record_key: 'V-3', code: 'unknown_parent' },
      { record_key: 'V-4', code: 'variant_failed' },
      { record_key: 'E-1', code: 'parent_mismatch' }
    ]);

    const variant = (await json<{ id: string }>(call('GET', `${base}/identifiers/erp/V-1`))).id;
    expect(await value(variant, name, 'en')).toBe('Red chair');
    expect(await value(variant, colour)).toBe('red');
    const stored = await db.entities.getEntity('default', variant);
    expect(stored).toMatchObject({ parent_id: root, variant_definition_id: definition.id });
    // The record that existed was not moved
    expect((await db.entities.getEntity('default', chair))?.parent_id).toBeNull();
    expect(await value(chair, name, 'en')).toBe('Chair');
  });

  it('checks the mapping of categories, relations and parents before it starts', async () => {
    const file = await json<{ id: string }>(upload('ERP,Cats,Parent,Other\nE-1,a,b,c\n'));
    const start = (columns: Record<string, unknown>[]) =>
      call('POST', `${base}/transfers/imports`, {
        file_id: file.id,
        match: { column: 'ERP', system: 'erp' },
        columns
      });
    expect((await start([{ kind: 'category', column: 'Cats', tree_code: 'missing' }])).status).toBe(
      400
    );
    expect(
      (
        await start([
          { kind: 'relation', column: 'Cats', relation_type_code: 'missing', system: 'erp' }
        ])
      ).status
    ).toBe(400);
    expect(
      (
        await start([
          { kind: 'parent', column: 'Parent', system: 'erp' },
          { kind: 'parent', column: 'Other', system: 'erp' }
        ])
      ).status
    ).toBe(400);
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
    expect((await json(call('GET', `${base}/transfers/runs?kind=import,export`)))['total']).toBe(1);
    expect((await json(call('GET', `${base}/transfers/runs?kind=bulk,export`)))['total']).toBe(0);
    expect((await call('GET', `${base}/transfers/runs?kind=import,other`)).status).toBe(400);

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
    await call('PUT', `${base}/entities/${chair}/values/${name}/en/*/*`, {
      value: 'Chair, "the" best'
    });
    await call('PUT', `${base}/entities/${chair}/values/${weight}/*/*/*`, { value: 4.5 });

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

  it('imports and exports the values of a catalog', async () => {
    await json(call('POST', `${base}/catalogs`, { code: 'retail', label: 'Retail' }));
    await json(call('PATCH', `${base}/attributes/${name}`, { scopable: true }));
    await json(call('PUT', `${base}/entities/${chair}/values/${name}/en/*/*`, { value: 'Shared' }));
    const uploaded = await json<{ id: string }>(upload('ERP,Name\nE-1,Retail chair\n'));
    await json(
      call('POST', `${base}/transfers/imports`, {
        file_id: uploaded.id,
        match: { column: 'ERP', system: 'erp' },
        columns: [{ column: 'Name', attribute_id: name, locale: 'en', catalog: 'retail' }]
      })
    );
    await runJobs();

    const exported = async (scope: Record<string, string>) => {
      const started = await json(
        call('POST', `${base}/transfers/exports`, {
          attribute_ids: [name],
          locales: ['en'],
          ...scope
        })
      );
      await runJobs();
      const file = await call('GET', `${base}/transfers/runs/${started['id']}/file`);
      return parseCsv(await file.text())
        .find(row => row[0] === chair)
        ?.at(-1);
    };
    expect(await exported({})).toBe('Shared');
    expect(await exported({ content_catalog: 'retail' })).toBe('Retail chair');
  });

  it('writes only values one grant covers, falling back to those it does', async () => {
    await db.locales.createLocale({
      workspace_id: 'default',
      code: 'sv-SE',
      label: 'Swedish',
      fallback_code: 'en',
      enabled: true,
      created_at: now
    });
    const group = async (code: string) => {
      const id = randomUUID();
      await db.attributes.createGroup({
        id,
        workspace_id: 'default',
        code,
        label: code,
        scope_kind: 'global',
        scope_id: null,
        sort_order: 0,
        sources: null,
        created_at: now,
        updated_at: now
      });
      return id;
    };
    const copy = await group('copy');
    const tech = await group('tech');
    await db.entities.setEntityTypeGroups('default', typeId, [copy, tech]);
    const attribute = async (code: string, groupId: string) =>
      (
        await json<{ id: string }>(
          call('POST', `${base}/attributes`, {
            code,
            label: code,
            type: 'text',
            config: {},
            localizable: true,
            group_ids: [groupId]
          })
        )
      ).id;
    const title = await attribute('title', copy);
    const note = await attribute('note', tech);
    for (const [id, locale, text] of [
      [title, 'en', 'Title en'],
      [title, 'sv-SE', 'Title sv'],
      [note, 'en', 'Note en'],
      [note, 'sv-SE', 'Note sv']
    ]) {
      await call('PUT', `${base}/entities/${chair}/values/${id}/${locale}/*/*`, { value: text });
    }

    const user = await db.auth.createUser({
      id: randomUUID(),
      username: 'mixed',
      email: null,
      display_name: 'mixed',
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
      [
        { role_id: 'editor', catalogs: [], locales: ['sv-SE'], attribute_groups: [tech] },
        { role_id: 'viewer', catalogs: [], locales: ['en'], attribute_groups: [copy] }
      ],
      now
    );
    const login = await app.request('/api/auth/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username: 'mixed', password })
    });
    cookie = login.headers
      .getSetCookie()
      .map(c => c.split(';')[0])
      .join('; ');

    const started = await json(
      call('POST', `${base}/transfers/exports`, {
        attribute_ids: [title, note],
        locales: ['en', 'sv-SE']
      })
    );
    await runJobs();

    const download = await call('GET', `${base}/transfers/runs/${started['id']}/file`);
    const rows = parseCsv(await download.text());
    expect(rows[0]).toEqual(['id', 'status', 'title@en', 'title@sv-SE', 'note@en', 'note@sv-SE']);
    // The Swedish title is out of reach, so the English one stands in; nothing does for the note
    expect(rows.find(row => row[0] === chair)).toEqual([
      chair,
      'draft',
      'Title en',
      'Title en',
      '',
      'Note sv'
    ]);
  });
});

describe('authority over runs', () => {
  type Auth = Record<string, string>;
  type Authority = { can_manage: boolean; can_cancel: boolean; can_resume: boolean };

  const as = (auth: Auth, method: string, path: string, body?: unknown) =>
    app.request(`/api${base}/transfers${path}`, {
      method,
      headers: { 'content-type': 'application/json', ...auth },
      body: body === undefined ? undefined : JSON.stringify(body)
    });

  const tokenFor = async (body: Record<string, unknown> = {}): Promise<Auth> => {
    const { token } = await json<{ token: string }>(
      call('POST', '/auth/tokens', {
        name: 'Client',
        workspace: 'default',
        capabilities: ['workspace.view', 'data.view', 'data.edit'],
        ...body
      })
    );
    return { authorization: `Bearer ${token}` };
  };

  const member = async (username: string, role: string) => {
    const user = await db.auth.createUser({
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
    await db.workspaces.setMemberRoles('default', user.id, [role], now);
    const login = await app.request('/api/auth/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username, password })
    });
    const session: Auth = {
      cookie: login.headers
        .getSetCookie()
        .map(c => c.split(';')[0])
        .join('; ')
    };
    return { id: user.id, session };
  };

  const limitToWeb = (userId: string) =>
    db.workspaces.setMemberGrants(
      'default',
      userId,
      [{ role_id: 'editor', catalogs: ['web'], locales: [], attribute_groups: [] }],
      now
    );

  const startExport = async (auth: Auth) => {
    const response = await as(auth, 'POST', '/exports', {
      attribute_ids: [name],
      locales: ['en'],
      identifier_system: 'erp'
    });
    expect(response.status).toBe(200);
    return (await json<{ id: string }>(response)).id;
  };

  const exportedIdentifiers = async (auth: Auth, run: string) =>
    parseCsv(await (await as(auth, 'GET', `/runs/${run}/file`)).text())
      .slice(1)
      .map(row => row[1])
      .sort();

  /** The statuses of every way into a run, and what the run says the caller may do. */
  const access = async (auth: Auth, run: string) => {
    const flags = await json<Authority>(as(auth, 'GET', `/runs/${run}`));
    const statuses = [];
    for (const [method, path] of [
      ['GET', 'errors'],
      ['GET', 'errors.csv'],
      ['GET', 'file'],
      ['POST', 'cancel'],
      ['POST', 'resume']
    ] as const) {
      statuses.push((await as(auth, method, `/runs/${run}/${path}`)).status);
    }
    return {
      can_manage: flags.can_manage,
      can_cancel: flags.can_cancel,
      can_resume: flags.can_resume,
      statuses
    };
  };

  const refused = {
    can_manage: false,
    can_cancel: false,
    can_resume: false,
    statuses: [403, 403, 403, 403, 403]
  };

  const session = () => ({ cookie });

  beforeEach(async () => {
    await call('POST', `${base}/catalogs`, { code: 'web', label: 'Web' });
    await call('POST', `${base}/entities/${chair}/catalogs`, { catalog_code: 'web' });
  });

  it('refuses a token narrower than the run of its owner', async () => {
    const run = await startExport(session());
    await runJobs();
    const { group_ids } = await json<{ group_ids: string[] }>(
      call('GET', `${base}/attributes/${name}`)
    );

    for (const limits of [
      { catalogs: ['web'] },
      { locales: ['en'] },
      { attribute_groups: group_ids }
    ]) {
      expect(await access(await tokenFor(limits), run)).toEqual(refused);
    }
    // Reading is not enough to control an import
    const file = await json<{ id: string }>(upload('ERP,Name,Weight\nE-1,Chair,1\n'));
    const imported = await json<{ id: string }>(
      call('POST', `${base}/transfers/imports`, mapping(file.id))
    );
    const reader = await tokenFor({ capabilities: ['workspace.view', 'data.view'] });
    expect((await as(reader, 'GET', `/runs/${imported.id}/file`)).status).toBe(200);
    expect((await as(reader, 'POST', `/runs/${imported.id}/cancel`)).status).toBe(403);
  });

  it('lets a limited token use its own runs, as can the session of its owner', async () => {
    const limited = await tokenFor({ catalogs: ['web'] });
    const run = await startExport(limited);
    await runJobs();

    expect(await exportedIdentifiers(limited, run)).toEqual(['E-1']);
    expect(await exportedIdentifiers(session(), run)).toEqual(['E-1']);
    expect((await as(limited, 'GET', `/runs/${run}/errors.csv`)).status).toBe(200);
  });

  it('leaves the runs of others to workspace administrators', async () => {
    const editor = await member('editor', 'editor');
    const run = await startExport(editor.session);
    await runJobs();

    // Owned by a platform administrator, but a token is not one
    expect(await access(await tokenFor(), run)).toEqual(refused);
    const manager = await tokenFor({
      capabilities: ['workspace.view', 'data.view', 'data.edit', 'members.manage']
    });
    expect((await as(manager, 'GET', `/runs/${run}/file`)).status).toBe(200);
    expect((await as(session(), 'GET', `/runs/${run}/file`)).status).toBe(200);
    const workspaceAdmin = await member('boss', 'workspace_admin');
    expect((await as(workspaceAdmin.session, 'GET', `/runs/${run}/file`)).status).toBe(200);
    const other = await member('other', 'editor');
    expect(await access(other.session, run)).toEqual(refused);
  });

  it('refuses a user who no longer has access to what a run covers', async () => {
    const editor = await member('editor', 'editor');
    const run = await startExport(editor.session);
    await runJobs();
    expect((await as(editor.session, 'GET', `/runs/${run}/file`)).status).toBe(200);

    await limitToWeb(editor.id);
    expect(await access(editor.session, run)).toEqual(refused);
  });

  it('holds a run to the access its user had when starting it', async () => {
    const editor = await member('editor', 'editor');
    await limitToWeb(editor.id);
    const run = await startExport(editor.session);
    await db.workspaces.setMemberRoles('default', editor.id, ['editor'], now);
    await runJobs();

    expect(await exportedIdentifiers(editor.session, run)).toEqual(['E-1']);
  });

  describe('exports of what matches a filter', () => {
    const coloured = (op: string) => ({
      entity_type_id: typeId,
      record_filter: {
        match: 'all',
        conditions: [{ field: 'attribute', attribute_id: colour, op, values: ['red'] }]
      }
    });
    const start = (auth: Auth, selection: unknown, more = {}) =>
      as(auth, 'POST', '/exports', { attribute_ids: [name], locales: ['en'], selection, ...more });
    const exported = async (auth: Auth, selection: unknown) => {
      const response = await start(auth, selection);
      expect(response.status, await response.clone().text()).toBe(200);
      const { id } = await json<{ id: string }>(response);
      await runJobs();
      return parseCsv(await (await as(auth, 'GET', `/runs/${id}/file`)).text())
        .slice(1)
        .map(row => row[0])
        .sort();
    };
    const view = async (auth: Auth, visibility: string) =>
      (
        await json<{ id: string }>(
          app.request(`/api${base}/saved-views`, {
            method: 'POST',
            headers: { 'content-type': 'application/json', ...auth },
            body: JSON.stringify({ name: 'Red', visibility, ...coloured('any_of') })
          })
        )
      ).id;

    beforeEach(async () => {
      await call('PUT', `${base}/entities/${chair}/values/${colour}/*/*/*`, { value: 'red' });
    });

    it('holds what matches, with the variants below it, or its exact opposite', async () => {
      const variant = { ...(await db.entities.getEntity('default', chair))!, id: randomUUID() };
      await db.entities.createEntity({ ...variant, parent_id: chair, axis_key: 'a' });
      expect(await exported(session(), coloured('any_of'))).toEqual([chair, variant.id].sort());
      const others = await exported(session(), coloured('none_of'));
      expect(others).toContain(table);
      expect(others).not.toContain(chair);
      expect(others).not.toContain(variant.id);
    });

    it('takes the filter of a saved view the user can see', async () => {
      const editor = await member('editor', 'editor');
      const shared = await view(session(), 'workspace');
      const own = await view(session(), 'private');
      const following = (view_id: string) => ({ entity_type_id: typeId, view_id });
      expect(await exported(editor.session, following(shared))).toEqual([chair]);
      expect(await exported(session(), following(own))).toEqual([chair]);
      expect((await start(editor.session, following(own))).status).toBe(404);
      expect((await start(await tokenFor(), following(shared))).status).toBe(400);
    });

    it('holds only what the user can read', async () => {
      const limited = await tokenFor({ catalogs: ['web'] });
      expect(await exported(limited, coloured('any_of'))).toEqual([chair]);
      expect(await exported(limited, coloured('none_of'))).toEqual([]);

      const named = {
        entity_type_id: typeId,
        record_filter: {
          match: 'all',
          conditions: [{ field: 'attribute', attribute_id: name, op: 'is_empty', locale: 'en' }]
        }
      };
      await db.locales.createLocale({
        workspace_id: 'default',
        code: 'de',
        label: 'German',
        fallback_code: null,
        enabled: true,
        created_at: now
      });
      expect((await start(await tokenFor({ locales: ['de'] }), named)).status).toBe(403);
    });

    it('fails instead of exporting something else once a condition is broken', async () => {
      const outside = {
        entity_type_id: typeId,
        record_filter: {
          match: 'all',
          conditions: [{ field: 'catalog', op: 'none_of', values: ['old'] }]
        }
      };
      expect((await start(session(), outside)).status).toBe(400);
      await call('POST', `${base}/catalogs`, { code: 'old', label: 'Old' });
      expect((await start(session(), outside, { catalog: 'web' })).status).toBe(400);
      const { id } = await json<{ id: string }>(start(session(), outside));
      expect((await call('DELETE', `${base}/catalogs/old`)).ok).toBe(true);
      await runJobs();
      expect(await json(as(session(), 'GET', `/runs/${id}`))).toMatchObject({
        status: 'failed',
        error: expect.stringContaining('refers to something that is gone')
      });
    });
  });
});

describe('imports the change policy has the user propose', () => {
  type Request = {
    id: string;
    title: string;
    status: string;
    items?: { attribute_id: string; value: unknown; source: string }[];
  };
  let price: string;
  let pricing: string;

  const setPolicy = (policy: Record<string, string[]>) =>
    call('PUT', `${base}/change-policy`, {
      role_ids: [],
      user_ids: [],
      attribute_group_ids: [],
      ...policy
    });
  const requests = async (status = 'pending') => {
    const { items } = await json<{ items: Request[] }>(
      call('GET', `${base}/change-requests?status=${status}`)
    );
    return Promise.all(
      items.map(({ id }) => json<Request>(call('GET', `${base}/change-requests/${id}`)))
    );
  };
  const importText = async (text: string, extra: Record<string, unknown> = {}) => {
    const file = await json<{ id: string }>(upload(text));
    const started = await json<{ id: string }>(
      call('POST', `${base}/transfers/imports`, {
        file_id: file.id,
        source: 'import:erp',
        match: { column: 'ERP', system: 'erp' },
        columns: [
          { column: 'Weight', attribute_id: weight },
          { column: 'Price', attribute_id: price }
        ],
        ...extra
      })
    );
    await runJobs();
    return json<{ id: string; status: string; progress: Record<string, number> }>(
      call('GET', `${base}/transfers/runs/${started.id}`)
    );
  };
  const candidate = (attribute: string, source = 'import:erp') =>
    db.values.getCandidate({
      workspace_id: 'default',
      entity_id: chair,
      attribute_id: attribute,
      locale: '',
      catalog: '',
      channel: '',
      source
    });
  const approve = (id: string) => call('POST', `${base}/change-requests/${id}/approve`, {});
  /** Names the user who imports, leaving someone else to approve. */
  const bindImporter = async () => {
    const role = await json<{ id: string }>(
      call('POST', `${base}/roles`, {
        label: 'Approver',
        capabilities: ['workspace.view', 'data.view', 'data.approve']
      })
    );
    const boss = await db.auth.createUser({
      id: randomUUID(),
      username: 'boss',
      email: null,
      display_name: 'boss',
      auth_provider: 'local',
      password_hash: 'x',
      is_active: true,
      is_admin: false,
      created_at: now,
      updated_at: now
    });
    await db.workspaces.setMemberRoles('default', boss.id, [role.id], now);
    const admin = (await db.auth.listUsers()).find(user => user.username === 'admin')!;
    expect((await setPolicy({ user_ids: [admin.id] })).status).toBe(200);
  };

  beforeEach(async () => {
    const [all] = await db.attributes.listGroups('default');
    pricing = (
      await json<{ id: string }>(
        call('POST', `${base}/attribute-groups`, { code: 'pricing', label: 'Pricing' })
      )
    ).id;
    await db.entities.setEntityTypeGroups('default', typeId, [all!.id, pricing]);
    price = (
      await json<{ id: string }>(
        call('POST', `${base}/attributes`, {
          code: 'list_price',
          label: 'List price',
          type: 'number',
          config: { decimals: 2 },
          group_ids: [pricing]
        })
      )
    ).id;
  });

  it('writes the values not covered and proposes the rest as those of the source', async () => {
    await setPolicy({ attribute_group_ids: [pricing] });
    const run = await importText('ERP;Weight;Price\nE-1;4;10\nE-2;5;\n');
    expect(run).toMatchObject({
      status: 'succeeded',
      progress: { done: 2, changed: 2, proposed: 1, failed: 0 }
    });
    expect((await candidate(weight))?.value).toBe(4);
    expect(await candidate(price)).toBeNull();
    const [request, ...others] = await requests();
    expect(others).toEqual([]);
    expect(request).toMatchObject({
      title: 'Import of products.csv',
      items: [{ attribute_id: price, source: 'import:erp' }]
    });

    expect((await approve(request!.id)).status).toBe(200);
    expect(await candidate(price)).toMatchObject({
      value: 10,
      state: 'active',
      job: run.id,
      raw_ref: "products.csv, row 2, column 'Price'"
    });
    expect(await candidate(price, 'ui')).toBeNull();
  });

  it('reports a value that would be refused and proposes the others', async () => {
    await bindImporter();
    const run = await importText('ERP;Weight;Price\nE-1;4;ten\n');
    expect(run.progress).toMatchObject({ changed: 0, proposed: 1, failed: 1 });
    expect((await requests())[0]?.items?.map(item => item.attribute_id)).toEqual([weight]);
  });

  it('does not propose a row again, and replaces what waits when the row changes', async () => {
    await setPolicy({ attribute_group_ids: [pricing] });
    await importText('ERP;Weight;Price\nE-1;4;10\n');
    const again = await importText('ERP;Weight;Price\nE-1;4;10\n');
    expect(again.progress).toMatchObject({ proposed: 0, unchanged: 1 });
    // Another column changed, so the row is applied, but the price waits as it did
    const weighed = await importText('ERP;Weight;Price\nE-1;5;10\n');
    expect(weighed.progress).toMatchObject({ changed: 1, proposed: 0 });
    expect(await requests()).toHaveLength(1);

    await importText('ERP;Weight;Price\nE-1;5;11\n');
    const waiting = await requests();
    expect(waiting).toHaveLength(1);
    expect((await requests('withdrawn')).length).toBe(1);
    await approve(waiting[0]!.id);
    expect((await candidate(price))?.value).toBe(11);
  });

  it('keeps the values a narrower import of the same source has no say about', async () => {
    await bindImporter();
    await importText('ERP;Weight;Price\nE-1;4;10\n');
    await importText('ERP;Price\nE-1;11\n', {
      columns: [{ column: 'Price', attribute_id: price }]
    });
    const waiting = await requests();
    expect(waiting).toHaveLength(1);
    await approve(waiting[0]!.id);
    expect((await candidate(weight))?.value).toBe(4);
    expect((await candidate(price))?.value).toBe(11);
  });

  it('proposes a rejected value again only when it changes or everything is reapplied', async () => {
    await setPolicy({ attribute_group_ids: [pricing] });
    await importText('ERP;Weight;Price\nE-1;4;10\n');
    const [first] = await requests();
    await call('POST', `${base}/change-requests/${first!.id}/reject`, { comment: 'No' });

    await importText('ERP;Weight;Price\nE-1;5;10\n');
    expect(await requests()).toEqual([]);
    await importText('ERP;Weight;Price\nE-1;5;10\n', { reapply: true });
    expect(await requests()).toHaveLength(1);
  });

  it('creates no records and places none in categories for who must propose everything', async () => {
    await call('POST', `${base}/category-trees`, {
      code: 'web',
      label: 'Web',
      kind: 'channel'
    });
    await call('POST', `${base}/category-trees/web/categories`, { code: 'seats', label: 'Seats' });
    const source = await json<{ id: string }>(
      call('POST', `${base}/import-sources`, {
        code: 'erp',
        name: 'ERP',
        match: { column: 'ERP', system: 'erp' },
        columns: [
          { column: 'Weight', attribute_id: weight },
          { kind: 'category', column: 'Category', tree_code: 'web' }
        ],
        create: { entity_type_id: typeId, family_id: familyId, catalog_codes: [] }
      })
    );
    await bindImporter();
    const run = await importText('ERP;Weight;Category\nE-1;4;seats\nE-9;5;seats\n', {
      source_id: source.id,
      match: undefined,
      columns: undefined,
      source: undefined
    });
    expect(run.progress).toMatchObject({ changed: 0, proposed: 1, failed: 2 });
    const { items } = await json<{ items: { code: string; record_key: string }[] }>(
      call('GET', `${base}/transfers/runs/${run.id}/errors`)
    );
    expect(items.map(({ code, record_key }) => `${record_key}:${code}`)).toEqual([
      'E-1:must_propose',
      'E-9:must_propose'
    ]);
    expect(await db.externalIdentifiers.findEntityId('default', 'erp', 'E-9')).toBeNull();
  });
});
