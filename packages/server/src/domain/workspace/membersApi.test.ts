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
const ids = new Map<string, string>();

const createUser = async (username: string, roles: string[] = [], isActive = true) => {
  const now = new Date();
  const user = await db.auth.createUser({
    id: randomUUID(),
    username,
    email: `${username}@example.com`,
    display_name: username[0]!.toUpperCase() + username.slice(1),
    auth_provider: 'local',
    password_hash: await argon2PasswordHasher.hash(password),
    is_active: isActive,
    is_admin: false,
    created_at: now,
    updated_at: now
  });
  if (roles.length > 0) await db.workspaces.setMemberRoles('default', user.id, roles, now);
  ids.set(username, user.id);
  return user;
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

describe('workspace access', () => {
  it('keeps people without a role out of the workspace', async () => {
    await createUser('outsider');
    const cookie = await login('outsider');

    expect((await call('GET', `${base}/locales`, undefined, cookie)).status).toBe(403);
    expect(await (await call('GET', '/workspaces', undefined, cookie)).json()).toEqual([]);
  });

  it('gives each role its capabilities, and adds them up', async () => {
    await createUser('viewer', ['viewer']);
    await createUser('editor', ['editor']);
    await createUser('manager', ['workspace_admin']);
    await createUser('both', ['viewer', 'editor']);
    const type = (await (
      await call('POST', `${base}/entity-types`, {
        code: 'item',
        label: 'Item'
      })
    ).json()) as {
      id: string;
    };
    const locales = { viewer: 'en', editor: 'sv', both: 'da', manager: 'fi' };

    for (const [name, canEditData, canEditSchema] of [
      ['viewer', false, false],
      ['editor', true, false],
      ['both', true, false],
      ['manager', true, true]
    ] as const) {
      const cookie = await login(name);
      expect((await call('GET', `${base}/locales`, undefined, cookie)).status).toBe(200);

      const code = locales[name];
      const schema = await call(
        'POST',
        `${base}/locales`,
        { code, label: code, fallback_code: null },
        cookie
      );
      expect(schema.status, `${name} schema`).toBe(canEditSchema ? 201 : 403);

      const data = await call('POST', `${base}/entities`, { entity_type_id: type.id }, cookie);
      expect(data.status, `${name} data`).toBe(canEditData ? 201 : 403);
    }
  });

  it('lists the workspaces a user can use with their roles', async () => {
    await createUser('both', ['viewer', 'editor']);

    const mine = await (await call('GET', '/workspaces', undefined, await login('both'))).json();
    expect(mine).toMatchObject([
      {
        id: 'default',
        roles: ['editor', 'viewer'],
        capabilities: ['workspace.view', 'data.view', 'data.edit'],
        grants: [
          {
            capabilities: ['workspace.view', 'data.view', 'data.edit'],
            catalogs: []
          },
          { capabilities: ['workspace.view', 'data.view'], catalogs: [] }
        ]
      }
    ]);

    const all = await (await call('GET', '/workspaces')).json();
    expect(all[0].capabilities).toContain('members.manage');
    // Administrators hold everything, which one grant says
    expect(all[0].grants).toHaveLength(1);
    expect(all[0].grants[0].capabilities).toContain('members.manage');
  });
});

describe('members', () => {
  it('adds a user with several roles, changes them and removes the user', async () => {
    const jane = await createUser('jane');

    const added = await call('PUT', `${base}/members/${jane.id}`, {
      roles: ['viewer', 'editor']
    });
    expect(added.status).toBe(200);
    expect(await added.json()).toMatchObject({
      user_id: jane.id,
      username: 'jane',
      roles: ['editor', 'viewer']
    });

    const changed = await call('PUT', `${base}/members/${jane.id}`, {
      roles: ['workspace_admin']
    });
    expect(await changed.json()).toMatchObject({ roles: ['workspace_admin'] });

    const listed = (await (await call('GET', `${base}/members`)).json()) as {
      user_id: string;
    }[];
    expect(listed.map(member => member.user_id)).toEqual([jane.id]);

    // She is the only one who can manage members, so someone else has to be able to first
    const joe = await createUser('joe', ['workspace_admin']);
    expect(joe.id).toBeTruthy();
    expect((await call('DELETE', `${base}/members/${jane.id}`)).status).toBe(200);
    const left = (await (await call('GET', `${base}/members`)).json()) as {
      user_id: string;
    }[];
    expect(left.map(member => member.user_id)).toEqual([joe.id]);
    expect((await call('GET', `${base}/locales`, undefined, await login('jane'))).status).toBe(403);
  });

  it('logs who gave or took away access, and ignores a change that changes nothing', async () => {
    const jane = await createUser('jane');
    await call('PUT', `${base}/members/${jane.id}`, { roles: ['viewer'] });
    await call('PUT', `${base}/members/${jane.id}`, { roles: ['viewer'] });
    await call('PUT', `${base}/members/${jane.id}`, {
      roles: ['editor', 'viewer']
    });
    await call('DELETE', `${base}/members/${jane.id}`);

    const response = await call('GET', `${base}/audit?target_id=${jane.id}`);
    const { items } = (await response.json()) as {
      items: {
        action: string;
        target_kind: string;
        target_label: string;
        old_value: { grants: { role: string }[] } | null;
        new_value: { grants: { role: string }[] } | null;
      }[];
    };
    const roles = (value: { grants: { role: string }[] } | null) =>
      value?.grants.map(grant => grant.role);
    // Newest first; the repeated change left no entry
    expect(items.map(item => [item.action, roles(item.old_value), roles(item.new_value)])).toEqual([
      ['delete', ['editor', 'viewer'], undefined],
      ['update', ['viewer'], ['editor', 'viewer']],
      ['create', undefined, ['viewer']]
    ]);
    expect(items[0]).toMatchObject({
      target_kind: 'member',
      target_label: 'Jane'
    });
  });

  it('keeps at least one member who can manage members', async () => {
    const jane = await createUser('jane', ['workspace_admin']);
    const joe = await createUser('joe', ['editor']);

    // Jane is the only manager: neither demoting nor removing her is allowed
    const demoted = await call('PUT', `${base}/members/${jane.id}`, {
      roles: ['editor']
    });
    expect(demoted.status).toBe(409);
    expect((await call('DELETE', `${base}/members/${jane.id}`)).status).toBe(409);
    expect(await (await call('GET', `${base}/members`)).json()).toHaveLength(2);

    // With a second manager she can go
    await call('PUT', `${base}/members/${joe.id}`, {
      roles: ['workspace_admin']
    });
    expect((await call('DELETE', `${base}/members/${jane.id}`)).status).toBe(200);
  });

  it('leaves a workspace with no manager alone', async () => {
    const jane = await createUser('jane', ['viewer']);
    expect((await call('PUT', `${base}/members/${jane.id}`, { roles: ['editor'] })).status).toBe(
      200
    );
    expect((await call('DELETE', `${base}/members/${jane.id}`)).status).toBe(200);
  });

  it('rejects empty and unknown roles and unknown users', async () => {
    const jane = await createUser('jane');

    expect((await call('PUT', `${base}/members/${jane.id}`, { roles: [] })).status).toBe(400);
    expect((await call('PUT', `${base}/members/${jane.id}`, { roles: ['god'] })).status).toBe(400);
    expect(
      (
        await call('PUT', `${base}/members/${randomUUID()}`, {
          roles: ['viewer']
        })
      ).status
    ).toBe(404);
  });

  it('searches users that are not members yet', async () => {
    await createUser('anna', ['viewer']);
    await createUser('annika');
    await createUser('bo');
    await createUser('anders', [], false);

    const search = async (query: string) =>
      (
        (await (await call('GET', `${base}/member-candidates?query=${query}`)).json()) as {
          username: string;
        }[]
      ).map(candidate => candidate.username);

    expect(await search('ann')).toEqual(['annika']);
    expect(await search('EXAMPLE.COM')).toEqual(['annika', 'bo']);
    // Administrators can be given roles too
    expect(await search('')).toEqual(['admin', 'annika', 'bo']);
    expect(await search('zzz')).toEqual([]);
  });

  it('lets workspace admins manage members but nobody else', async () => {
    const jane = await createUser('jane');
    await createUser('manager', ['workspace_admin']);
    await createUser('editor', ['editor']);
    const manager = await login('manager');
    const editor = await login('editor');

    expect(
      (await call('PUT', `${base}/members/${jane.id}`, { roles: ['viewer'] }, manager)).status
    ).toBe(200);
    expect((await call('GET', `${base}/members`, undefined, manager)).status).toBe(200);

    expect((await call('GET', `${base}/members`, undefined, editor)).status).toBe(403);
    expect(
      (await call('PUT', `${base}/members/${jane.id}`, { roles: ['viewer'] }, editor)).status
    ).toBe(403);
    expect((await call('GET', `${base}/member-candidates`, undefined, editor)).status).toBe(403);
  });
});
