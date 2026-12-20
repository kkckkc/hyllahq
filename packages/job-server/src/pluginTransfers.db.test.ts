import { createApp } from '@hyllahq/server/app';
import { argon2PasswordHasher } from '@hyllahq/server/auth/argon2PasswordHasher';
import { createAuthProvider } from '@hyllahq/server/auth/authProviderRegistry';
import { createJwtTokenService } from '@hyllahq/server/auth/jwtTokenService';
import { loadServerConfig } from '@hyllahq/server/config';
import { createTestDatabase } from '@hyllahq/server/db/contract-tests/createTestDatabase';
import type { DatabaseAdapter } from '@hyllahq/server/db/database';
import { createAdminUser } from '@hyllahq/server/domain/auth/createAdminUser';
import { parseCsv } from '@hyllahq/server/domain/transfers/csv';
import { createTransferJobs } from '@hyllahq/server/domain/transfers/transferJobs';
import { fixturePlugin } from '@hyllahq/server/plugins/fixturePlugin';
import { installPlugins } from '@hyllahq/server/plugins/serverPlugin';
import { syncAllWorkspaces } from '@hyllahq/server/plugins/syncPlugins';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createJobServer } from './worker';

const config = loadServerConfig({ JWT_SECRET: 'x'.repeat(32) });
const password = 'correct horse';
const base = '/workspaces/default';

installPlugins([fixturePlugin]);

let db: DatabaseAdapter;
let app: ReturnType<typeof createApp>;
let cookie: string;

const call = (method: string, path: string, body?: unknown) =>
  app.request(`/api${path}`, {
    method,
    headers: { 'content-type': 'application/json', cookie },
    body: body === undefined ? undefined : JSON.stringify(body)
  });

const json = async <T = Record<string, unknown>>(response: Response | Promise<Response>) =>
  (await (await response).json()) as T;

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

const upload = (text: string) => {
  const form = new FormData();
  form.append('file', new File([text], 'footprints.csv', { type: 'text/csv' }));
  return app.request(`/api${base}/transfers/files`, {
    method: 'POST',
    headers: { cookie },
    body: form
  });
};

beforeEach(async () => {
  db = await createTestDatabase();
  await createAdminUser(db, argon2PasswordHasher, { username: 'admin', password });
  await syncAllWorkspaces(db, [fixturePlugin]);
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
});

afterEach(() => db.core.close());

describe('transfers of a plugin attribute', () => {
  it('reads back the cells it writes, under the namespaced code', async () => {
    const [attribute] = await json<{ id: string }[]>(call('GET', `${base}/attributes`));
    const [type] = await json<{ id: string }[]>(call('GET', `${base}/entity-types`));
    const { id } = await json<{ id: string }>(
      call('POST', `${base}/entities`, { entity_type_id: type!.id })
    );
    await db.externalIdentifiers.add({
      workspace_id: 'default',
      entity_id: id,
      system: 'erp',
      id: 'C-1',
      created_at: new Date()
    });
    const value = `${base}/entities/${id}/values/${attribute!.id}/*/*/*`;
    await call('PUT', value, { value: { kg: 4.2, method: 'ISO14067' } });

    const exported = await json(
      call('POST', `${base}/transfers/exports`, {
        attribute_ids: [attribute!.id],
        locales: ['*'],
        identifier_system: 'erp'
      })
    );
    await runJobs();
    const file = await (await call('GET', `${base}/transfers/runs/${exported['id']}/file`)).text();
    const rows = parseCsv(file);
    expect(rows[0]).toEqual(['id', 'erp', 'status', 'dpp.footprint']);
    expect(rows[1]).toEqual([id, 'C-1', 'draft', '4.2 ISO14067']);

    const uploaded = await json<{ id: string }>(upload('erp,dpp.footprint\nC-1,7.5 en15804\n'));
    const imported = await json(
      call('POST', `${base}/transfers/imports`, {
        file_id: uploaded.id,
        match: { column: 'erp', system: 'erp' },
        columns: [{ column: 'dpp.footprint', attribute_id: attribute!.id }]
      })
    );
    await runJobs();

    expect(await json(call('GET', `${base}/transfers/runs/${imported['id']}`))).toMatchObject({
      status: 'succeeded',
      progress: { failed: 0 }
    });
    // A hand edit outranks an import, so the imported value is the losing candidate
    const candidates = await json<{ source: string; value: unknown }[]>(
      call('GET', `${base}/entities/${id}/value-candidates`)
    );
    expect(candidates.find(candidate => candidate.source === 'import')?.value).toEqual({
      kg: 7.5,
      method: 'EN15804'
    });
  });
});
