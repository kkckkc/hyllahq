import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../app';
import { argon2PasswordHasher } from '../../auth/argon2PasswordHasher';
import { createAuthProvider } from '../../auth/authProviderRegistry';
import { createJwtTokenService } from '../../auth/jwtTokenService';
import { loadServerConfig } from '../../config';
import type { DatabaseAdapter } from '../../db/database';
import { createTestDatabase } from '../../db/contract-tests/createTestDatabase';
import { setEmailAvailable } from './channels';
import { createMemoryStorage } from '../../storage/memoryStorage';
import { createAdminUser } from '../auth/createAdminUser';

const config = loadServerConfig({ JWT_SECRET: 'x'.repeat(32) });
const password = 'correct horse';
const now = new Date();

let db: DatabaseAdapter;
let app: ReturnType<typeof createApp>;
let admin: string;
let editor: string;
let editorId: string;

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

const call = (method: string, path: string, body?: unknown, cookie = editor) =>
  app.request(`/api${path}`, {
    method,
    headers: { 'content-type': 'application/json', cookie },
    body: body === undefined ? undefined : JSON.stringify(body)
  });

const notify = (userId: string, title: string) => {
  const id = randomUUID();
  return db.notifications
    .createNotification({
      id,
      workspace_id: 'default',
      user_id: userId,
      kind: 'asset.rights_expiring',
      asset_id: null,
      change_request_id: null,
      view_id: null,
      job_run_id: null,
      params: null,
      title,
      body: 'Soon',
      dedupe_key: id,
      read_at: null,
      created_at: now
    })
    .then(() => id);
};

type Inbox = { items: { id: string; title: string; read_at: string | null }[]; unread: number };

const inbox = async (query = '', cookie = editor) =>
  (await (
    await call('GET', `/workspaces/default/notifications${query}`, undefined, cookie)
  ).json()) as Inbox;

beforeEach(async () => {
  db = await createTestDatabase();
  await createAdminUser(db, argon2PasswordHasher, { username: 'admin', password });
  app = createApp({
    passwordHasher: argon2PasswordHasher,
    db,
    config,
    storage: createMemoryStorage(),
    authProvider: createAuthProvider('local', { db, passwordHasher: argon2PasswordHasher }),
    tokenService: createJwtTokenService(config.jwt)
  });
  admin = await login('admin');
  const user = await db.auth.createUser({
    id: randomUUID(),
    username: 'editor',
    email: null,
    display_name: 'editor',
    auth_provider: 'local',
    password_hash: await argon2PasswordHasher.hash(password),
    is_active: true,
    is_admin: false,
    created_at: now,
    updated_at: now
  });
  editorId = user.id;
  await db.workspaces.setMemberGrants(
    'default',
    user.id,
    [{ role_id: 'editor', catalogs: [], locales: [], attribute_groups: [] }],
    now
  );
  editor = await login('editor');
});

describe('the inbox', () => {
  it("lists only the signed in user's notifications, with the unread count", async () => {
    await notify(editorId, 'mine');
    const adminId = (await db.auth.getUserByUsername('admin'))!.id;
    await notify(adminId, 'theirs');

    const mine = await inbox();
    expect(mine.items.map(item => item.title)).toEqual(['mine']);
    expect(mine.unread).toBe(1);
    expect((await inbox('', admin)).items.map(item => item.title)).toEqual(['theirs']);
  });

  it('marks some or all notifications read, and can list only the unread', async () => {
    const first = await notify(editorId, 'first');
    await notify(editorId, 'second');

    const one = await call('POST', '/workspaces/default/notifications/read', { ids: [first] });
    expect(await one.json()).toEqual({ updated: 1 });
    expect((await inbox('?unread_only=true')).items.map(item => item.title)).toEqual(['second']);

    const all = await call('POST', '/workspaces/default/notifications/read', {});
    expect(await all.json()).toEqual({ updated: 1 });
    expect((await inbox()).unread).toBe(0);
  });

  it("does not mark another user's notification read", async () => {
    const adminId = (await db.auth.getUserByUsername('admin'))!.id;
    const theirs = await notify(adminId, 'theirs');
    const response = await call('POST', '/workspaces/default/notifications/read', {
      ids: [theirs]
    });
    expect(await response.json()).toEqual({ updated: 0 });
    expect((await inbox('', admin)).unread).toBe(1);
  });

  it('is refused without signing in', async () => {
    const response = await app.request('/api/workspaces/default/notifications');
    expect(response.status).toBe(401);
  });
});

describe('the language of notifications', () => {
  it('words each one for who reads it, and keeps the stored text of older ones', async () => {
    await db.auth.updateUser(
      editorId,
      { ui_language: 'sv', time_zone: 'Europe/Stockholm', format_locale: 'sv-SE' },
      now
    );
    await notify(editorId, 'Stored in English');
    const id = randomUUID();
    await db.notifications.createNotification({
      id,
      workspace_id: 'default',
      user_id: editorId,
      kind: 'asset.rights_expiring',
      asset_id: null,
      change_request_id: null,
      view_id: null,
      job_run_id: null,
      title: 'Rights to hood.jpg expire in 2 days',
      body: '',
      params: { type: 'asset.rights_expiring', asset: 'hood.jpg', expires: '2026-12-31', days: 2 },
      dedupe_key: id,
      read_at: null,
      created_at: new Date(now.getTime() + 1000)
    });

    const { items } = await inbox();
    expect(items.map(item => item.title)).toEqual([
      'Rättigheterna till hood.jpg går ut om 2 dagar',
      'Stored in English'
    ]);
    expect(items[0]).toMatchObject({
      body: 'Sista användningsdag är 2026-12-31. Därefter levereras resursen inte längre till kanalerna.'
    });
  });
});

describe('notification preferences', () => {
  const path = '/workspaces/default/notification-preferences';
  type Preferences = { events: { event: string; channels: Record<string, boolean> }[] };
  const inApp = async (response: Response) =>
    ((await response.json()) as Preferences).events.find(row => row.event === 'mentions')!.channels[
      'in_app'
    ];

  it('saves the choices of the signed in user only', async () => {
    const updated = await call('PATCH', path, {
      changes: [{ event: 'mentions', channel: 'in_app', enabled: false }]
    });
    expect(updated.status).toBe(200);
    expect(await inApp(updated)).toBe(false);
    expect(await inApp(await call('GET', path))).toBe(false);
    expect(await inApp(await call('GET', path, undefined, admin))).toBe(true);
  });

  describe('with email', () => {
    beforeEach(() => setEmailAvailable(true));
    afterEach(() => setEmailAvailable(false));

    const chosen = async (response: Response) =>
      ((await response.json()) as Preferences).events.find(row => row.event === 'mentions')!
        .channels;

    it('offers the daily digest, off until chosen', async () => {
      expect(await chosen(await call('GET', path))).toMatchObject({
        email: true,
        email_digest: false
      });
    });

    it('replaces email as it happens by the digest, and back', async () => {
      const digest = await call('PATCH', path, {
        changes: [{ event: 'mentions', channel: 'email_digest', enabled: true }]
      });
      expect(await chosen(digest)).toMatchObject({ email: false, email_digest: true });

      const email = await call('PATCH', path, {
        changes: [{ event: 'mentions', channel: 'email', enabled: true }]
      });
      expect(await chosen(email)).toMatchObject({ email: true, email_digest: false });
    });
  });

  it('refuses a channel that is not available', async () => {
    const response = await call('PATCH', path, {
      changes: [{ event: 'mentions', channel: 'pigeon', enabled: true }]
    });
    expect(response.status).toBe(400);
  });
});
