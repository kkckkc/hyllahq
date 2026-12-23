import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../../app';
import { argon2PasswordHasher } from '../../../auth/argon2PasswordHasher';
import { createAuthProvider } from '../../../auth/authProviderRegistry';
import { createJwtTokenService } from '../../../auth/jwtTokenService';
import { loadServerConfig } from '../../../config';
import { createTestDatabase } from '../../../db/contract-tests/createTestDatabase';
import type { DatabaseAdapter } from '../../../db/database';
import { createAdminUser } from '../../auth/createAdminUser';
import type { JobContext } from '../../jobs/jobDefinition';
import { PermanentJobError } from '../../jobs/jobRetry';
import { createTaxonomyCheckJob } from './taxonomyCheckJob';

const now = new Date();
const password = 'correct horse';
const file = (version: string) =>
  Buffer.from(`# Google_Product_Taxonomy_Version: ${version}\n1 - Apparel\n`);

let db: DatabaseAdapter;
let admin: string;

const user = async (
  username: string,
  role: string | null,
  overrides: { is_active?: boolean; is_admin?: boolean } = {}
) => {
  const { id } = await db.auth.createUser({
    id: randomUUID(),
    username,
    email: null,
    display_name: username,
    auth_provider: 'local',
    password_hash: null,
    is_active: true,
    is_admin: false,
    created_at: now,
    updated_at: now,
    ...overrides
  });
  if (role) await db.workspaces.setMemberRoles('default', id, [role], now);
  return id;
};

const tree = (
  code: string,
  source_version: string | null,
  workspace_id = 'default',
  source: 'google' | 'amazon' = 'google'
) =>
  db.categories.createTree({
    workspace_id,
    code,
    label: `Tree ${code}`,
    kind: 'channel',
    catalog_code: null,
    source,
    source_version,
    source_hash: null,
    retire_old_ids_on: null,
    created_at: now
  });

const run = (bytes: Uint8Array) =>
  createTaxonomyCheckJob(db, async () => bytes).handler({
    signal: new AbortController().signal
  } as JobContext<never>);

const inbox = async (userId: string, workspace = 'default') =>
  (
    await db.notifications.listNotifications(workspace, userId, {
      unreadOnly: false,
      limit: 50,
      offset: 0
    })
  ).items;

beforeEach(async () => {
  db = await createTestDatabase();
  // Has no role in the workspace
  await createAdminUser(db, argon2PasswordHasher, { username: 'admin', password });
  admin = (await db.auth.getUserByUsername('admin'))!.id;
});

afterEach(() => db.core.close());

describe('the check for a new Google taxonomy', () => {
  it('tells those who can import it', async () => {
    const editor = await user('schema', 'workspace_admin');
    const viewer = await user('viewer', 'viewer');
    const gone = await user('gone', 'workspace_admin', { is_active: false, is_admin: true });
    await tree('google', '2021-09-21');

    expect(await run(file('2026-12-01'))).toEqual({ version: '2026-12-01', notified: 2 });
    for (const id of [admin, editor]) {
      expect(await inbox(id)).toMatchObject([
        {
          kind: 'taxonomy.new_version',
          title: 'Google has published a new taxonomy version, 2026-12-01',
          body: 'The tree Tree google holds version 2021-09-21. Import the new version to update it.'
        }
      ]);
    }
    expect(await inbox(viewer)).toEqual([]);
    expect(await inbox(gone)).toEqual([]);
  });

  it('tells once of each version', async () => {
    await tree('google', '2021-09-21');
    await run(file('2026-12-01'));
    expect(await run(file('2026-12-01'))).toMatchObject({ notified: 0 });
    expect(await run(file('2026-12-24'))).toMatchObject({ notified: 1 });
    expect(await inbox(admin)).toHaveLength(2);
  });

  it('tells once in each workspace, however many trees are outdated', async () => {
    await db.workspaces.createWorkspace({ id: 'other', name: 'Other', created_at: now });
    await tree('google', '2021-09-21');
    await tree('google_two', '2021-09-21');
    await tree('google', '2021-09-21', 'other');
    expect(await run(file('2026-12-01'))).toMatchObject({ notified: 2 });
    expect(await inbox(admin)).toHaveLength(1);
    expect(await inbox(admin, 'other')).toHaveLength(1);
  });

  it('says nothing of trees that are up to date or were never filled', async () => {
    await tree('same', '2021-09-21');
    await tree('later', '2024-01-01');
    await tree('empty', null);
    expect(await run(file('2021-09-21'))).toEqual({ version: '2021-09-21', notified: 0 });
  });

  it('does not ask Google when no workspace holds its taxonomy', async () => {
    await tree('amazon', '2021-09-21', 'default', 'amazon');
    const fetchGoogle = vi.fn(async () => file('2026-12-01'));
    await createTaxonomyCheckJob(db, fetchGoogle).handler({
      signal: new AbortController().signal
    } as JobContext<never>);
    expect(fetchGoogle).not.toHaveBeenCalled();
  });

  it('fails for good on a file it cannot tell the version of', async () => {
    await tree('google', '2021-09-21');
    await expect(run(Buffer.from('1 - Apparel\n'))).rejects.toThrow(PermanentJobError);
    await expect(run(Buffer.from('<html>'))).rejects.toThrow(PermanentJobError);
  });

  it('links to the tree in the inbox', async () => {
    await tree('google', '2021-09-21');
    await run(file('2026-12-01'));
    const config = loadServerConfig({ JWT_SECRET: 'x'.repeat(32) });
    const app = createApp({
      passwordHasher: argon2PasswordHasher,
      db,
      config,
      authProvider: createAuthProvider('local', { db, passwordHasher: argon2PasswordHasher }),
      tokenService: createJwtTokenService(config.jwt)
    });
    const login = await app.request('/api/auth/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username: 'admin', password })
    });
    const cookie = login.headers
      .getSetCookie()
      .map(value => value.split(';')[0])
      .join('; ');
    const response = await app.request('/api/workspaces/default/notifications', {
      headers: { cookie }
    });
    expect(await response.json()).toMatchObject({
      items: [{ kind: 'taxonomy.new_version', tree_code: 'google' }]
    });
  });
});
