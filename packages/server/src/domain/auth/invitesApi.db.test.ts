import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../app';
import { argon2PasswordHasher } from '../../auth/argon2PasswordHasher';
import { createAuthProvider } from '../../auth/authProviderRegistry';
import { createJwtTokenService } from '../../auth/jwtTokenService';
import { loadServerConfig } from '../../config';
import { createTestDatabase } from '../../db/contract-tests/createTestDatabase';
import type { DatabaseAdapter } from '../../db/database';
import type { EmailMessage } from '../email/emailDelivery';
import { createEmailJobs, createEmailSender } from '../email/emailJobs';
import { createAdminUser } from './createAdminUser';

const config = loadServerConfig({
  JWT_SECRET: 'x'.repeat(32),
  EMAIL_PROVIDER: 'log',
  EMAIL_FROM: 'hyllahq@example.com',
  PUBLIC_APP_URL: 'http://pim.test'
});
const password = 'correct horse';
const newPassword = 'orange-kettle-42';

let db: DatabaseAdapter;
let app: ReturnType<typeof createApp>;
let admin: string;
let outbox: EmailMessage[];

const request = (method: string, path: string, body?: unknown, cookie?: string) =>
  app.request(`/api${path}`, {
    method,
    headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body)
  });

const cookieOf = (response: Response) =>
  response.headers
    .getSetCookie()
    .map(cookie => cookie.split(';')[0])
    .join('; ');

const login = async (username: string, pass: string) => {
  const response = await request('POST', '/auth/login', { username, password: pass });
  return { status: response.status, cookie: cookieOf(response) };
};

/** Does what the job server would: sends everything that is queued. */
const deliver = async () => {
  const sender = createEmailSender(config.email!, {
    name: 'test',
    send: async message => {
      outbox.push(message);
      return { id: 'sent' };
    }
  });
  const jobs = createEmailJobs(db, sender);
  const claimed = await db.jobs.listRuns({ limit: 100, offset: 0 });
  for (const run of claimed.items.reverse()) {
    if (run.status !== 'queued') continue;
    const job = jobs.find(definition => definition.type === run.job_type)!;
    await job.handler({
      runId: run.id,
      payload: job.payloadSchema.parse(run.payload),
      attempt: 1,
      signal: new AbortController().signal,
      workspaceId: null,
      createdBy: null,
      checkpoint: null,
      commitChunk: async () => {}
    });
    // So that it is not sent again
    await db.jobs.cancelQueuedRun(run.id, new Date());
  }
};

const tokenTo = (to: string) => {
  const message = outbox.findLast(sent => sent.to === to && sent.text.includes('#'));
  return /#([\w-]+)/.exec(message!.text)![1]!;
};

const invite = (email: string, extra: object = { roles: ['editor'] }, cookie = admin) =>
  request('POST', '/workspaces/ws/invites', { email, ...extra }, cookie);

beforeEach(async () => {
  outbox = [];
  db = await createTestDatabase();
  await createAdminUser(db, argon2PasswordHasher, {
    username: 'admin',
    password,
    email: 'admin@example.com'
  });
  app = createApp({
    passwordHasher: argon2PasswordHasher,
    db,
    config,
    authProvider: createAuthProvider('local', { db, passwordHasher: argon2PasswordHasher }),
    tokenService: createJwtTokenService(config.jwt)
  });
  admin = (await login('admin', password)).cookie;
  await db.workspaces.createWorkspace({ id: 'ws', name: 'Outdoor', created_at: new Date() });
});

afterEach(async () => {
  vi.useRealTimers();
  await db.core.close();
});

