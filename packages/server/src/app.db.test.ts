import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from './app';
import { argon2PasswordHasher } from './auth/argon2PasswordHasher';
import { createAuthProvider } from './auth/authProviderRegistry';
import { createJwtTokenService } from './auth/jwtTokenService';
import { loadServerConfig } from './config';
import type { DatabaseAdapter } from './db/database';
import { createTestDatabase } from './db/contract-tests/createTestDatabase';
import { createAdminUser } from './domain/auth/createAdminUser';
import { ensureSystemSchedules } from './domain/jobs/scheduling';

const config = loadServerConfig({ JWT_SECRET: 'x'.repeat(32) });
const credentials = { username: 'admin', password: 'correct horse' };

let db: DatabaseAdapter;
let app: ReturnType<typeof createApp>;

beforeEach(async () => {
  db = await createTestDatabase();
  await createAdminUser(db, argon2PasswordHasher, {
    ...credentials,
    email: 'admin@example.com'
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
      kind: 'password',
      email_enabled: false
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
    const response = await post('/auth/login', {
      ...credentials,
      username: 'Admin@Example.com'
    });
    expect(response.status).toBe(200);
  });

  it('supports login, refresh and logout', async () => {
    const login = await post('/auth/login', credentials);
    expect(login.status).toBe(200);
    const first = cookiesFrom(login);

    const session = await me(first);
    expect(await session.json()).toMatchObject({
      username: 'admin',
      is_admin: true
    });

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

  const loginFrom = (ip: string, body = credentials, headers: Record<string, string> = {}) => {
    const request = new Request('http://localhost/api/auth/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify(body)
    });
    return app.request(Object.assign(request, { ip }));
  };
  const wrong = { ...credentials, password: 'wrong' };

  const failFiveTimes = async (body = wrong) => {
    for (let i = 0; i < 5; i++) expect((await loginFrom('1.1.1.1', body)).status).toBe(401);
  };

  it('locks an account for the guessing address only', async () => {
    await failFiveTimes();

    const blocked = await loginFrom('1.1.1.1');
    expect(blocked.status).toBe(429);
    expect(blocked.headers.get('retry-after')).toBe('60');
    expect(blocked.headers.getSetCookie()).toEqual([]);
    expect((await loginFrom('2.2.2.2')).status).toBe(200);
  });

  it('treats unknown users like known ones', async () => {
    const unknown = { username: 'nobody', password: 'wrong' };
    await failFiveTimes(unknown);

    expect((await loginFrom('1.1.1.1', unknown)).status).toBe(429);
  });

  it('limits parallel guesses', async () => {
    const responses = await Promise.all(
      Array.from({ length: 12 }, () => loginFrom('1.1.1.1', wrong))
    );

    expect(responses.filter(response => response.status === 401)).toHaveLength(5);
    expect(responses.filter(response => response.status === 429)).toHaveLength(7);
  });

  it('does not let a client choose its address', async () => {
    for (let i = 0; i < 5; i++) {
      await loginFrom('1.1.1.1', wrong, { 'x-forwarded-for': `3.3.3.${i}` });
    }

    expect((await loginFrom('1.1.1.1', wrong)).status).toBe(429);
  });

  it('records security events', async () => {
    await failFiveTimes();
    await loginFrom('1.1.1.1');
    await loginFrom('2.2.2.2');

    const events = await db.auth.listSecurityEvents();
    expect(events.map(event => event.type).sort()).toEqual([
      ...Array(5).fill('login_failed'),
      'login_locked',
      'login_succeeded'
    ]);
    expect(events.every(event => event.user_id && event.client_ip)).toBe(true);
  });

  it('creates an admin only when there are no users', async () => {
    const input = { username: 'second', password: 'another password' };
    expect(await createAdminUser(db, argon2PasswordHasher, input)).toBeNull();
  });
});

describe('jobs API', () => {
  const signIn = async () => cookiesFrom(await post('/auth/login', credentials));
  const get = (path: string, cookie = '') => app.request(`/api${path}`, { headers: { cookie } });

  beforeEach(() =>
    ensureSystemSchedules(db, [
      {
        name: 'nightly',
        jobType: 'test',
        recurrence: { type: 'daily', timeUtc: '03:00' }
      }
    ])
  );

  it('is closed to anonymous users and non-administrators', async () => {
    expect((await get('/jobs/runs')).status).toBe(401);

    const user = (await db.auth.getUserByUsername('admin'))!;
    const memberUser = await db.auth.createUser({
      ...user,
      id: 'plain',
      username: 'plain',
      email: null,
      is_admin: false
    });
    await db.workspaces.setMemberRoles('default', memberUser.id, ['viewer'], new Date());
    const cookie = cookiesFrom(
      await post('/auth/login', {
        username: 'plain',
        password: credentials.password
      })
    );
    expect((await get('/jobs/runs', cookie)).status).toBe(403);
    expect((await get('/jobs/schedules', cookie)).status).toBe(403);
  });

  it('lets an administrator trigger, inspect, cancel and disable', async () => {
    const cookie = await signIn();
    const [schedule] = await (await get('/jobs/schedules', cookie)).json();

    const run = await (await post(`/jobs/schedules/${schedule.id}/run`, undefined, cookie)).json();
    expect(run).toMatchObject({ status: 'queued', job_type: 'test' });
    expect(run).not.toHaveProperty('lease_token');

    const page = await (await get('/jobs/runs?status=queued&limit=5', cookie)).json();
    expect(page).toMatchObject({ total: 1, items: [{ id: run.id }] });

    expect((await post(`/jobs/runs/${run.id}/cancel`, undefined, cookie)).status).toBe(200);
    expect((await post(`/jobs/runs/${run.id}/cancel`, undefined, cookie)).status).toBe(409);
    expect((await get('/jobs/runs/missing', cookie)).status).toBe(404);

    const disabled = await app.request(`/api/jobs/schedules/${schedule.id}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify({ enabled: false })
    });
    expect(await disabled.json()).toMatchObject({ enabled: false });
    expect(await (await get('/jobs/servers', cookie)).json()).toEqual([]);
  });
});
