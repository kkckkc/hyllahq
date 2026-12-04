import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from './app';
import { argon2PasswordHasher } from './auth/argon2PasswordHasher';
import { createAuthProvider } from './auth/authProviderRegistry';
import { createJwtTokenService } from './auth/jwtTokenService';
import { loadServerConfig } from './config';
import type { DatabaseAdapter } from './db/database';
import { createDatabase } from './db/factory';
import { createAdminUser } from './domain/auth/createAdminUser';

const config = loadServerConfig({ JWT_SECRET: 'x'.repeat(32) });
const credentials = { username: 'admin', password: 'correct horse' };

let db: DatabaseAdapter;
let app: ReturnType<typeof createApp>;

beforeEach(async () => {
  db = await createDatabase({ driver: 'sqlite', path: ':memory:' });
  await createAdminUser(db, argon2PasswordHasher, { ...credentials, email: 'admin@example.com' });
  app = createApp({
    db,
    config,
    authProvider: createAuthProvider('local', { db, passwordHasher: argon2PasswordHasher }),
    tokenService: createJwtTokenService(config.jwt)
  });
});

afterEach(() => db.core.close());

const post = (path: string, body?: unknown, cookie = '') =>
  app.request(`/api${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie },
    body: body === undefined ? undefined : JSON.stringify(body)
  });

const me = (cookie = '') => app.request('/api/auth/me', { headers: { cookie } });

const cookiesFrom = (response: Response) =>
  response.headers
    .getSetCookie()
    .map(cookie => cookie.split(';')[0])
    .join('; ');

describe('auth API', () => {
  it('serves health and auth config without signing in', async () => {
    expect((await app.request('/api/health')).status).toBe(200);
    expect(await (await app.request('/api/auth/config')).json()).toEqual({
      mode: 'local',
      kind: 'password'
    });
  });

  it('rejects unauthenticated and badly authenticated requests', async () => {
    expect((await me()).status).toBe(401);
    expect((await me('hq_access_token=nonsense')).status).toBe(401);
    expect((await post('/auth/login', { ...credentials, password: 'wrong' })).status).toBe(401);
    expect((await post('/auth/login', { ...credentials, username: 'nobody' })).status).toBe(401);
    expect((await post('/auth/refresh')).status).toBe(401);
  });

  it('accepts the email address, in any case, as username', async () => {
    const response = await post('/auth/login', { ...credentials, username: 'Admin@Example.com' });
    expect(response.status).toBe(200);
  });

  it('supports login, refresh and logout', async () => {
    const login = await post('/auth/login', credentials);
    expect(login.status).toBe(200);
    const first = cookiesFrom(login);

    const session = await me(first);
    expect(await session.json()).toMatchObject({ username: 'admin', is_admin: true });

    const refresh = await post('/auth/refresh', undefined, first);
    expect(refresh.status).toBe(200);
    const second = cookiesFrom(refresh);

    expect((await post('/auth/logout', undefined, second)).status).toBe(200);
    expect((await post('/auth/refresh', undefined, second)).status).toBe(401);
  });

  it('revokes the whole session when a refresh token is reused', async () => {
    const first = cookiesFrom(await post('/auth/login', credentials));
    const second = cookiesFrom(await post('/auth/refresh', undefined, first));

    expect((await post('/auth/refresh', undefined, first)).status).toBe(401);
    expect((await post('/auth/refresh', undefined, second)).status).toBe(401);
  });

  it('does not accept a refresh token as an access token', async () => {
    const { refresh_token } = await (await post('/auth/login', credentials)).json();

    expect((await me(`hq_access_token=${refresh_token}`)).status).toBe(401);
  });

  it('scopes the refresh cookie so that logout receives it', async () => {
    const login = await post('/auth/login', credentials);
    const refreshCookie = login.headers.getSetCookie().find(c => c.startsWith('hq_refresh_token='));

    expect(refreshCookie).toContain('Path=/api/auth;');
    expect(refreshCookie).toContain('HttpOnly');
  });

  it('creates an admin only when there are no users', async () => {
    const input = { username: 'second', password: 'another password' };
    expect(await createAdminUser(db, argon2PasswordHasher, input)).toBeNull();
  });
});
