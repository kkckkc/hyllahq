import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { createApp } from '@hyllahq/server/app';
import { argon2PasswordHasher } from '@hyllahq/server/auth/argon2PasswordHasher';
import { createAuthProvider } from '@hyllahq/server/auth/authProviderRegistry';
import { createJwtTokenService } from '@hyllahq/server/auth/jwtTokenService';
import { loadServerConfig } from '@hyllahq/server/config';
import { createTestDatabase } from '@hyllahq/server/db/contract-tests/createTestDatabase';
import type { DatabaseAdapter } from '@hyllahq/server/db/database';
import { createAdminUser } from '@hyllahq/server/domain/auth/createAdminUser';
import { findConnector, findDam, findTranslationService } from '@hyllahq/server/plugins/extensions';
import { installPlugins } from '@hyllahq/server/plugins/serverPlugin';
import { syncAllWorkspaces } from '@hyllahq/server/plugins/syncPlugins';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import { examplePlugin } from './server';

const config = loadServerConfig({ JWT_SECRET: 'x'.repeat(32) });
const password = 'correct horse';
const base = '/workspaces/default';

const damAsset = {
  id: 'a 1',
  name: 'sheet.pdf',
  content_type: 'application/pdf',
  size: 8,
  revision: '1'
};

/** The other system of the connector. */
const received: { method: string; url: string; authorization?: string; body: string }[] = [];
let other: Server;

await new Promise<void>(resolve => {
  other = createServer(async (request, response) => {
    // A kept connection could be closed just as the next request is sent over it
    response.setHeader('connection', 'close');
    let body = '';
    for await (const chunk of request) body += chunk;
    received.push({
      method: request.method!,
      url: request.url!,
      authorization: request.headers.authorization,
      body
    });
    if (request.url!.startsWith('/dam/')) {
      const [path] = request.url!.split('?');
      if (path === '/dam/assets') {
        response.setHeader('content-type', 'application/json');
        response.end(JSON.stringify({ assets: [damAsset], next_cursor: '2' }));
      } else if (path === '/dam/assets/a%201') {
        response.setHeader('content-type', 'application/json');
        response.end(JSON.stringify(damAsset));
      } else if (path === '/dam/assets/a%201/file') {
        response.end('%PDF-1.7');
      } else {
        response.statusCode = 404;
        response.end();
      }
      return;
    }
    response.setHeader('content-type', 'application/json');
    if (!request.url!.startsWith('/translation-jobs')) {
      response.end(JSON.stringify({ records: [], cursor: 'next', done: true }));
    } else if (request.method === 'PUT') {
      response.end(JSON.stringify({ external_id: 'tms-1' }));
    } else {
      response.end(
        JSON.stringify({
          status: 'completed',
          translations: [{ key: 'k', value: 'Paket', details: { translator: 'Anna' } }]
        })
      );
    }
  }).listen(0, '127.0.0.1', resolve);
});
const url = `http://127.0.0.1:${(other!.address() as AddressInfo).port}/records`;

const damUrl = new URL('/dam/', url).href;

installPlugins([examplePlugin], { example: { url, damUrl, token: 'secret' } });

let db: DatabaseAdapter;
let app: ReturnType<typeof createApp>;
let cookie: string;

const call = (method: string, path: string, body?: unknown) =>
  app.request(`/api${path}`, {
    method,
    headers: { 'content-type': 'application/json', cookie },
    body: body === undefined ? undefined : JSON.stringify(body)
  });

const json = async <T = Record<string, unknown>>(response: Response | Promise<Response>) => {
  const resolved = await response;
  const parsed = await resolved.json();
  if (!resolved.ok) throw new Error(`${resolved.status}: ${JSON.stringify(parsed)}`);
  return parsed as T;
};

