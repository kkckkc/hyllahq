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

/**
 * How users prove who they are. Session handling (tokens, cookies) is shared by all providers.
 * Redirect-based providers such as OIDC become further members of this union, told apart by `kind`.
 */
export type AuthProvider = PasswordAuthProvider;
