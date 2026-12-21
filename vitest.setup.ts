import { vi } from 'vitest';
import { configureLogger } from './packages/server/src/utils/logger';

configureLogger({ level: 'silent' });

// The production argon2 settings are slow on purpose; tests hash with the cheapest ones instead.
// Verifying reads the settings from the hash, so production hashes still verify.
vi.mock('./packages/server/src/auth/argon2PasswordHasher', async importOriginal => {
  const original =
    await importOriginal<typeof import('./packages/server/src/auth/argon2PasswordHasher')>();
  return {
    ...original,
    argon2PasswordHasher: original.createArgon2PasswordHasher({
      memoryCost: 1024,
      timeCost: 1,
      parallelism: 1
    })
  };
});
