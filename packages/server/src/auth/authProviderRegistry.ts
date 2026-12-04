import type { DatabaseAdapter } from '../db/database';
import type { ServerConfig } from '../config';
import type { AuthProvider } from './authProvider';
import { createLocalAuthProvider } from './localAuthProvider';
import type { PasswordHasher } from './passwordHasher';

type AuthProviderDependencies = {
  db: DatabaseAdapter;
  passwordHasher: PasswordHasher;
};

const providers: Record<
  ServerConfig['authMode'],
  (deps: AuthProviderDependencies) => AuthProvider
> = {
  local: deps => createLocalAuthProvider(deps.db.auth, deps.passwordHasher)
};

export const createAuthProvider = (
  mode: ServerConfig['authMode'],
  deps: AuthProviderDependencies
) => providers[mode](deps);
