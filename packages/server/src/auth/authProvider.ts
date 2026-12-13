import type { AuthConfig } from '@hyllahq/api-types/authContract';
import type { UserDbResult } from '../domain/auth/db/authDatabase';

export type AuthenticationResult =
  | { status: 'ok'; user: UserDbResult }
  | { status: 'invalid' }
  | { status: 'inactive' };

export type PasswordCredentials = { username: string; password: string };

export type PasswordAuthProvider = {
  kind: 'password';
  describe(): Omit<AuthConfig, 'email_enabled'>;
  /** Identifies the account a login is aimed at, whether or not it exists. */
  accountKey(username: string): Promise<{ key: string; userId: string | null }>;
  authenticate(credentials: PasswordCredentials): Promise<AuthenticationResult>;
};

/** What has to survive the trip to the identity provider and back, in the person's browser. */
export type LoginFlow = { state: string; nonce: string; codeVerifier: string };

export type RedirectAuthenticationResult =
  | { status: 'ok'; user: UserDbResult }
  /** `username` identifies who tried, for the security log. */
  | { status: 'inactive' | 'account_exists'; username: string };

export type RedirectAuthProvider = {
  kind: 'redirect';
  describe(): Omit<AuthConfig, 'email_enabled'>;
  /** The address to send the person to, and what is needed when they come back. */
  startLogin(): Promise<{ url: string; flow: LoginFlow }>;
  /** Rejects if the answer of the identity provider does not check out. */
  completeLogin(
    callbackParams: URLSearchParams,
    flow: LoginFlow
  ): Promise<RedirectAuthenticationResult>;
};

/**
 * How users prove who they are, told apart by `kind`. Session handling (tokens, cookies) is shared
 * by all providers.
 */
export type AuthProvider = PasswordAuthProvider | RedirectAuthProvider;
