import argon2 from 'argon2';
import type { PasswordHasher } from './passwordHasher';

export type Argon2Cost = { memoryCost: number; timeCost: number; parallelism: number };

export const createArgon2PasswordHasher = (cost: Argon2Cost): PasswordHasher => ({
  dummyHash:
    '$argon2id$v=19$m=65536,t=3,p=4$Px/0E4/Uidg2/8aJ6c08zA$bYyBAz45tuMYV2oXsOeQzlXH1WMNAApkAxtr8wR9pJo',

  hash: password => argon2.hash(password, { type: argon2.argon2id, ...cost }),

  verify: async (hash, password) => {
    try {
      return await argon2.verify(hash, password);
    } catch {
      return false;
    }
  }
});

export const argon2PasswordHasher = createArgon2PasswordHasher({
  memoryCost: 65536,
  timeCost: 3,
  parallelism: 4
});
