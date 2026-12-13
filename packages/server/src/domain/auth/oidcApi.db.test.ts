import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../app';
import { argon2PasswordHasher } from '../../auth/argon2PasswordHasher';
import type { RedirectAuthProvider } from '../../auth/authProvider';
import { createJwtTokenService } from '../../auth/jwtTokenService';
import { loadServerConfig } from '../../config';
import { createTestDatabase } from '../../db/contract-tests/createTestDatabase';
import type { DatabaseAdapter } from '../../db/database';
import { createAdminUser } from './createAdminUser';
import { type OidcProfile, resolveOidcUser } from './oidcAccounts';

const config = loadServerConfig({
  JWT_SECRET: 'x'.repeat(32),
  AUTH_MODE: 'oidc',
  OIDC_ISSUER: 'https://idp.example',
  OIDC_CLIENT_ID: 'hylla',
  OIDC_CLIENT_SECRET: 'secret',
  PUBLIC_APP_URL: 'http://localhost'
});

const profile = (overrides: Partial<OidcProfile> = {}): OidcProfile => ({
  issuer: 'https://idp.example',
  subject: 's1',
  email: 'jane@example.com',
  emailVerified: true,
  name: 'Jane Doe',
  ...overrides
});

let db: DatabaseAdapter;
let app: ReturnType<typeof createApp>;
let signingIn: OidcProfile;

/** Stands in for the identity provider: it answers for whoever `signingIn` says. */
const provider = (): RedirectAuthProvider => ({
  kind: 'redirect',
  describe: () => ({ mode: 'oidc', kind: 'redirect' }),
  startLogin: async () => ({
    url: 'https://idp.example/authorize',
    flow: { state: 'state', nonce: 'nonce', codeVerifier: 'verifier' }
  }),
  completeLogin: async (params, flow) => {
    if (params.get('state') !== flow.state) throw new Error('state mismatch');
    return resolveOidcUser(db, signingIn);
  }
});

beforeEach(async () => {
  db = await createTestDatabase();
  signingIn = profile();
  app = createApp({
    db,
    config,
    authProvider: provider(),
    passwordHasher: argon2PasswordHasher,
    tokenService: createJwtTokenService(config.jwt)
  });
});

afterEach(() => db.core.close());

const cookiesFrom = (response: Response) =>
  response.headers
    .getSetCookie()
    .map(cookie => cookie.split(';')[0]!)
    .filter(cookie => !cookie.endsWith('='))
    .join('; ');

const start = (target?: string) =>
  app.request(`/api/auth/oidc/login${target ? `?redirect=${encodeURIComponent(target)}` : ''}`);

const callback = (cookie: string, state = 'state') =>
  app.request(`/api/auth/oidc/callback?code=code&state=${state}`, { headers: { cookie } });

const signIn = async (target?: string) => callback(cookiesFrom(await start(target)));

const me = async (response: Response) =>
  (
    await app.request('/api/auth/me', { headers: { cookie: cookiesFrom(response) } })
  ).json() as Promise<{ username: string; is_admin: boolean }>;

const createAdmin = () =>
  createAdminUser(db, argon2PasswordHasher, {
    username: 'admin',
    password: 'correct horse battery',
    email: 'Jane@example.com'
  });

describe('OIDC sign-in', () => {
  it('tells the login screen to redirect, and refuses passwords', async () => {
    expect(await (await app.request('/api/auth/config')).json()).toEqual({
      mode: 'oidc',
      kind: 'redirect',
      email_enabled: false
    });
    const login = await app.request('/api/auth/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username: 'admin', password: 'correct horse battery' })
    });
    expect(login.status).toBe(403);
  });

  it('sends the person to the identity provider with a cookie only the callback gets', async () => {
    const response = await start();

    expect(response.status).toBe(302);
    expect(response.headers.get('location')).toBe('https://idp.example/authorize');
    const cookie = response.headers.getSetCookie().find(c => c.startsWith('hq_oidc_flow='));
    expect(cookie).toContain('Path=/api/auth/oidc;');
    expect(cookie).toContain('HttpOnly');
    expect(cookie).toContain('SameSite=Lax');
  });

  it('creates a user without access on first sign-in, and finds it again', async () => {
    const response = await signIn('/default/catalog?page=2');

    expect(response.status).toBe(302);
    expect(response.headers.get('location')).toBe('/default/catalog?page=2');
    expect(await me(response)).toMatchObject({ username: 'jane@example.com', is_admin: false });
    const user = (await db.auth.getUserByEmail('jane@example.com'))!;
    expect(user).toMatchObject({ auth_provider: 'oidc', display_name: 'Jane Doe' });
    expect(await db.workspaces.listUserGrants(user.id, 'default')).toEqual([]);

    // The subject identifies them, so a changed address changes nothing
    signingIn = profile({ email: 'other@example.com' });
    await signIn();
    expect(await db.auth.countUsers()).toBe(1);
  });

  it('links to the account with the verified email address', async () => {
    await createAdmin();

    expect(await me(await signIn())).toMatchObject({ username: 'admin', is_admin: true });
    expect(await db.auth.countUsers()).toBe(1);
  });

  const expectRefusal = async (error: string) => {
    const response = await signIn();
    expect(response.headers.get('location')).toBe(`/login?error=${error}`);
    expect(cookiesFrom(response)).toBe('');
    expect((await db.auth.listSecurityEvents()).map(event => event.type)).toContain('login_failed');
  };

  it('does not link by an unverified address', async () => {
    await createAdmin();
    signingIn = profile({ emailVerified: false });

    await expectRefusal('account_exists');
  });

  it('does not store an unverified address', async () => {
    signingIn = profile({ emailVerified: false, preferredUsername: 'jane@example.com' });

    expect(await me(await signIn())).toMatchObject({ username: 's1' });
    expect(await db.auth.getUserByEmail('jane@example.com')).toBeNull();
  });

  it('does not hand an account to another subject with the same address', async () => {
    await signIn();
    signingIn = profile({ subject: 's2' });

    await expectRefusal('account_exists');
  });

  it('gives a taken username a suffix', async () => {
    signingIn = profile({ email: undefined, preferredUsername: 'jane' });
    await signIn();
    signingIn = profile({ subject: 's2', email: undefined, preferredUsername: 'jane' });

    expect(await me(await signIn())).toMatchObject({ username: 'jane-2' });
  });

  it('refuses an inactive user', async () => {
    const admin = (await createAdmin())!;
    await db.auth.updateUser(admin.id, { is_active: false }, new Date());

    await expectRefusal('inactive');
    expect(await db.auth.listUserIdentities(admin.id)).toEqual([]);
  });

  it('refuses a callback without the cookie, or with a forged one', async () => {
    for (const cookie of ['', 'hq_oidc_flow=forged']) {
      const response = await callback(cookie);
      expect(response.headers.get('location')).toBe('/login?error=failed');
    }
    expect(await db.auth.countUsers()).toBe(0);
  });

  it('refuses an answer that does not check out', async () => {
    const response = await callback(cookiesFrom(await start()), 'other');

    expect(response.headers.get('location')).toBe('/login?error=failed');
    expect(await db.auth.countUsers()).toBe(0);
  });

  it('does not redirect out of the app', async () => {
    expect((await signIn('//evil.example')).headers.get('location')).toBe('/');
  });
});
