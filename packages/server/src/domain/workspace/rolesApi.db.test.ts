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
const base = '/workspaces/default';

let db: DatabaseAdapter;
let app: ReturnType<typeof createApp>;
let admin: string;

type Role = {
  id: string;
  label: string;
  is_system: boolean;
  capabilities: string[];
  member_count: number;
};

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

const createUser = async (username: string, roles: string[] = []) => {
  const now = new Date();
  const user = await db.auth.createUser({
    id: randomUUID(),
    username,
    email: null,
    display_name: username,
    auth_provider: 'local',
    password_hash: await argon2PasswordHasher.hash(password),
    is_active: true,
    is_admin: false,
    created_at: now,
    updated_at: now
  });
  if (roles.length > 0) await db.workspaces.setMemberRoles('default', user.id, roles, now);
  return user;
};

const createRole = async (body: Record<string, unknown>, cookie = admin) =>
  call(
    'POST',
    `${base}/roles`,
    { label: 'Translator', capabilities: ['workspace.view'], ...body },
    cookie
  );

const listRoles = async () => (await (await call('GET', `${base}/roles`)).json()) as Role[];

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

describe('roles', () => {
  it('lists the standard roles first, then the custom ones, with how many hold each', async () => {
    await createUser('jane', ['editor']);
    await createRole({ label: 'Writer' });
    await createRole({
      label: 'Auditor',
      capabilities: ['workspace.view', 'audit.view']
    });

    const roles = await listRoles();
    expect(roles.map(role => [role.id.length > 20 ? 'custom' : role.id, role.is_system])).toEqual([
      ['workspace_admin', true],
      ['editor', true],
      ['viewer', true],
      ['custom', false],
      ['custom', false]
    ]);
    expect(roles.map(role => role.label)).toEqual([
      'Workspace admin',
      'Editor',
      'Viewer',
      'Auditor',
      'Writer'
    ]);
    expect(roles.find(role => role.id === 'editor')).toMatchObject({
      capabilities: ['workspace.view', 'data.view', 'data.edit'],
      member_count: 1
    });
  });

  it('creates a role from a set of capabilities', async () => {
    const response = await createRole({
      label: ' Translator ',
      description: 'Edits copy',
      capabilities: ['workspace.view', 'data.view', 'data.edit', 'data.edit']
    });
    expect(response.status).toBe(201);
    expect(await response.json()).toMatchObject({
      label: 'Translator',
      description: 'Edits copy',
      is_system: false,
      capabilities: ['workspace.view', 'data.view', 'data.edit'],
      member_count: 0
    });
  });

  it('rejects a role that could not be used', async () => {
    expect((await createRole({ capabilities: [] })).status).toBe(400);
    expect((await createRole({ capabilities: ['data.view'] })).status).toBe(400);
    expect((await createRole({ capabilities: ['workspace.view', 'data.edit'] })).status).toBe(400);
    expect((await createRole({ capabilities: ['workspace.view', 'fly'] })).status).toBe(400);
    expect((await createRole({ label: '  ' })).status).toBe(400);
  });

  it('refuses a name another role has, ignoring case', async () => {
    expect((await createRole({ label: 'Writer' })).status).toBe(201);
    expect((await createRole({ label: 'writer' })).status).toBe(409);
    expect((await createRole({ label: 'Editor' })).status).toBe(201);
  });

  it('changes a custom role and lets the change reach the people who hold it', async () => {
    const role = (await (await createRole({ label: 'Writer' })).json()) as Role;
    const jane = await createUser('jane');
    await call('PUT', `${base}/members/${jane.id}`, { roles: [role.id] });
    const cookie = await login('jane');
    const entities = `${base}/entities`;

    expect((await call('GET', `${base}/locales`, undefined, cookie)).status).toBe(200);
    expect((await call('GET', `${entities}?entity_type_id=x`, undefined, cookie)).status).toBe(403);

    const updated = await call('PATCH', `${base}/roles/${role.id}`, {
      label: 'Writers',
      capabilities: ['workspace.view', 'data.view']
    });
    expect(updated.status).toBe(200);
    expect(await updated.json()).toMatchObject({
      label: 'Writers',
      capabilities: ['workspace.view', 'data.view'],
      member_count: 1
    });
    expect((await call('GET', `${entities}?entity_type_id=x`, undefined, cookie)).status).toBe(200);
    expect(
      (
        await call(
          'POST',
          `${base}/locales`,
          { code: 'sv', label: 'sv', fallback_code: null },
          cookie
        )
      ).status
    ).toBe(403);

    await call('PATCH', `${base}/roles/${role.id}`, {
      capabilities: ['workspace.view', 'schema.edit']
    });
    expect(
      (
        await call(
          'POST',
          `${base}/locales`,
          { code: 'sv', label: 'sv', fallback_code: null },
          cookie
        )
      ).status
    ).toBe(201);
  });

  it('does not change standard roles or unknown ones', async () => {
    expect((await call('PATCH', `${base}/roles/editor`, { label: 'Writer' })).status).toBe(400);
    expect((await call('DELETE', `${base}/roles/viewer`)).status).toBe(400);
    expect((await call('PATCH', `${base}/roles/${randomUUID()}`, { label: 'x' })).status).toBe(404);
    expect((await call('DELETE', `${base}/roles/${randomUUID()}`)).status).toBe(404);
  });

  it('deletes a role only while nobody holds it', async () => {
    const role = (await (await createRole({})).json()) as Role;
    const jane = await createUser('jane');
    await call('PUT', `${base}/members/${jane.id}`, { roles: [role.id] });

    expect((await call('DELETE', `${base}/roles/${role.id}`)).status).toBe(409);
    await call('DELETE', `${base}/members/${jane.id}`);
    expect((await call('DELETE', `${base}/roles/${role.id}`)).status).toBe(200);
    expect((await listRoles()).some(candidate => candidate.id === role.id)).toBe(false);
  });

  it('lets only users who manage members work with roles', async () => {
    const jane = await createUser('jane', ['editor']);
    const cookie = await login('jane');
    expect((await call('GET', `${base}/roles`, undefined, cookie)).status).toBe(403);
    expect((await createRole({}, cookie)).status).toBe(403);
    const role = (await (await createRole({})).json()) as Role;
    expect((await call('PATCH', `${base}/roles/${role.id}`, { label: 'x' }, cookie)).status).toBe(
      403
    );
    expect((await call('DELETE', `${base}/roles/${role.id}`, undefined, cookie)).status).toBe(403);
    expect(jane.id).toBeTruthy();
  });

  it('can give a custom role the power to manage members, and keeps someone who has it', async () => {
    const role = (await (
      await createRole({
        label: 'People',
        capabilities: ['workspace.view', 'members.manage']
      })
    ).json()) as Role;
    const jane = await createUser('jane');
    await call('PUT', `${base}/members/${jane.id}`, { roles: [role.id] });
    expect((await call('GET', `${base}/members`, undefined, await login('jane'))).status).toBe(200);

    // Jane is the only manager, so the role cannot lose the capability
    const removed = await call('PATCH', `${base}/roles/${role.id}`, {
      capabilities: ['workspace.view']
    });
    expect(removed.status).toBe(409);
    expect((await listRoles()).find(candidate => candidate.id === role.id)?.capabilities).toEqual([
      'workspace.view',
      'members.manage'
    ]);
  });

  it('refuses a role that is not part of the workspace when giving access', async () => {
    const jane = await createUser('jane');
    const response = await call('PUT', `${base}/members/${jane.id}`, {
      roles: ['nope']
    });
    expect(response.status).toBe(400);
  });

  it('logs who created, changed and deleted a role', async () => {
    const role = (await (await createRole({ label: 'Writer' })).json()) as Role;
    await call('PATCH', `${base}/roles/${role.id}`, {
      capabilities: ['workspace.view', 'data.view']
    });
    await call('DELETE', `${base}/roles/${role.id}`);

    const { items } = (await (await call('GET', `${base}/audit?target_id=${role.id}`)).json()) as {
      items: {
        action: string;
        target_kind: string;
        target_label: string;
        old_value: { capabilities: string[] } | null;
        new_value: { capabilities: string[] } | null;
      }[];
    };
    expect(
      items.map(item => [item.action, item.old_value?.capabilities, item.new_value?.capabilities])
    ).toEqual([
      ['delete', ['data.view', 'workspace.view'], undefined],
      ['update', ['workspace.view'], ['data.view', 'workspace.view']],
      ['create', undefined, ['workspace.view']]
    ]);
    expect(items[0]).toMatchObject({
      target_kind: 'role',
      target_label: 'Writer'
    });
  });
});