describe('invitations', () => {
  it('lets a new person accept once, becoming a member', async () => {
    const created = await invite('New.Person@example.com');
    expect(created.status).toBe(201);
    expect(await created.json()).toMatchObject({
      email: 'new.person@example.com',
      status: 'pending',
      sent_at: null
    });

    await deliver();
    expect(outbox[0]!.subject).toBe('admin invited you to Outdoor');
    const token = tokenTo('new.person@example.com');
    expect(
      (await (await request('GET', '/workspaces/ws/invites', undefined, admin)).json())[0]
    ).toMatchObject({ sent_at: expect.any(String), send_failed: false });

    expect(await (await request('POST', '/auth/invites/lookup', { token })).json()).toMatchObject({
      status: 'valid',
      workspace_name: 'Outdoor',
      roles: [{ label: 'Editor', limited: false }],
      has_account: false
    });
    // The name must not be in the password
    expect(
      (
        await request('POST', '/auth/invites/accept', {
          token,
          name: 'Sanna Virtanen',
          password: 'virtanen-2026!'
        })
      ).status
    ).toBe(400);

    const accepted = await request('POST', '/auth/invites/accept', {
      token,
      name: 'Sanna Virtanen',
      password: newPassword
    });
    expect(accepted.status).toBe(200);
    const me = await request('GET', '/auth/me', undefined, cookieOf(accepted));
    expect(await me.json()).toMatchObject({ username: 'new.person@example.com', is_admin: false });
    const user = (await db.auth.getUserByEmail('new.person@example.com'))!;
    expect((await db.workspaces.listUserGrants(user.id, 'ws')).map(g => g.role_id)).toEqual([
      'editor'
    ]);
    expect(await (await request('GET', '/workspaces/ws/invites', undefined, admin)).json()).toEqual(
      []
    );
    expect(
      (await request('POST', '/auth/invites/accept', { token, name: 'x', password: newPassword }))
        .status
    ).toBe(404);
  });

  it('answers the same for addresses with and without an account', async () => {
    await request(
      'POST',
      '/users',
      { username: 'jane', email: 'jane@example.com', password: newPassword },
      admin
    );
    const known = await (await invite('jane@example.com')).json();
    const unknown = await (await invite('nobody@example.com')).json();
    expect(Object.keys(known)).toEqual(Object.keys(unknown));
    expect(known.status).toBe(unknown.status);
  });

  it('has someone with an account accept while signed in', async () => {
    await request(
      'POST',
      '/users',
      { username: 'jane', email: 'jane@example.com', password: newPassword },
      admin
    );
    await invite('jane@example.com');
    await deliver();
    const token = tokenTo('jane@example.com');

    expect(
      (await request('POST', '/auth/invites/accept', { token, name: 'J', password: newPassword }))
        .status
    ).toBe(409);
    expect((await request('POST', '/auth/invites/accept-signed-in', { token }, admin)).status).toBe(
      403
    );
    const jane = (await login('jane', newPassword)).cookie;
    const response = await request('POST', '/auth/invites/accept-signed-in', { token }, jane);
    expect(await response.json()).toEqual({ workspace_id: 'ws' });
    // Now a member, who cannot be invited again
    expect((await invite('jane@example.com')).status).toBe(409);
  });

  it('can be declined, revoked and resent', async () => {
    await invite('a@example.com');
    await deliver();
    const declined = tokenTo('a@example.com');
    expect((await request('POST', '/auth/invites/decline', { token: declined })).status).toBe(200);
    const list = async () =>
      (await request('GET', '/workspaces/ws/invites', undefined, admin)).json();
    expect((await list())[0].status).toBe('declined');

    const second = await (await invite('a@example.com')).json();
    expect(await list()).toHaveLength(1);
    expect((await invite('a@example.com')).status).toBe(409);
    await deliver();
    const old = tokenTo('a@example.com');
    await request('POST', `/workspaces/ws/invites/${second.id}/resend`, undefined, admin);
    await deliver();
    const lookup = async (token: string) =>
      (await (await request('POST', '/auth/invites/lookup', { token })).json()).status;
    expect(await lookup(old)).toBe('unavailable');
    expect(await lookup(tokenTo('a@example.com'))).toBe('valid');

    await request('DELETE', `/workspaces/ws/invites/${second.id}`, undefined, admin);
    expect(await lookup(tokenTo('a@example.com'))).toBe('unavailable');
    expect(await list()).toEqual([]);
  });

  it('expires after a week', async () => {
    await invite('a@example.com');
    await deliver();
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 8 * 86_400_000 });
    const response = await request('POST', '/auth/invites/lookup', {
      token: tokenTo('a@example.com')
    });
    expect(await response.json()).toEqual({ status: 'expired' });
  });

  it('refuses unknown roles and limits', async () => {
    expect((await invite('a@example.com', { roles: ['nope'] })).status).toBe(400);
    expect((await invite('a@example.com', { roles: [] })).status).toBe(400);
    expect(
      (
        await invite('a@example.com', {
          scoped_roles: [{ role: 'editor', catalogs: ['missing'] }]
        })
      ).status
    ).toBe(400);
  });

  it('stops working once the inviter may no longer manage members', async () => {
    await request('POST', '/users', { username: 'boss', password: newPassword }, admin);
    const boss = (await db.auth.getUserByUsername('boss'))!;
    await request(
      'PUT',
      `/workspaces/ws/members/${boss.id}`,
      { roles: ['workspace_admin'] },
      admin
    );
    const cookie = (await login('boss', newPassword)).cookie;
    expect((await invite('a@example.com', { roles: ['editor'] }, cookie)).status).toBe(201);
    await deliver();
    // Another manager first, as a workspace must keep one
    const owner = (await db.auth.getUserByUsername('admin'))!;
    await request(
      'PUT',
      `/workspaces/ws/members/${owner.id}`,
      { roles: ['workspace_admin'] },
      admin
    );
    const removed = await request('DELETE', `/workspaces/ws/members/${boss.id}`, undefined, admin);
    expect(removed.status).toBe(200);

    const response = await request('POST', '/auth/invites/lookup', {
      token: tokenTo('a@example.com')
    });
    expect(await response.json()).toEqual({ status: 'unavailable' });
  });
});

