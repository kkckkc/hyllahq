import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../app';
import { argon2PasswordHasher } from '../../auth/argon2PasswordHasher';
import { createAuthProvider } from '../../auth/authProviderRegistry';
import { createJwtTokenService } from '../../auth/jwtTokenService';
import { loadServerConfig } from '../../config';
import type { DatabaseAdapter } from '../../db/database';
import { createDatabase } from '../../db/factory';
import { createAdminUser } from '../auth/createAdminUser';

const password = 'correct horse';
const env = { JWT_SECRET: 'x'.repeat(32) };

let db: DatabaseAdapter;

const createTestApp = (extraEnv: Record<string, string> = {}) => {
  const config = loadServerConfig({ ...env, ...extraEnv });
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

const call = (app: ReturnType<typeof createApp>, method: string, path: string, body?: unknown) =>
  app.request(`/api${path}`, {
    method,
    headers: { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body)
  });

const cookieOf = (response: Response) =>
  response.headers
    .getSetCookie()
    .map(cookie => cookie.split(';')[0])
    .join('; ');

beforeEach(async () => {
  db = await createDatabase({ driver: 'sqlite', path: ':memory:' });
  await createAdminUser(db, argon2PasswordHasher, {
    username: 'admin',
    password
  });
});

afterEach(() => db.core.close());

describe('dev user switcher', () => {
  it('is disabled by default', async () => {
    const app = createTestApp();
    const id = (await db.auth.getUserByUsername('admin'))!.id;

    const config = await call(app, 'GET', '/dev/config');
    expect(await config.json()).toEqual({ userSwitcherEnabled: false });
    expect((await call(app, 'GET', '/dev/users')).status).toBe(403);
    expect((await call(app, 'POST', '/dev/switch-user', { userId: id })).status).toBe(403);
  });

  describe('when enabled', () => {
    let app: ReturnType<typeof createApp>;

    beforeEach(() => {
      app = createTestApp({ DEV_USER_SWITCHER_ENABLED: 'true' });
    });

    it('reports it is enabled', async () => {
      const response = await call(app, 'GET', '/dev/config');
      expect(await response.json()).toEqual({ userSwitcherEnabled: true });
    });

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

    it('rejects unknown and inactive users', async () => {
      expect((await call(app, 'POST', '/dev/switch-user', { userId: 'nope' })).status).toBe(404);

      const id = (await db.auth.getUserByUsername('admin'))!.id;
      await db.auth.updateUser(id, { is_active: false }, new Date());
      expect((await call(app, 'POST', '/dev/switch-user', { userId: id })).status).toBe(403);
    });
  });
});
