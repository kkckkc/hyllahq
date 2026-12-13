import { createHash, generateKeyPairSync } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import jwt from 'jsonwebtoken';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { OidcConfig } from '../config';
import { createTestDatabase } from '../db/contract-tests/createTestDatabase';
import type { DatabaseAdapter } from '../db/database';
import type { LoginFlow } from './authProvider';
import { createOidcAuthProvider } from './oidcAuthProvider';

const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });

let server: Server;
let issuer: string;
let db: DatabaseAdapter;
/** What the next ID token says, on top of the standard claims. */
let claims: Record<string, unknown>;
let userInfo: Record<string, unknown> | undefined;
/** The PKCE challenge of the last authorization request, which the code exchange must answer. */
let challenge: string;

const readBody = async (request: AsyncIterable<Buffer>) => {
  let body = '';
  for await (const chunk of request) body += chunk;
  return new URLSearchParams(body);
};

/** An identity provider with just discovery, the code exchange and userinfo. */
beforeAll(async () => {
  server = createServer(async (request, response) => {
    const json = (body: unknown, status = 200) => {
      response.writeHead(status, { 'content-type': 'application/json' });
      response.end(JSON.stringify(body));
    };
    if (request.url === '/.well-known/openid-configuration') {
      return json({
        issuer,
        authorization_endpoint: `${issuer}/authorize`,
        token_endpoint: `${issuer}/token`,
        jwks_uri: `${issuer}/keys`,
        ...(userInfo ? { userinfo_endpoint: `${issuer}/userinfo` } : {})
      });
    }
    if (request.url === '/userinfo') return json(userInfo);

    const form = await readBody(request);
    const verified =
      createHash('sha256')
        .update(form.get('code_verifier') ?? '')
        .digest('base64url') === challenge;
    const authenticated =
      request.headers.authorization === `Basic ${Buffer.from('hylla:secret').toString('base64')}`;
    if (!verified || !authenticated) return json({ error: 'invalid_grant' }, 400);
    return json({
      access_token: 'access',
      token_type: 'Bearer',
      id_token: jwt.sign({ sub: 's1', ...claims }, privateKey, {
        algorithm: 'RS256',
        issuer,
        audience: 'hylla',
        expiresIn: 60
      })
    });
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  issuer = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(() => {
  server.close();
});

beforeEach(async () => {
  db = await createTestDatabase();
  claims = {};
  userInfo = undefined;
});

afterEach(() => db.core.close());

const createProvider = (overrides: Partial<OidcConfig> = {}) =>
  createOidcAuthProvider(db, {
    issuer,
    clientId: 'hylla',
    clientSecret: 'secret',
    scopes: 'openid profile email',
    providerName: 'Test IdP',
    trustEmail: false,
    publicAppUrl: 'http://app.example',
    ...overrides
  });

/** Sends the person to the provider and back. */
const signIn = async (
  provider = createProvider(),
  answer: (flow: LoginFlow) => { state?: string; nonce?: string; verifier?: string } = () => ({})
) => {
  const { url, flow } = await provider.startLogin();
  const sent = new URL(url).searchParams;
  challenge = sent.get('code_challenge')!;
  const { state = flow.state, nonce = flow.nonce, verifier = flow.codeVerifier } = answer(flow);
  claims = { ...claims, nonce };
  return provider.completeLogin(new URLSearchParams({ code: 'code', state }), {
    ...flow,
    codeVerifier: verifier
  });
};

const verifiedJane = { email: 'jane@example.com', email_verified: true, name: 'Jane Doe' };

describe('OIDC auth provider', () => {
  it('asks for a code with PKCE, state and nonce', async () => {
    const { url, flow } = await createProvider().startLogin();

    const { origin, pathname, searchParams } = new URL(url);
    expect(`${origin}${pathname}`).toBe(`${issuer}/authorize`);
    expect(Object.fromEntries(searchParams)).toEqual({
      client_id: 'hylla',
      response_type: 'code',
      redirect_uri: 'http://app.example/api/auth/oidc/callback',
      scope: 'openid profile email',
      state: flow.state,
      nonce: flow.nonce,
      code_challenge: createHash('sha256').update(flow.codeVerifier).digest('base64url'),
      code_challenge_method: 'S256'
    });
  });

  it('signs in whoever the ID token names', async () => {
    claims = verifiedJane;

    expect(await signIn()).toMatchObject({
      status: 'ok',
      user: { email: 'jane@example.com', display_name: 'Jane Doe' }
    });
  });

  it('asks the userinfo endpoint when the ID token has no address', async () => {
    userInfo = { sub: 's1', ...verifiedJane };

    expect(await signIn()).toMatchObject({ user: { email: 'jane@example.com' } });
  });

  it('only takes an unverified address when told to trust the provider', async () => {
    claims = { email: 'jane@example.com' };
    expect(await signIn()).toMatchObject({ user: { email: null } });

    await db.core.close();
    db = await createTestDatabase();
    expect(await signIn(createProvider({ trustEmail: true }))).toMatchObject({
      user: { email: 'jane@example.com' }
    });
  });

  it.each(['state', 'nonce', 'verifier'] as const)('rejects a wrong %s', async name => {
    await expect(signIn(createProvider(), () => ({ [name]: 'x'.repeat(43) }))).rejects.toThrow();
    expect(await db.auth.countUsers()).toBe(0);
  });

  it('tries discovery again after it failed', async () => {
    const provider = createProvider();
    const running = issuer;
    issuer = 'http://wrong.invalid';

    await expect(provider.startLogin()).rejects.toThrow();
    issuer = running;
    await expect(provider.startLogin()).resolves.toMatchObject({
      url: expect.stringContaining(`${running}/authorize`)
    });
  });
});
