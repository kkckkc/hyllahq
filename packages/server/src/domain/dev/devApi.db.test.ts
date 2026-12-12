import type { TokenPair } from '@hyllahq/api-types/authContract';
import { DEV_USER_SWITCHER_KEY_HEADER } from '@hyllahq/api-types/devContract';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../app';
import { argon2PasswordHasher } from '../../auth/argon2PasswordHasher';
import { createAuthProvider } from '../../auth/authProviderRegistry';
import { createJwtTokenService } from '../../auth/jwtTokenService';
import { loadServerConfig } from '../../config';
import type { DatabaseAdapter } from '../../db/database';
import { createTestDatabase } from '../../db/contract-tests/createTestDatabase';
import { createAdminUser } from '../auth/createAdminUser';
import { revokeDisabledDevSwitcherSessions } from '../auth/refreshSessions';

const password = 'correct horse';
const env = { JWT_SECRET: 'x'.repeat(32) };
const developerKey = 'a'.repeat(64);
const enabledEnv = { DEV_USER_SWITCHER_ENABLED: 'true', DEV_USER_SWITCHER_KEY: developerKey };

let db: DatabaseAdapter;

const createTestApp = async (extraEnv: Record<string, string> = {}) => {
  const config = loadServerConfig({ ...env, ...extraEnv });
  await revokeDisabledDevSwitcherSessions(db, config);
  return createApp({
    passwordHasher: argon2PasswordHasher,
    db,
    config,
    authProvider: createAuthProvider('local', {
      db,
      passwordHasher: argon2PasswordHasher
    }),
    tokenService: createJwtTokenService(config.jwt)
  });
};

type RequestOptions = {
  peer?: string | null;
  key?: string | null;
  headers?: Record<string, string>;
};

type TestApp = Awaited<ReturnType<typeof createTestApp>>;

