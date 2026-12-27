import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../app';
import { argon2PasswordHasher } from '../../auth/argon2PasswordHasher';
import { createAuthProvider } from '../../auth/authProviderRegistry';
import { createJwtTokenService } from '../../auth/jwtTokenService';
import { loadServerConfig } from '../../config';
import type { DatabaseAdapter } from '../../db/database';
import { createTestDatabase } from '../../db/contract-tests/createTestDatabase';
import { repositoryPrototype } from '../../db/contract-tests/repositoryPrototype';
import { createAdminUser } from '../auth/createAdminUser';
import { hashApiToken } from './apiTokens';

const config = loadServerConfig({ JWT_SECRET: 'x'.repeat(32) });
const password = 'correct horse';

let db: DatabaseAdapter;
let app: ReturnType<typeof createApp>;
let admin: string;
let editor: string;

const login = async (username: string) => {
  const response = await app.request('/api/auth/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ username, password })
  });
  expect(response.status).toBe(200);
  return response.headers
    .getSetCookie()
    .map(cookie => cookie.split(';')[0])
    .join('; ');
};

const request = (method: string, path: string, headers: Record<string, string>, body?: unknown) =>
  app.request(`/api${path}`, {
    method,
    headers: { 'content-type': 'application/json', ...headers },
    body: body === undefined ? undefined : JSON.stringify(body)
  });

const call = (method: string, path: string, body?: unknown, cookie = admin) =>
  request(method, path, { cookie }, body);

const withToken = (method: string, path: string, token: string, body?: unknown) =>
  request(method, path, { authorization: `Bearer ${token}` }, body);

type Created = {
  id: string;
  token: string;
  prefix: string;
  locales: string[];
  attribute_groups: string[];
};

const createToken = async (body: Record<string, unknown> = {}, cookie = admin) => {
  const response = await call(
    'POST',
    '/auth/tokens',
    {
      name: 'Importer',
      workspace: 'default',
      capabilities: ['workspace.view', 'data.view'],
      ...body
    },
    cookie
  );
  return { response, created: (await response.clone().json()) as Created };
};

beforeEach(async () => {
  db = await createTestDatabase();
  await createAdminUser(db, argon2PasswordHasher, {
    username: 'admin',
    password
  });
  const user = await db.auth.createUser({
    id: randomUUID(),
    username: 'editor',
    email: null,
    display_name: 'editor',
    auth_provider: 'local',
    password_hash: await argon2PasswordHasher.hash(password),
    is_active: true,
    is_admin: false,
    created_at: new Date(),
    updated_at: new Date()
  });
  await db.workspaces.setMemberRoles('default', user.id, ['viewer'], new Date());
  app = createApp({
    passwordHasher: argon2PasswordHasher,
    db,
    config,
    authProvider: createAuthProvider('local', {
      db,
      passwordHasher: argon2PasswordHasher
    }),
    tokenService: createJwtTokenService(config.jwt)
  });
  admin = await login('admin');
  editor = await login('editor');
});

afterEach(async () => {
  vi.restoreAllMocks();
  await db.core.close();
});