beforeEach(async () => {
  received.length = 0;
  db = await createTestDatabase();
  await createAdminUser(db, argon2PasswordHasher, { username: 'admin', password });
  await syncAllWorkspaces(db, [examplePlugin]);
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

afterAll(() => new Promise(resolve => other.close(resolve)));

describe('the example plugin', () => {
  it('adds a type, attributes, a rule and an AI provider that work together', async () => {
    const attributes = await json<{ id: string; code: string }[]>(
      call('GET', `${base}/attributes`)
    );
    const idOf = (code: string) => attributes.find(a => a.code === `example.${code}`)!.id;
    const types = await json<{ id: string; code: string }[]>(call('GET', `${base}/entity-types`));
    const { id } = await json<{ id: string }>(
      call('POST', `${base}/entities`, {
        entity_type_id: types.find(type => type.code === 'example.parcel')!.id
      })
    );
    const path = (code: string) => `${base}/entities/${id}/values/${idOf(code)}/*/*/*`;
    const set = (code: string, value: unknown) => json(call('PUT', path(code), { value }));

    await set('net_weight', 1.1);
    await set('packaging_weight', 0.2);
    await set('dimensions', { length: 30, width: 20, height: 10 });
    expect(await json(call('GET', path('total_weight')))).toMatchObject({ value: 1.3 });

    expect(
      await json(
        call('POST', `${path('description')}/suggestions`, { provider: 'example.template' })
      )
    ).toMatchObject({
      state: 'proposed',
      value: 'A parcel that weighs 1.3 kg and measures 30 x 20 x 10 cm.'
    });
  });

  it('sends records to and reads pages from the configured address', async () => {
    const { item: connector, config: settings } = findConnector('example.json')!;
    const context = {
      config: settings,
      workspaceId: 'default',
      signal: AbortSignal.timeout(5_000)
    };

    await connector.push!([], context);
    expect(await connector.pull!('from here', context)).toEqual({
      records: [],
      cursor: 'next',
      done: true
    });

    expect(received).toMatchObject([
      { method: 'POST', body: '{"records":[]}', authorization: 'Bearer secret' },
      { method: 'GET', url: '/records?cursor=from+here' }
    ]);
  });

  it('sends translation jobs to and asks for them at the configured address', async () => {
    const { item: service, config: settings } = findTranslationService('example.tms')!;
    const context = {
      config: settings,
      workspaceId: 'default',
      signal: AbortSignal.timeout(5_000)
    };
    const job = {
      id: 'job-1',
      name: 'Spring',
      source_locale: 'en',
      target_locale: 'sv',
      segments: []
    };

    expect(await service.submit(job, context)).toEqual({ external_id: 'tms-1' });
    expect(await service.poll('tms-1', context)).toEqual({
      status: 'completed',
      translations: [{ key: 'k', value: 'Paket', details: { translator: 'Anna' } }]
    });
    await service.cancel!('tms-1', context);

    expect(received).toMatchObject([
      { method: 'PUT', url: '/translation-jobs', body: JSON.stringify(job) },
      { method: 'GET', url: '/translation-jobs/tms-1' },
      { method: 'DELETE', url: '/translation-jobs/tms-1', authorization: 'Bearer secret' }
    ]);
  });
  it('searches the DAM and reads its assets at the configured address', async () => {
    const { item, config: settings } = findDam('example.dam')!;
    const context = { config: settings, workspaceId: 'default', signal: AbortSignal.timeout(5000) };

    expect(await item.search({ text: 'sheet', cursor: '1' }, context)).toEqual({
      assets: [damAsset],
      next_cursor: '2'
    });
    expect(await item.get('a 1', context)).toEqual(damAsset);
    expect(await item.get('gone', context)).toBeNull();
    expect(await new Response(await item.read('a 1', context)).text()).toBe('%PDF-1.7');
    expect(await item.preview!('a 1', context)).toBeNull();
    expect(received[0]).toMatchObject({
      url: '/dam/assets?q=sheet&cursor=1',
      authorization: 'Bearer secret'
    });
  });
});