const call = (
  app: TestApp,
  method: string,
  path: string,
  body?: unknown,
  { peer = '127.0.0.1', key = developerKey, headers = {} }: RequestOptions = {}
) => {
  const request = new Request(`http://localhost/api${path}`, {
    method,
    headers: {
      'content-type': 'application/json',
      ...(key === null ? {} : { [DEV_USER_SWITCHER_KEY_HEADER]: key }),
      ...headers
    },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  return app.request(peer === null ? request : Object.assign(request, { ip: peer }));
};

const cookieOf = (response: Response) =>
  response.headers
    .getSetCookie()
    .map(cookie => cookie.split(';')[0])
    .join('; ');

const sessionOf = (response: Response): RequestOptions => ({
  key: null,
  headers: { cookie: cookieOf(response) }
});

beforeEach(async () => {
  db = await createTestDatabase();
  await createAdminUser(db, argon2PasswordHasher, {
    username: 'admin',
    password
  });
});

afterEach(() => db.core.close());

describe('dev user switcher', () => {
  it('is disabled by default', async () => {
    const app = await createTestApp();
    const id = (await db.auth.getUserByUsername('admin'))!.id;

    const config = await call(app, 'GET', '/dev/config');
    expect(await config.json()).toEqual({ userSwitcherEnabled: false });
    expect((await call(app, 'GET', '/dev/users')).status).toBe(403);
    expect((await call(app, 'POST', '/dev/switch-user', { userId: id })).status).toBe(403);
  });

  describe('when enabled', () => {
    let app: TestApp;

    beforeEach(async () => {
      app = await createTestApp(enabledEnv);
    });

    it.each(['127.0.0.1', '127.0.0.2', '::1', '::ffff:127.0.0.1', '::ffff:7f00:1'])(
      'allows direct loopback from %s',
      async peer => {
        const response = await call(app, 'GET', '/dev/config', undefined, { peer, key: null });
        expect(await response.json()).toEqual({ userSwitcherEnabled: true });
        expect(response.headers.get('cache-control')).toBe('no-store');
        expect((await call(app, 'GET', '/dev/users', undefined, { peer })).status).toBe(200);
      }
    );

    it('lists users without being signed in', async () => {
      const response = await call(app, 'GET', '/dev/users');
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual([
        expect.objectContaining({
          username: 'admin',
          is_admin: true,
          is_active: true
        })
      ]);
    });

    it('signs in as the chosen user', async () => {
      const id = (await db.auth.getUserByUsername('admin'))!.id;

      const response = await call(app, 'POST', '/dev/switch-user', {
        userId: id
      });
      expect(response.status).toBe(200);

      const me = await app.request('/api/auth/me', {
        headers: { cookie: cookieOf(response) }
      });
      expect(await me.json()).toMatchObject({ username: 'admin' });
    });

    it('ends switched sessions across a restart with the switcher disabled', async () => {
      const regular = await call(app, 'POST', '/auth/login', { username: 'admin', password });
      expect(regular.status).toBe(200);
      const regularSession = sessionOf(regular);

      const id = (await db.auth.getUserByUsername('admin'))!.id;
      const switched = await call(app, 'POST', '/dev/switch-user', { userId: id });
      expect(switched.status).toBe(200);
      const switchedSession = sessionOf(switched);
      const rotated = await call(app, 'POST', '/auth/refresh', undefined, switchedSession);
      expect(rotated.status).toBe(200);
      const rotatedSession = sessionOf(rotated);
      const { access_token, refresh_token } = (await rotated.json()) as TokenPair;
      expect((await call(app, 'GET', '/auth/me', undefined, rotatedSession)).status).toBe(200);

      const disabled = await createTestApp({ DEV_USER_SWITCHER_ENABLED: 'false' });
      expect((await call(disabled, 'GET', '/auth/me', undefined, switchedSession)).status).toBe(
        401
      );
      expect((await call(disabled, 'GET', '/auth/me', undefined, rotatedSession)).status).toBe(401);
      expect(
        (await call(disabled, 'POST', '/auth/refresh', undefined, rotatedSession)).status
      ).toBe(401);
      const bearer = { key: null, headers: { authorization: `Bearer ${access_token}` } };
      expect((await call(disabled, 'GET', '/auth/me', undefined, bearer)).status).toBe(401);
      expect(
        (await call(disabled, 'POST', '/auth/refresh', { refresh_token }, { key: null })).status
      ).toBe(401);

      expect((await call(disabled, 'GET', '/auth/me', undefined, regularSession)).status).toBe(200);
      expect(
        (await call(disabled, 'POST', '/auth/refresh', undefined, regularSession)).status
      ).toBe(200);

      const reenabled = await createTestApp(enabledEnv);
      expect((await call(reenabled, 'GET', '/auth/me', undefined, rotatedSession)).status).toBe(
        401
      );
      expect(
        (await call(reenabled, 'POST', '/auth/refresh', undefined, rotatedSession)).status
      ).toBe(401);
      const fresh = await call(reenabled, 'POST', '/dev/switch-user', { userId: id });
      expect(fresh.status).toBe(200);
      expect((await call(reenabled, 'GET', '/auth/me', undefined, sessionOf(fresh))).status).toBe(
        200
      );
    });

    it('keeps the session tied to the switcher after a password change', async () => {
      const id = (await db.auth.getUserByUsername('admin'))!.id;
      const switched = await call(app, 'POST', '/dev/switch-user', { userId: id });
      expect(switched.status).toBe(200);

      const changed = await call(
        app,
        'POST',
        '/auth/password',
        { current_password: password, new_password: 'a different password' },
        sessionOf(switched)
      );
      expect(changed.status).toBe(200);
      const replacement = sessionOf(changed);
      expect((await call(app, 'GET', '/auth/me', undefined, replacement)).status).toBe(200);

      const disabled = await createTestApp();
      expect((await call(disabled, 'GET', '/auth/me', undefined, replacement)).status).toBe(401);
      expect((await call(disabled, 'POST', '/auth/refresh', undefined, replacement)).status).toBe(
        401
      );
    });

    it('rejects unknown and inactive users', async () => {
      expect((await call(app, 'POST', '/dev/switch-user', { userId: 'nope' })).status).toBe(404);

      const id = (await db.auth.getUserByUsername('admin'))!.id;
      await db.auth.updateUser(id, { is_active: false }, new Date());
      expect((await call(app, 'POST', '/dev/switch-user', { userId: id })).status).toBe(403);
    });

    it.each<[string, RequestOptions]>([
      ['a LAN peer', { peer: '192.168.1.25' }],
      ['a missing peer', { peer: null }],
      [
        'a LAN peer claiming loopback',
        { peer: '192.168.1.25', headers: { 'x-forwarded-for': '127.0.0.1' } }
      ],
      ['an unconfigured loopback proxy', { headers: { 'x-forwarded-for': '127.0.0.1' } }],
      ['unsupported forwarding metadata', { headers: { forwarded: 'for=127.0.0.1' } }]
    ])('denies %s even with the developer key', async (_label, options) => {
      const config = await call(app, 'GET', '/dev/config', undefined, options);
      expect(await config.json()).toEqual({ userSwitcherEnabled: false });
      await expectSwitcherDenied(app, options);
    });

    it.each([null, 'b'.repeat(64)])(
      'requires the correct developer key on a loopback connection (%s)',
      async key => {
        await expectSwitcherDenied(app, { key });
      }
    );
  });

  describe('behind configured proxies', () => {
    let app: TestApp;

    beforeEach(async () => {
      app = await createTestApp({
        ...enabledEnv,
        DEV_USER_SWITCHER_TRUSTED_PROXIES: '127.0.0.1,10.0.0.2'
      });
    });

    it.each(['::1', '127.0.0.1', '::1, 10.0.0.2'])(
      'accepts a forwarded loopback client (%s)',
      async forwardedFor => {
        const id = (await db.auth.getUserByUsername('admin'))!.id;
        const options = { peer: '::ffff:127.0.0.1', headers: { 'x-forwarded-for': forwardedFor } };
        const config = await call(app, 'GET', '/dev/config', undefined, options);
        expect(await config.json()).toEqual({ userSwitcherEnabled: true });
        expect((await call(app, 'GET', '/dev/users', undefined, options)).status).toBe(200);
        const switched = await call(app, 'POST', '/dev/switch-user', { userId: id }, options);
        expect(switched.status).toBe(200);
        expect(cookieOf(switched)).toContain('hq_access_token=');
      }
    );

    it.each([null, '', '::1, invalid', '192.168.1.25', '::1, 192.168.1.25, 10.0.0.2'])(
      'denies a proxy with remote or unverifiable forwarding information (%j)',
      async forwardedFor => {
        const headers = forwardedFor === null ? undefined : { 'x-forwarded-for': forwardedFor };
        const config = await call(app, 'GET', '/dev/config', undefined, { headers });
        expect(await config.json()).toEqual({ userSwitcherEnabled: false });
        await expectSwitcherDenied(app, { headers });
      }
    );
  });
});

const expectSwitcherDenied = async (app: TestApp, options: RequestOptions) => {
  const id = (await db.auth.getUserByUsername('admin'))!.id;
  const listed = await call(app, 'GET', '/dev/users', undefined, options);
  expect(listed.status).toBe(403);
  expect(await listed.json()).toMatchObject({ code: 'FORBIDDEN' });
  const switched = await call(app, 'POST', '/dev/switch-user', { userId: id }, options);
  expect(switched.status).toBe(403);
  expect(switched.headers.getSetCookie()).toEqual([]);
};
