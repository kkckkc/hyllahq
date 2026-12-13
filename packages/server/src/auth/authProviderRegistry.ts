import type { DatabaseAdapter } from '../db/database';
import type { ServerConfig } from '../config';
import type { AuthProvider } from './authProvider';
import { createLocalAuthProvider } from './localAuthProvider';
import { createOidcAuthProvider } from './oidcAuthProvider';
import type { PasswordHasher } from './passwordHasher';

type AuthProviderDependencies = {
  db: DatabaseAdapter;
  passwordHasher: PasswordHasher;
  oidc?: ServerConfig['oidc'];
};

const providers: Record<
  ServerConfig['authMode'],
  (deps: AuthProviderDependencies) => AuthProvider
> = {
  local: deps => createLocalAuthProvider(deps.db.auth, deps.passwordHasher),
  // The configuration has the OIDC settings whenever the mode is `oidc`
  oidc: deps => createOidcAuthProvider(deps.db, deps.oidc!)
};

export const createAuthProvider = (
  mode: ServerConfig['authMode'],
  deps: AuthProviderDependencies
) => providers[mode](deps);
