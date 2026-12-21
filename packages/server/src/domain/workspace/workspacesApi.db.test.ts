import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../app';
import { argon2PasswordHasher } from '../../auth/argon2PasswordHasher';
import { createAuthProvider } from '../../auth/authProviderRegistry';
import { createJwtTokenService } from '../../auth/jwtTokenService';
import { loadServerConfig } from '../../config';
import type { DatabaseAdapter } from '../../db/database';
import { createTestDatabase } from '../../db/contract-tests/createTestDatabase';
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

describe('workspace environment and avatar colour', () => {
  it('lets an administrator mark a workspace when creating and changing it', async () => {
    const created = await call('POST', '/workspaces', {
      id: 'hemma',
      name: 'Hemma',
      environment: 'staging',
      avatar_colour: 'teal'
    });
    expect(created.status).toBe(201);
    expect(await created.json()).toMatchObject({ environment: 'staging', avatar_colour: 'teal' });

    const changed = await call('PATCH', '/workspaces/hemma', { environment: 'production' });
    expect(changed.status).toBe(200);
    expect(await changed.json()).toMatchObject({
      environment: 'production',
      avatar_colour: 'teal'
    });

    const cleared = await call('PATCH', '/workspaces/hemma', { avatar_colour: null });
    expect(await cleared.json()).toMatchObject({ environment: 'production', avatar_colour: null });

    const listed = (await (await call('GET', '/workspaces')).json()) as {
      id: string;
      environment: string | null;
    }[];
    expect(listed.map(workspace => [workspace.id, workspace.environment])).toEqual([
      ['default', null],
      ['hemma', 'production']
    ]);
  });

  it('refuses unknown values and people who do not manage the workspace', async () => {
    expect(
      (await call('POST', '/workspaces', { id: 'hemma', name: 'Hemma', environment: 'test' }))
        .status
    ).toBe(400);
    expect((await call('PATCH', '/workspaces/default', { avatar_colour: 'beige' })).status).toBe(
      400
    );

    const editor = await createEditor();
    expect(
      (await call('PATCH', '/workspaces/default', { environment: 'demo' }, editor)).status
    ).toBe(403);
    expect((await db.workspaces.getWorkspace('default'))?.environment).toBeNull();
  });
});

describe('workspace setup', () => {
  it('saves individual steps and keeps progress isolated by workspace', async () => {
    await call('POST', '/workspaces', { id: 'hemma', name: 'Hemma' });
    const path = '/workspaces/hemma/setup';
    const initial = {
      locales: 'pending',
      erp_import: 'pending',
      data_model: 'pending',
      channels: 'pending',
      invitations: 'pending'
    };
    expect(await (await call('GET', path)).json()).toEqual(initial);
    const results = await Promise.all([
      call('PUT', `${path}/locales`, { status: 'completed' }),
      call('PUT', `${path}/erp_import`, { status: 'skipped' })
    ]);
    expect(results.map(response => response.status)).toEqual([200, 200]);
    expect(await (await call('GET', path)).json()).toEqual({
      ...initial,
      locales: 'completed',
      erp_import: 'skipped'
    });
    expect((await call('PUT', `${path}/erp_import`, { status: 'completed' })).status).toBe(200);
    expect(await (await call('GET', path)).json()).toEqual({
      ...initial,
      locales: 'completed',
      erp_import: 'completed'
    });
    expect(await (await call('GET', '/workspaces/default/setup')).json()).toEqual(initial);
    expect((await call('PUT', `${path}/identity`, { status: 'completed' })).status).toBe(400);
    expect((await call('PUT', `${path}/channels`, { status: 'invalid' })).status).toBe(400);
  });

  it('requires workspace schema and member management permissions', async () => {
    const editor = await createEditor();
    const path = '/workspaces/default/setup';
    expect((await call('GET', path, undefined, editor)).status).toBe(403);
    expect((await call('PUT', `${path}/locales`, { status: 'completed' }, editor)).status).toBe(
      403
    );
    const user = (await db.auth.getUserByUsername('jane'))!;
    const roleId = randomUUID();
    await db.workspaces.createRole({
      id: roleId,
      workspace_id: 'default',
      label: 'Member manager',
      description: '',
      is_system: false,
      capabilities: ['workspace.view', 'members.manage'],
      member_count: 0,
      created_at: new Date()
    });
    await db.workspaces.setMemberRoles('default', user.id, [roleId], new Date());
    expect((await call('GET', path, undefined, editor)).status).toBe(403);
    expect((await call('PUT', `${path}/locales`, { status: 'completed' }, editor)).status).toBe(
      403
    );
    await db.workspaces.setMemberRoles('default', user.id, ['workspace_admin'], new Date());
    expect((await call('GET', path, undefined, editor)).status).toBe(200);
    expect((await call('PUT', `${path}/locales`, { status: 'completed' }, editor)).status).toBe(
      200
    );
  });
});