describe('preferences', () => {
  const change = (body: unknown, cookie = admin) =>
    request('PATCH', '/auth/me/preferences', body, cookie);

  it('are empty until chosen, and changed one at a time', async () => {
    const me = await (await request('GET', '/auth/me', undefined, admin)).json();
    expect(me).toMatchObject({ ui_language: null, time_zone: null, format_locale: null });

    await change({ time_zone: 'Asia/Tokyo' });
    const changed = await (await change({ ui_language: 'sv' })).json();
    expect(changed).toMatchObject({ ui_language: 'sv', time_zone: 'Asia/Tokyo' });
  });

  it('refuses what cannot be used, and needs a signed in user', async () => {
    expect((await change({ time_zone: 'Mars/Olympus' })).status).toBe(400);
    expect((await change({ ui_language: 'tlh' })).status).toBe(400);
    expect((await change({ format_locale: 'xx-XX' })).status).toBe(400);
    expect((await change({ ui_language: 'sv' }, '')).status).toBe(401);
  });
});

describe('password reset', () => {
  const ask = (email: string) => request('POST', '/auth/password-reset', { email });

  it('gives the same answer for unknown addresses, but sends them nothing', async () => {
    const known = await ask('admin@example.com');
    const unknown = await ask('nobody@example.com');
    expect([known.status, await known.json()]).toEqual([unknown.status, await unknown.json()]);
    await deliver();
    expect(outbox.map(message => message.to)).toEqual(['admin@example.com']);
  });

  it('sets a new password once, ending other sessions', async () => {
    await ask('ADMIN@example.com');
    await deliver();
    const token = tokenTo('admin@example.com');
    expect(await (await request('POST', '/auth/password-reset/lookup', { token })).json()).toEqual({
      status: 'valid',
      email: 'admin@example.com'
    });

    const response = await request('POST', '/auth/password-reset/complete', {
      token,
      password: newPassword
    });
    expect(response.status).toBe(200);
    expect((await login('admin', password)).status).toBe(401);
    expect((await login('admin', newPassword)).status).toBe(200);
    const refresh = await request('POST', '/auth/refresh', undefined, admin);
    expect(refresh.status).toBe(401);
    expect(
      (await request('POST', '/auth/password-reset/complete', { token, password: newPassword }))
        .status
    ).toBe(404);

    await deliver();
    expect(outbox.at(-1)!.subject).toBe('Your HyllaHQ password was changed');
  });

  it('expires after half an hour', async () => {
    await ask('admin@example.com');
    await deliver();
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 31 * 60_000 });
    const response = await request('POST', '/auth/password-reset/complete', {
      token: tokenTo('admin@example.com'),
      password: newPassword
    });
    expect(response.status).toBe(404);
  });

  it('writes the emails in the language and time zone of the recipient', async () => {
    const changed = await request(
      'PATCH',
      '/auth/me/preferences',
      { ui_language: 'sv', time_zone: 'Europe/Stockholm', format_locale: 'sv-SE' },
      admin
    );
    expect(await changed.json()).toMatchObject({
      ui_language: 'sv',
      time_zone: 'Europe/Stockholm',
      format_locale: 'sv-SE'
    });

    await ask('admin@example.com');
    // To someone without an account, in the language of who invites them
    await invite('new.person@example.com');
    await deliver();
    expect(outbox.map(message => message.subject)).toEqual(
      expect.arrayContaining([
        'Återställ ditt lösenord för HyllaHQ',
        'admin har bjudit in dig till Outdoor'
      ])
    );
    expect(outbox[0]!.html).toContain('<main lang="sv">');
  });

  it('stops sending to one address, and then refuses a caller who keeps asking', async () => {
    for (let attempt = 0; attempt < 5; attempt++) {
      expect((await ask('admin@example.com')).status).toBe(200);
    }
    await deliver();
    expect(outbox).toHaveLength(3);
    for (let attempt = 0; attempt < 5; attempt++) await ask(`${attempt}@example.com`);
    expect((await ask('other@example.com')).status).toBe(429);
  });
});
