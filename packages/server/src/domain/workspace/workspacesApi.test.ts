import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../app';
import { argon2PasswordHasher } from '../../auth/argon2PasswordHasher';
import { createAuthProvider } from '../../auth/authProviderRegistry';
import { createJwtTokenService } from '../../auth/jwtTokenService';
import { loadServerConfig } from '../../config';
import type { DatabaseAdapter } from '../../db/database';
import { createDatabase } from '../../db/factory';
import { createAdminUser } from '../auth/createAdminUser';

const config = loadServerConfig({ JWT_SECRET: 'x'.repeat(32) });
const password = 'correct horse';

let db: DatabaseAdapter;
let app: ReturnType<typeof createApp>;
let admin: string;

const call = (method: string, path: string, body?: unknown, cookie = admin) =>
  app.request(`/api${path}`, {
    method,
    headers: { 'content-type': 'application/json', cookie },
    body: body === undefined ? undefined : JSON.stringify(body)
  });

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

const createEditor = async () => {
  const now = new Date();
  const user = await db.auth.createUser({
    id: randomUUID(),
    username: 'jane',
    email: null,
    display_name: 'Jane',
    auth_provider: 'local',
    password_hash: await argon2PasswordHasher.hash(password),
    is_active: true,
    is_admin: false,
    created_at: now,
    updated_at: now
  });
  await db.workspaces.setMemberRoles('default', user.id, ['editor'], now);
  return login('jane');
};

beforeEach(async () => {
  db = await createDatabase({ driver: 'sqlite', path: ':memory:' });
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
  admin = await login('admin');
});

afterEach(() => db.core.close());

describe('creating workspaces', () => {
  it('lets an administrator create a workspace they manage', async () => {
    const response = await call('POST', '/workspaces', {
      id: 'hemma',
      name: ' Hemma '
    });

    expect(response.status).toBe(201);
    expect(await response.json()).toMatchObject({
      id: 'hemma',
      name: 'Hemma',
      roles: ['workspace_admin']
    });
    const listed = (await (await call('GET', '/workspaces')).json()) as {
      id: string;
    }[];
    expect(listed.map(workspace => workspace.id)).toEqual(['default', 'hemma']);
    expect((await call('GET', '/workspaces/hemma/locales')).status).toBe(200);

    const audit = (await (await call('GET', '/workspaces/hemma/audit')).json()) as {
      items: { target_kind: string; action: string }[];
    };
    expect(audit.items).toMatchObject([{ target_kind: 'member', action: 'create' }]);
  });

  it('refuses a taken, reserved or malformed id', async () => {
    expect((await call('POST', '/workspaces', { id: 'default', name: 'Again' })).status).toBe(409);
    expect((await call('POST', '/workspaces', { id: 'login', name: 'Login' })).status).toBe(400);
    for (const id of ['Hemma', '-hemma', 'hemma-', 'he mma', '']) {
      expect((await call('POST', '/workspaces', { id, name: 'Hemma' })).status).toBe(400);
    }
    expect((await call('POST', '/workspaces', { id: 'hemma', name: '  ' })).status).toBe(400);
  });

  it('is only for administrators', async () => {
    const editor = await createEditor();

    expect((await call('POST', '/workspaces', { id: 'hemma', name: 'Hemma' }, editor)).status).toBe(
      403
    );
    expect(await db.workspaces.getWorkspace('hemma')).toBeNull();
  });

  it('hides the new workspace from people who are not in it', async () => {
    const editor = await createEditor();
    await call('POST', '/workspaces', { id: 'hemma', name: 'Hemma' });

    const listed = (await (await call('GET', '/workspaces', undefined, editor)).json()) as {
      id: string;
    }[];
    expect(listed.map(workspace => workspace.id)).toEqual(['default']);
    expect((await call('GET', '/workspaces/hemma/locales', undefined, editor)).status).toBe(403);
  });
});
