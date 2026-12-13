import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../app';
import { argon2PasswordHasher } from '../../auth/argon2PasswordHasher';
import { createAuthProvider } from '../../auth/authProviderRegistry';
import { createJwtTokenService } from '../../auth/jwtTokenService';
import { loadServerConfig } from '../../config';
import type { DatabaseAdapter } from '../../db/database';
import { createTestDatabase } from '../../db/contract-tests/createTestDatabase';
import { createAdminUser } from './createAdminUser';

const config = loadServerConfig({ JWT_SECRET: 'x'.repeat(32) });
const password = 'correct horse';

let db: DatabaseAdapter;
let app: ReturnType<typeof createApp>;
let admin: string;

const request = (method: string, path: string, body?: unknown, cookie?: string) =>
  app.request(`/api${path}`, {
    method,
    headers: {
      'content-type': 'application/json',
      ...(cookie ? { cookie } : {})
    },
    body: body === undefined ? undefined : JSON.stringify(body)
  });

const login = async (username: string, pass = password) => {
  const response = await request('POST', '/auth/login', {
    username,
    password: pass
  });
  return {
    status: response.status,
    cookie: response.headers
      .getSetCookie()
      .map(cookie => cookie.split(';')[0])
      .join('; ')
  };
};

const createUser = (username: string, extra: object = {}, cookie = admin) =>
  request('POST', '/users', { username, password, ...extra }, cookie);

const idOf = async (username: string) => (await db.auth.getUserByUsername(username))!.id;

beforeEach(async () => {
  db = await createTestDatabase();
  await createAdminUser(db, argon2PasswordHasher, {
    username: 'admin',
    password
  });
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
  admin = (await login('admin')).cookie;
});

afterEach(() => db.core.close());

describe('user management', () => {
  it('creates users who can log in, and lists them without secrets', async () => {
    const created = await createUser('jane', {
      email: 'jane@example.com',
      display_name: 'Jane'
    });
    expect(created.status).toBe(201);
    const body = await created.json();
    expect(body).toMatchObject({
      username: 'jane',
      display_name: 'Jane',
      is_admin: false
    });
    expect(body).not.toHaveProperty('password_hash');

    expect((await login('jane')).status).toBe(200);
    const listed = (await (await request('GET', '/users', undefined, admin)).json()) as {
      username: string;
    }[];
    expect(listed.map(u => u.username).sort()).toEqual(['admin', 'jane']);
  });

  it('rejects duplicates, weak passwords and non-administrators', async () => {
    await createUser('jane', { email: 'jane@example.com' });
    expect((await createUser('JANE')).status).toBe(409);
    expect((await createUser('other', { email: 'Jane@example.com' })).status).toBe(409);
    expect((await createUser('weak', { password: 'short' })).status).toBe(400);

    const { cookie } = await login('jane');
    expect((await request('GET', '/users', undefined, cookie)).status).toBe(403);
    expect((await createUser('x', {}, cookie)).status).toBe(403);
  });

  it('edits a user', async () => {
    await createUser('jane');
    const id = await idOf('jane');

    const response = await request(
      'PATCH',
      `/users/${id}`,
      { display_name: 'Jane D', is_admin: true },
      admin
    );

    expect(await response.json()).toMatchObject({
      display_name: 'Jane D',
      is_admin: true
    });
    expect(
      (await request('PATCH', `/users/${randomUUID()}`, { is_admin: true }, admin)).status
    ).toBe(404);
  });

  it('revokes sessions and blocks login when a user is deactivated', async () => {
    await createUser('jane');
    const jane = await login('jane');
    const refresh = await request('POST', '/auth/refresh', undefined, jane.cookie);
    expect(refresh.status).toBe(200);
    const sessionCookie = refresh.headers
      .getSetCookie()
      .map(cookie => cookie.split(';')[0])
      .join('; ');

    await request('PATCH', `/users/${await idOf('jane')}`, { is_active: false }, admin);

    expect((await request('GET', '/auth/me', undefined, sessionCookie)).status).toBe(401);
    expect((await login('jane')).status).toBe(403);
    expect((await request('POST', '/auth/refresh', undefined, sessionCookie)).status).toBe(401);
    expect((await db.auth.listSecurityEvents()).map(e => e.type)).toContain('user_deactivated');
  });

  it('does not let administrators lock themselves out', async () => {
    const id = await idOf('admin');
    expect((await request('PATCH', `/users/${id}`, { is_active: false }, admin)).status).toBe(400);
    expect((await request('PATCH', `/users/${id}`, { is_admin: false }, admin)).status).toBe(400);
  });

  it('resets a password and ends the user’s sessions', async () => {
    await createUser('jane');
    const jane = await login('jane');
    const id = await idOf('jane');

    const response = await request(
      'POST',
      `/users/${id}/password`,
      { password: 'new horse battery' },
      admin
    );

    expect(response.status).toBe(200);
    expect((await request('POST', '/auth/refresh', undefined, jane.cookie)).status).toBe(401);
    expect((await login('jane')).status).toBe(401);
    expect((await login('jane', 'new horse battery')).status).toBe(200);
  });

  it('refuses password resets for accounts of an external provider', async () => {
    const now = new Date();
    const external = await db.auth.createUser({
      id: randomUUID(),
      username: 'sso',
      email: null,
      display_name: 'sso',
      auth_provider: 'oidc',
      password_hash: null,
      is_active: true,
      is_admin: false,
      created_at: now,
      updated_at: now
    });

    const response = await request(
      'POST',
      `/users/${external.id}/password`,
      { password: 'new horse battery' },
      admin
    );

    expect(response.status).toBe(400);
  });
});

describe('changing your own password', () => {
  const change = (cookie: string, current: string, next: string) =>
    request('POST', '/auth/password', { current_password: current, new_password: next }, cookie);

  it('needs the current password, then ends other sessions but keeps this one', async () => {
    await createUser('jane');
    const other = await login('jane');
    const here = await login('jane');

    expect((await change(here.cookie, 'wrong password', 'new horse battery')).status).toBe(400);
    expect((await change(here.cookie, 'short', 'x')).status).toBe(400);

    const response = await change(here.cookie, password, 'new horse battery');
    expect(response.status).toBe(200);
    const fresh = response.headers
      .getSetCookie()
      .map(cookie => cookie.split(';')[0])
      .join('; ');

    expect((await request('POST', '/auth/refresh', undefined, other.cookie)).status).toBe(401);
    expect((await request('POST', '/auth/refresh', undefined, fresh)).status).toBe(200);
    expect((await login('jane', 'new horse battery')).status).toBe(200);
    expect((await login('jane')).status).toBe(401);
  });

  it('reports what the user may do', async () => {
    await createUser('jane');
    const me = async (cookie: string) =>
      (await request('GET', '/auth/me', undefined, cookie)).json();

    expect(await me(admin)).toMatchObject({
      can_change_password: true,
      can_manage_users: true
    });
    expect(await me((await login('jane')).cookie)).toMatchObject({
      can_change_password: true,
      can_manage_users: false
    });
  });
});