describe('API tokens', () => {
  it('creates a token with a security event and shows the secret once', async () => {
    const { response, created } = await createToken();
    expect(response.status).toBe(201);
    expect(created.token).toMatch(/^hqt_/);
    expect(created.token.startsWith(created.prefix)).toBe(true);

    const listed = (await (await call('GET', '/auth/tokens')).json()) as Record<string, unknown>[];
    expect(listed).toHaveLength(1);
    expect(listed[0]).toMatchObject({
      id: created.id,
      name: 'Importer',
      revoked_at: null
    });
    expect(JSON.stringify(listed)).not.toContain(created.token);

    const owner = await db.auth.getUserByUsername('admin');
    const events = await db.auth.listSecurityEvents();
    expect(events.filter(event => event.type === 'api_token_created')).toEqual([
      expect.objectContaining({ username: 'admin', user_id: owner?.id })
    ]);
  });

  it('rolls back token creation when the security event write fails', async () => {
    using writeEvent = vi.spyOn(repositoryPrototype(db.auth), 'createSecurityEvent');
    writeEvent.mockRejectedValueOnce(new Error('Event write failed'));

    const { response } = await createToken();

    expect(response.status).toBe(500);
    const listed = await call('GET', '/auth/tokens');
    expect(listed.status).toBe(200);
    expect(await listed.json()).toEqual([]);
  });

  it('stores only a hash of the secret', async () => {
    const { created } = await createToken();
    const stored = await db.apiTokens.getToken(created.id);

    expect(stored?.token_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(stored)).not.toContain(created.token);
  });

  it('signs in with the token within its capabilities', async () => {
    const { created } = await createToken();

    expect((await withToken('GET', '/workspaces/default/locales', created.token)).status).toBe(200);
    // Not asked for, so not allowed, even though the owner could
    const write = await withToken('POST', '/workspaces/default/locales', created.token, {
      code: 'en',
      label: 'English',
      fallback_code: null
    });
    expect(write.status).toBe(403);
  });

  it('lets a propose-only token read and propose, and write nothing', async () => {
    const { response, created } = await createToken({
      capabilities: ['workspace.view', 'data.view', 'data.edit'],
      propose_only: true
    });
    expect(response.status).toBe(201);
    const post = (method: string, path: string) =>
      withToken(method, `/workspaces/default${path}`, created.token, {});

    expect((await withToken('GET', '/workspaces/default/locales', created.token)).status).toBe(200);
    for (const [method, path] of [
      ['PUT', '/entities/e1/values/a1/-/-/-'],
      ['DELETE', '/entities/e1'],
      ['POST', '/entities'],
      ['POST', '/records/bulk'],
      ['POST', '/bulk-actions'],
      ['POST', '/transfers/imports'],
      ['POST', '/ai/proposals/review'],
      ['POST', '/change-requests/runs/r1/decision'],
      ['POST', '/change-requests/rules/r1/decision'],
      ['POST', '/change-requests/decisions'],
      ['POST', '/assets'],
      ['POST', '/entities/e1/edits'],
      ['POST', '/change-requests/c1/approve']
    ] as const) {
      const refused = await post(method, path);
      expect(refused.status, `${method} ${path}`).toBe(403);
      expect(((await refused.json()) as { message: string }).message).toContain('only propose');
    }
    // Let through to the handler, which finds the empty body wanting
    for (const path of ['/records/lookup', '/change-requests', '/entities/e1/edit-preview']) {
      expect((await post('POST', path)).status, path).toBe(400);
    }
  });

  it('refuses a propose-only token that could not propose, or could do more', async () => {
    for (const capabilities of [
      ['workspace.view', 'data.view'],
      ['workspace.view', 'data.view', 'data.edit', 'data.approve']
    ]) {
      const { response } = await createToken({ capabilities, propose_only: true });
      expect(response.status).toBe(400);
    }
  });

  it('records the use of a token', async () => {
    const { created } = await createToken();
    expect((await db.apiTokens.getToken(created.id))?.last_used_at).toBeNull();

    await withToken('GET', '/workspaces/default/locales', created.token);

    expect((await db.apiTokens.getToken(created.id))?.last_used_at).not.toBeNull();
  });

  it('refuses a token that is unknown, expired or revoked', async () => {
    expect((await withToken('GET', '/workspaces/default/locales', 'hqt_nope')).status).toBe(401);

    const expired = await createToken({ name: 'Short' });
    const stored = (await db.apiTokens.getToken(expired.created.id))!;
    await db.apiTokens.createToken({
      ...stored,
      id: randomUUID(),
      token_hash: hashApiToken('hqt_old'),
      expires_at: new Date(Date.now() - 1000)
    });
    expect((await withToken('GET', '/workspaces/default/locales', 'hqt_old')).status).toBe(401);

    const { created } = await createToken();
    expect((await call('DELETE', `/auth/tokens/${created.id}`)).status).toBe(200);
    expect((await withToken('GET', '/workspaces/default/locales', created.token)).status).toBe(401);
    const events = await db.auth.listSecurityEvents();
    expect(events.map(event => event.type)).toContain('api_token_rejected');
    expect(events.map(event => event.type)).toContain('api_token_revoked');
  });

  it('refuses a token whose owner is inactive', async () => {
    const { created } = await createToken({}, editor);
    const stored = (await db.apiTokens.getToken(created.id))!;
    await db.auth.updateUser(stored.user_id, { is_active: false }, new Date());

    expect((await withToken('GET', '/workspaces/default/locales', created.token)).status).toBe(401);
  });

  it('rejects an expiry in the past', async () => {
    const { response } = await createToken({
      expires_at: '2020-01-01T00:00:00.000Z'
    });
    expect(response.status).toBe(400);
  });

  it('returns the same response for missing and inaccessible workspaces before validating scopes', async () => {
    await db.workspaces.createWorkspace({
      id: 'restricted',
      name: 'Restricted',
      created_at: new Date()
    });
    await db.locales.createLocale({
      workspace_id: 'restricted',
      code: 'sv-SE',
      label: 'Swedish',
      fallback_code: null,
      enabled: true,
      created_at: new Date()
    });

    for (const workspace of ['restricted', 'missing']) {
      for (const scopes of [
        {},
        { locales: ['sv-SE'] },
        { locales: ['xx-XX'] },
        { locales: 'invalid' }
      ]) {
        const { response } = await createToken({ workspace, ...scopes }, editor);
        expect(response.status).toBe(404);
        expect(await response.json()).toEqual({
          defined: false,
          code: 'NOT_FOUND',
          status: 404,
          message: 'Workspace not found'
        });
      }
    }
  });

  it.each([
    [{ catalogs: ['missing'] }, "Catalog 'missing' not found"],
    [{ locales: ['xx-XX'] }, "Locale 'xx-XX' not found"],
    [{ attribute_groups: ['missing'] }, "Attribute group 'missing' not found"]
  ])('reports an invalid scope to a workspace member (%j)', async (scopes, message) => {
    const { response } = await createToken(scopes, editor);
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ code: 'BAD_REQUEST', message });
  });

  it('does not give a token more than its owner may do', async () => {
    const { response } = await createToken(
      { capabilities: ['workspace.view', 'schema.edit'] },
      editor
    );
    expect(response.status).toBe(403);
  });

  it('narrows a token when its owner loses access', async () => {
    const { response, created } = await createToken(
      { capabilities: ['workspace.view', 'data.view'] },
      editor
    );
    expect(response.status).toBe(201);
    const owner = (await db.apiTokens.getToken(created.id))!.user_id;
    await db.workspaces.setMemberRoles('default', owner, [], new Date());

    expect((await withToken('GET', '/workspaces/default/locales', created.token)).status).toBe(403);
  });

  it('limits a token to locales, never beyond those of its owner', async () => {
    for (const code of ['sv-SE', 'da-DK']) {
      await db.locales.createLocale({
        workspace_id: 'default',
        code,
        label: code,
        fallback_code: null,
        enabled: true,
        created_at: new Date()
      });
    }
    const limited = await createToken({ locales: ['sv-SE'] });
    expect(limited.response.status).toBe(201);
    expect(limited.created.locales).toEqual(['sv-SE']);

    expect((await createToken({ locales: ['xx-XX'] })).response.status).toBe(400);
    expect(
      (
        await createToken({
          capabilities: ['workspace.view', 'audit.view'],
          locales: ['sv-SE']
        })
      ).response.status
    ).toBe(400);

    // An owner limited to a locale cannot hand out another one, nor all of them
    const owner = await db.auth.getUserByUsername('editor');
    await db.workspaces.setMemberGrants(
      'default',
      owner!.id,
      [
        {
          role_id: 'viewer',
          catalogs: [],
          locales: ['sv-SE'],
          attribute_groups: []
        }
      ],
      new Date()
    );
    expect((await createToken({ locales: ['sv-SE'] }, editor)).response.status).toBe(201);
    expect((await createToken({ locales: ['da-DK'] }, editor)).response.status).toBe(403);
    expect((await createToken({}, editor)).response.status).toBe(403);
  });

  it('limits a token to attribute groups, never beyond those of its owner', async () => {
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
        created_at: new Date(),
        updated_at: new Date()
      });
      return id;
    };
    const copy = await group('copy');
    const tech = await group('tech');
    const limited = await createToken({ attribute_groups: [copy] });
    expect(limited.response.status).toBe(201);
    expect(limited.created.attribute_groups).toEqual([copy]);

    expect((await createToken({ attribute_groups: ['nope'] })).response.status).toBe(400);

    const owner = await db.auth.getUserByUsername('editor');
    await db.workspaces.setMemberGrants(
      'default',
      owner!.id,
      [
        {
          role_id: 'viewer',
          catalogs: [],
          locales: [],
          attribute_groups: [copy]
        }
      ],
      new Date()
    );
    expect((await createToken({ attribute_groups: [copy] }, editor)).response.status).toBe(201);
    expect((await createToken({ attribute_groups: [tech] }, editor)).response.status).toBe(403);
    expect((await createToken({}, editor)).response.status).toBe(403);
  });

  it('limits a token to catalogs, never beyond those of its owner', async () => {
    for (const code of ['sweden', 'denmark']) {
      await db.catalogs.createCatalog({
        workspace_id: 'default',
        code,
        label: code,
        created_at: new Date()
      });
    }
    const owner = await db.auth.getUserByUsername('editor');
    await db.workspaces.setMemberGrants(
      'default',
      owner!.id,
      [{ role_id: 'viewer', catalogs: ['sweden'], locales: [], attribute_groups: [] }],
      new Date()
    );

    expect((await createToken({ catalogs: ['sweden'] }, editor)).response.status).toBe(201);
    expect((await createToken({ catalogs: ['denmark'] }, editor)).response.status).toBe(403);
    expect((await createToken({}, editor)).response.status).toBe(403);
  });

  it('does not reach another workspace', async () => {
    const { created } = await createToken();
    expect((await withToken('GET', '/workspaces/other/locales', created.token)).status).toBe(403);
  });

  it('cannot use account operations', async () => {
    const { created } = await createToken();

    expect((await withToken('GET', '/auth/me', created.token)).status).toBe(403);
    expect(
      (
        await withToken('POST', '/auth/password', created.token, {
          current_password: password,
          new_password: 'another horse'
        })
      ).status
    ).toBe(403);
    expect((await withToken('GET', '/auth/tokens', created.token)).status).toBe(403);
    expect((await withToken('POST', '/auth/tokens', created.token, {})).status).toBe(403);
    expect((await withToken('GET', '/workspaces', created.token)).status).toBe(403);
  });

  it("cannot use an administrator's powers", async () => {
    const { created } = await createToken({ capabilities: ['workspace.view'] });

    expect((await withToken('GET', '/users', created.token)).status).toBe(403);
  });

  it('keeps tokens private to their owner', async () => {
    const { created } = await createToken();

    expect(
      ((await (await call('GET', '/auth/tokens', undefined, editor)).json()) as unknown[]).length
    ).toBe(0);
    expect((await call('DELETE', `/auth/tokens/${created.id}`, undefined, editor)).status).toBe(
      404
    );
  });

  it('lets a token make the changes it was given', async () => {
    const { created } = await createToken({
      capabilities: ['workspace.view', 'schema.edit']
    });
    const made = await withToken('POST', '/workspaces/default/locales', created.token, {
      code: 'en',
      label: 'English',
      fallback_code: null
    });
    expect(made.status).toBe(201);
  });
});
