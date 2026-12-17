import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../app';
import { argon2PasswordHasher } from '../../auth/argon2PasswordHasher';
import { createAuthProvider } from '../../auth/authProviderRegistry';
import { createJwtTokenService } from '../../auth/jwtTokenService';
import { loadServerConfig } from '../../config';
import type { DatabaseAdapter } from '../../db/database';
import { createTestDatabase } from '../../db/contract-tests/createTestDatabase';
import { hashApiToken } from '../apiTokens/apiTokens';
import { createAdminUser } from '../auth/createAdminUser';

const config = loadServerConfig({ JWT_SECRET: 'x'.repeat(32), AUDIT_RETENTION_DAYS: '365' });
const password = 'correct horse';
const base = '/workspaces/default';

let db: DatabaseAdapter;
let app: ReturnType<typeof createApp>;
let admin: string;
let viewer: string;
let adminId: string;
let viewerId: string;

const signIn = (username: string, attempt = password) =>
  app.request('/api/auth/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ username, password: attempt })
  });

const cookieOf = async (username: string) =>
  (await signIn(username)).headers
    .getSetCookie()
    .map(cookie => cookie.split(';')[0])
    .join('; ');

const call = (method: string, path: string, body?: unknown, cookie = admin) =>
  app.request(`/api${path}`, {
    method,
    headers: { 'content-type': 'application/json', cookie },
    body: body === undefined ? undefined : JSON.stringify(body)
  });

type Entry = { security_type: string | null; target_label: string | null };
const securityEntries = async (workspace = 'default') => {
  const response = await call('GET', `/workspaces/${workspace}/audit?kind=security&limit=100`);
  expect(response.status).toBe(200);
  return (await response.json()) as { items: Entry[]; retention_days: number | null };
};

const alertsOf = async (userId: string) =>
  (
    await db.notifications.listNotifications('default', userId, {
      unreadOnly: false,
      limit: 50,
      offset: 0
    })
  ).items.filter(item => item.kind === 'security.alert');

beforeEach(async () => {
  db = await createTestDatabase();
  await createAdminUser(db, argon2PasswordHasher, { username: 'admin', password });
  adminId = (await db.auth.getUserByUsername('admin'))!.id;
  await db.workspaces.setMemberRoles('default', adminId, ['workspace_admin'], new Date());
  const now = new Date();
  viewerId = randomUUID();
  await db.auth.createUser({
    id: viewerId,
    username: 'viewer',
    email: null,
    display_name: 'viewer',
    auth_provider: 'local',
    password_hash: await argon2PasswordHasher.hash(password),
    is_active: true,
    is_admin: false,
    created_at: now,
    updated_at: now
  });
  await db.workspaces.setMemberRoles('default', viewerId, ['viewer'], now);
  await db.workspaces.createWorkspace({ id: 'other', name: 'Other', created_at: now });
  app = createApp({
    passwordHasher: argon2PasswordHasher,
    db,
    config,
    authProvider: createAuthProvider('local', { db, passwordHasher: argon2PasswordHasher }),
    tokenService: createJwtTokenService(config.jwt)
  });
  admin = await cookieOf('admin');
  viewer = await cookieOf('viewer');
});

afterEach(() => db.core.close());

describe('security events in the audit log', () => {
  it('shows a lockout in the workspaces of the account and alerts their administrators', async () => {
    for (let attempt = 0; attempt < 10; attempt++) await signIn('viewer', 'wrong password');

    const log = await securityEntries();
    expect(log.retention_days).toBe(365);
    const types = log.items.map(item => item.security_type);
    expect(types).toContain('login_failed');
    expect(types).toContain('login_locked');
    expect((await securityEntries('other')).items).toEqual([]);
    expect(await alertsOf(adminId)).toHaveLength(1);
    expect(await alertsOf(viewerId)).toEqual([]);
  });

  it('tells when an API token is used from a new address', async () => {
    const secret = 'hqt_location';
    const now = new Date();
    await db.apiTokens.createToken({
      id: 'token-1',
      user_id: adminId,
      workspace_id: 'default',
      name: 'Storefront',
      token_hash: hashApiToken(secret),
      prefix: 'hqt_loca',
      capabilities: ['workspace.view'],
      catalogs: [],
      locales: [],
      attribute_groups: [],
      created_at: now,
      expires_at: null,
      last_used_at: null,
      last_used_ip: null,
      revoked_at: null,
      propose_only: false,
      created_by: adminId
    });
    const callFrom = async (ip: string) => {
      const request = new Request(`http://localhost/api${base}`, {
        headers: { authorization: `Bearer ${secret}` }
      });
      Object.defineProperty(request, 'ip', { value: ip });
      await app.request(request);
    };

    await callFrom('10.0.0.1');
    expect(await alertsOf(adminId)).toEqual([]);
    await callFrom('203.0.113.5');
    await callFrom('203.0.113.5');
    await callFrom('10.0.0.1');

    const moved = (await securityEntries()).items.filter(
      item => item.security_type === 'api_token_new_location'
    );
    expect(moved).toHaveLength(1);
    const [alert] = await alertsOf(adminId);
    expect(alert?.title).toContain('Storefront');
  });
});

describe('audit log export', () => {
  it('downloads the filtered log as CSV and as JSON lines', async () => {
    const csv = await call('GET', `${base}/audit/export?format=csv&kind=security`);
    expect(csv.status).toBe(200);
    const text = await csv.text();
    expect(text).toContain('created_at,id,actor,actor_name');
    expect(text).toContain('login_succeeded');

    const lines = await call('GET', `${base}/audit/export?format=jsonl&kind=security`);
    const [first] = (await lines.text()).trim().split('\n');
    expect(JSON.parse(first!)).toMatchObject({ target_kind: 'security' });
  });

  it('requires audit.view, and keeps an export to whoever started it', async () => {
    expect((await call('GET', `${base}/audit/export?format=csv`, undefined, viewer)).status).toBe(
      403
    );
    const started = await call('POST', `${base}/audit/exports`, { format: 'csv' });
    expect(started.status).toBeLessThan(300);
    const { id } = (await started.json()) as { id: string };
    expect((await call('GET', `${base}/audit/exports/${id}`)).status).toBe(200);
    // Not finished, so there is nothing to download yet
    expect((await call('GET', `${base}/audit/exports/${id}/file`)).status).toBe(404);

    await db.workspaces.setMemberRoles('default', viewerId, ['workspace_admin'], new Date());
    expect((await call('GET', `${base}/audit/exports/${id}`, undefined, viewer)).status).toBe(404);
  });
});
