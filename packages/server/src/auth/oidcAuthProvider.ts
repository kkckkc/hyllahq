import * as client from 'openid-client';
import type { OidcConfig } from '../config';
import type { DatabaseAdapter } from '../db/database';
import { resolveOidcUser } from '../domain/auth/oidcAccounts';
import type { RedirectAuthProvider } from './authProvider';

const text = (claim: unknown) => (typeof claim === 'string' && claim !== '' ? claim : undefined);

/** OpenID Connect: authorization code flow with PKCE, state and nonce. */
export const createOidcAuthProvider = (
  db: DatabaseAdapter,
  config: OidcConfig
): RedirectAuthProvider => {
  const redirectUri = `${config.publicAppUrl}/api/auth/oidc/callback`;
  let discovered: Promise<client.Configuration> | undefined;

  // On first use, so that the server starts while the identity provider is down
  const discover = () => {
    discovered ??= client
      .discovery(
        new URL(config.issuer),
        config.clientId,
        undefined,
        client.ClientSecretBasic(config.clientSecret),
        // Plain http is only accepted outside production, which the configuration checks
        config.issuer.startsWith('http:') ? { execute: [client.allowInsecureRequests] } : undefined
      )
      .catch(error => {
        discovered = undefined;
        throw error;
      });
    return discovered;
  };

  return {
    kind: 'redirect',

    describe: () => ({ mode: 'oidc', kind: 'redirect', provider_name: config.providerName }),

    startLogin: async () => {
      const server = await discover();
      const flow = {
        state: client.randomState(),
        nonce: client.randomNonce(),
        codeVerifier: client.randomPKCECodeVerifier()
      };
      const url = client.buildAuthorizationUrl(server, {
        redirect_uri: redirectUri,
        scope: config.scopes,
        state: flow.state,
        nonce: flow.nonce,
        code_challenge: await client.calculatePKCECodeChallenge(flow.codeVerifier),
        code_challenge_method: 'S256'
      });
      return { url: url.href, flow };
    },

    completeLogin: async (callbackParams, flow) => {
      const server = await discover();
      const callbackUrl = new URL(redirectUri);
      callbackUrl.search = callbackParams.toString();

      const tokens = await client.authorizationCodeGrant(server, callbackUrl, {
        pkceCodeVerifier: flow.codeVerifier,
        expectedState: flow.state,
        expectedNonce: flow.nonce,
        idTokenExpected: true
      });
      const idToken = tokens.claims()!;
      // Some providers only tell who the person is at the userinfo endpoint
      const claims =
        idToken['email'] === undefined && server.serverMetadata().userinfo_endpoint
          ? {
              ...idToken,
              ...(await client.fetchUserInfo(server, tokens.access_token, idToken.sub))
            }
          : idToken;

      return resolveOidcUser(db, {
        issuer: idToken.iss,
        subject: idToken.sub,
        email: text(claims['email']),
        emailVerified: config.trustEmail || claims['email_verified'] === true,
        name: text(claims['name']),
        preferredUsername: text(claims['preferred_username'])
      });
    }
  };
};
