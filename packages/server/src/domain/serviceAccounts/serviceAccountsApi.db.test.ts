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
import { serviceUsername } from './serviceAccountsOrpc';

const config = loadServerConfig({ JWT_SECRET: 'x'.repeat(32) });
const password = 'correct horse';

let db: DatabaseAdapter;
let app: ReturnType<typeof createApp>;
let admin: string;
let viewer: string;
let viewerId: string;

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

type Account = {
  id: string;
  username: string;
  is_active: boolean;
  active_tokens: number;
};

const createAccount = async (roles = ['editor'], workspace = 'default') => {
  const response = await call('POST', `/workspaces/${workspace}/service-accounts`, {
    display_name: 'ERP sync',
    roles
  });
  expect(response.status).toBe(201);
  return (await response.json()) as Account;
};

const issueToken = (id: string, body: Record<string, unknown> = {}) =>
  call('POST', `/workspaces/default/service-accounts/${id}/tokens`, {
    name: 'Nightly',
    capabilities: ['workspace.view', 'data.view'],
    ...body
  });

const tokenOf = async (id: string) => {
  const response = await issueToken(id);
  expect(response.status).toBe(201);
  return (await response.json()) as { id: string; token: string };
};

beforeEach(async () => {
  db = await createTestDatabase();
  await createAdminUser(db, argon2PasswordHasher, {
    username: 'admin',
    password
  });
  viewerId = randomUUID();
  await db.auth.createUser({
    id: viewerId,
    username: 'viewer',
    email: null,
    display_name: 'viewer',
    auth_provider: 'local',
    password_hash: await argon2PasswordHasher.hash(password),
    is_active: true,
    is_admin: false,
    created_at: new Date(),
    updated_at: new Date()
  });
  await db.workspaces.setMemberRoles('default', viewerId, ['viewer'], new Date());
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
  viewer = await login('viewer');
});

afterEach(async () => {
  vi.restoreAllMocks();
  await db.core.close();
});

