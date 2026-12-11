import { describe, expect, it, vi } from 'vitest';
import type { AuthDatabase, UserDbResult } from '../domain/auth/db/authDatabase';
import { createLocalAuthProvider } from './localAuthProvider';
import type { PasswordHasher } from './passwordHasher';

const hasher: PasswordHasher = {
  dummyHash: 'dummy',
  hash: async password => password,
  verify: vi.fn(async (hash, password) => hash === password)
};

const providerFor = (user: Partial<UserDbResult> | null) =>
  createLocalAuthProvider(
    {
      getUserByUsername: async () => user as UserDbResult | null,
      getUserByEmail: async () => null
    } as Partial<AuthDatabase> as AuthDatabase,
    hasher
  );

const local = {
  auth_provider: 'local',
  password_hash: 'secret',
  is_active: true
};
const attempt = { username: 'jane', password: 'secret' };

describe('local auth provider', () => {
  it('authenticates a matching password', async () => {
    expect((await providerFor(local).authenticate(attempt)).status).toBe('ok');
  });

  it('reports inactive accounts only when the password is right', async () => {
    const provider = providerFor({ ...local, is_active: false });

    expect((await provider.authenticate(attempt)).status).toBe('inactive');
    expect((await provider.authenticate({ ...attempt, password: 'no' })).status).toBe('invalid');
  });

  it('rejects users belonging to another provider', async () => {
    const provider = providerFor({ ...local, auth_provider: 'oidc' });

    expect((await provider.authenticate(attempt)).status).toBe('invalid');
  });

  it('verifies a dummy hash for unknown users', async () => {
    expect((await providerFor(null).authenticate(attempt)).status).toBe('invalid');
    expect(hasher.verify).toHaveBeenLastCalledWith('dummy', 'secret');
  });
});