describe('service accounts', () => {
  it('creates an account as a member of the workspace with its roles', async () => {
    const account = await createAccount();

    expect(account).toMatchObject({ is_active: true, active_tokens: 0 });
    expect(account.username).toMatch(/^svc-erp-sync-[0-9a-f]{6}$/);
    const listed = (await (await call('GET', '/workspaces/default/service-accounts')).json()) as {
      id: string;
      roles: string[];
    }[];
    expect(listed).toEqual([expect.objectContaining({ id: account.id, roles: ['editor'] })]);

    const members = (await (await call('GET', '/workspaces/default/members')).json()) as {
      user_id: string;
      kind: string;
    }[];
    expect(members.find(member => member.user_id === account.id)?.kind).toBe('service');
    expect(members.find(member => member.user_id === viewerId)?.kind).toBe('person');
  });

  it('rolls the account back when a role is refused', async () => {
    const response = await call('POST', '/workspaces/default/service-accounts', {
      display_name: 'ERP sync',
      roles: ['no-such-role']
    });

    expect(response.status).toBe(400);
    expect(await db.auth.listServiceAccounts('default')).toEqual([]);
  });

  it('keeps accounts out of the platform users, member candidates and sign-in', async () => {
    const account = await createAccount();

    const users = (await (await call('GET', '/users')).json()) as {
      id: string;
    }[];
    expect(users.map(user => user.id)).not.toContain(account.id);
    expect((await call('PATCH', `/users/${account.id}`, { is_admin: true })).status).toBe(404);

    await db.workspaces.createWorkspace({
      id: 'hemma',
      name: 'Hemma',
      created_at: new Date()
    });
    const candidates = (await (
      await call('GET', '/workspaces/hemma/member-candidates?query=svc')
    ).json()) as unknown[];
    expect(candidates).toEqual([]);
    // Nor can it be added to another workspace by id
    const added = await call('PUT', `/workspaces/hemma/members/${account.id}`, {
      roles: ['viewer']
    });
    expect(added.status).toBe(404);

    const signIn = await app.request('/api/auth/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username: account.username, password: '' })
    });
    expect(signIn.status).not.toBe(200);
  });

  it('issues tokens that sign in as the account, within what it holds', async () => {
    const account = await createAccount(['viewer']);
    const { token } = await tokenOf(account.id);

    expect((await withToken('GET', '/workspaces/default/locales', token)).status).toBe(200);
    const listed = (await (
      await call('GET', `/workspaces/default/service-accounts/${account.id}/tokens`)
    ).json()) as { name: string; last_used_at: string | null }[];
    expect(listed).toEqual([expect.objectContaining({ name: 'Nightly' })]);
    expect(listed[0]?.last_used_at).not.toBeNull();
    expect(JSON.stringify(listed)).not.toContain(token);

    const issuer = await db.auth.getUserByUsername('admin');
    expect((await db.apiTokens.listUserTokens(account.id))[0]?.created_by).toBe(issuer?.id);
    const events = await db.auth.listSecurityEvents();
    expect(events.filter(event => event.type === 'api_token_created')).toEqual([
      expect.objectContaining({ username: account.username, user_id: account.id })
    ]);

    // A viewer cannot be given a token that edits
    const beyond = await issueToken(account.id, {
      capabilities: ['workspace.view', 'data.view', 'data.edit']
    });
    expect(beyond.status).toBe(403);
  });

  it('rolls back a service-account token when the security event write fails', async () => {
    const account = await createAccount(['viewer']);
    using writeEvent = vi.spyOn(repositoryPrototype(db.auth), 'createSecurityEvent');
    writeEvent.mockRejectedValueOnce(new Error('Event write failed'));

    const response = await issueToken(account.id);

    expect(response.status).toBe(500);
    expect(await db.apiTokens.listUserTokens(account.id)).toEqual([]);
  });

  it('issues tokens for the part of the workspace a scoped role covers', async () => {
    for (const code of ['sweden', 'denmark']) {
      await db.catalogs.createCatalog({
        workspace_id: 'default',
        code,
        label: code,
        created_at: new Date()
      });
    }
    const account = await createAccount(['viewer']);
    await db.workspaces.setMemberGrants(
      'default',
      account.id,
      [{ role_id: 'editor', catalogs: ['sweden'], locales: [], attribute_groups: [] }],
      new Date()
    );
    const capabilities = ['workspace.view', 'data.view', 'data.edit'];

    expect((await issueToken(account.id, { capabilities, catalogs: ['sweden'] })).status).toBe(201);
    expect((await issueToken(account.id, { capabilities, catalogs: ['denmark'] })).status).toBe(
      403
    );
    expect((await issueToken(account.id, { capabilities })).status).toBe(403);
  });

  it('stops the tokens of a deactivated account until it is reactivated', async () => {
    const account = await createAccount();
    const { token } = await tokenOf(account.id);
    const path = `/workspaces/default/service-accounts/${account.id}`;

    const deactivated = await call('PATCH', path, { is_active: false });
    expect(((await deactivated.json()) as Account).is_active).toBe(false);
    expect((await withToken('GET', '/workspaces/default/locales', token)).status).toBe(401);
    expect((await issueToken(account.id)).status).toBe(400);

    await call('PATCH', path, { is_active: true });
    expect((await withToken('GET', '/workspaces/default/locales', token)).status).toBe(200);
  });

  it('records the revoking administrator, service account and token once', async () => {
    const account = await createAccount();
    const { id, token } = await tokenOf(account.id);
    const path = `/workspaces/default/service-accounts/${account.id}/tokens/${id}`;

    expect((await call('DELETE', path, undefined, viewer)).status).toBe(403);
    await db.workspaces.setMemberRoles('default', viewerId, ['workspace_admin'], new Date());
    expect((await call('DELETE', path, undefined, viewer)).status).toBe(200);
    expect((await call('DELETE', path)).status).toBe(200);

    expect((await withToken('GET', '/workspaces/default/locales', token)).status).toBe(401);
    const events = (await db.auth.listSecurityEvents()).filter(
      event => event.type === 'api_token_revoked'
    );
    expect(events).toMatchObject([
      {
        actor_user_id: viewerId,
        user_id: account.id,
        username: account.username,
        target_token_id: id
      }
    ]);
    expect(JSON.stringify(events)).not.toContain(token);
    expect(JSON.stringify(events)).not.toContain((await db.apiTokens.getToken(id))!.token_hash);
  });

  it('rolls back the revocation when its security event cannot be saved', async () => {
    const account = await createAccount();
    const { id, token } = await tokenOf(account.id);
    const path = `/workspaces/default/service-accounts/${account.id}/tokens/${id}`;
    using writeEvent = vi.spyOn(repositoryPrototype(db.auth), 'createSecurityEvent');
    writeEvent.mockRejectedValueOnce(new Error('Security event write failed'));

    expect((await call('DELETE', path)).status).toBe(500);
    expect((await withToken('GET', '/workspaces/default/locales', token)).status).toBe(200);
    expect((await call('DELETE', path)).status).toBe(200);
    expect((await withToken('GET', '/workspaces/default/locales', token)).status).toBe(401);
  });

  it('is managed by workspace administrators signed in as a person only', async () => {
    const account = await createAccount();
    expect(
      (await call('GET', '/workspaces/default/service-accounts', undefined, viewer)).status
    ).toBe(403);

    // Even a token that may manage members cannot manage service accounts
    const response = await call('POST', '/auth/tokens', {
      name: 'Admin token',
      workspace: 'default',
      capabilities: ['workspace.view', 'members.manage']
    });
    const { token } = (await response.json()) as { token: string };
    expect((await withToken('GET', '/workspaces/default/service-accounts', token)).status).toBe(
      403
    );
    expect(
      (
        await withToken(
          'POST',
          `/workspaces/default/service-accounts/${account.id}/tokens`,
          token,
          {
            name: 'x',
            capabilities: ['workspace.view']
          }
        )
      ).status
    ).toBe(403);
  });

  it('does not find the account through another workspace', async () => {
    const account = await createAccount();
    await db.workspaces.createWorkspace({
      id: 'hemma',
      name: 'Hemma',
      created_at: new Date()
    });

    const tokens = await call('GET', `/workspaces/hemma/service-accounts/${account.id}/tokens`);

    expect(tokens.status).toBe(404);
  });

  it('does not count an account as the member who keeps managing the workspace', async () => {
    await db.workspaces.setMemberRoles('default', viewerId, ['workspace_admin'], new Date());
    await createAccount(['workspace_admin']);

    const demoted = await call('PUT', `/workspaces/default/members/${viewerId}`, {
      roles: ['viewer']
    });

    expect(demoted.status).toBe(409);
  });
});

describe('serviceUsername', () => {
  it('makes a readable name from the display name', () => {
    expect(serviceUsername('Pricing — ERP')).toMatch(/^svc-pricing-erp-[0-9a-f]{6}$/);
    expect(serviceUsername('åäö')).toMatch(/^svc-aao-[0-9a-f]{6}$/);
    expect(serviceUsername('!!!')).toMatch(/^svc-account-[0-9a-f]{6}$/);
  });
});
