import { randomUUID } from 'node:crypto';
import { passwordProblem, unmetPasswordRules } from '@hyllahq/api-types/passwordPolicy';
import type { PasswordHasher } from '../../auth/passwordHasher';
import type { DatabaseAdapter } from '../../db/database';

export type AdminInput = { username: string; password: string; email?: string | undefined };

/** Throws when the user cannot be created with this name and password; returns the name to store. */
export const checkAdminInput = (input: AdminInput) => {
  const username = input.username.trim();
  if (!username) throw new Error('Username is required');

  const unmet = unmetPasswordRules(input.password, [username, input.email]);
  if (unmet.length > 0) throw new Error(passwordProblem(unmet));
  return username;
};

/** Creates the first user. Returns null, changing nothing, if any user already exists. */
export const createAdminUser = async (
  db: DatabaseAdapter,
  passwordHasher: PasswordHasher,
  input: AdminInput
) => {
  if ((await db.auth.countUsers()) > 0) return null;

  const username = checkAdminInput(input);
  const now = new Date();
  return db.auth.createUser({
    id: randomUUID(),
    username,
    email: input.email?.trim() || null,
    display_name: username,
    auth_provider: 'local',
    password_hash: await passwordHasher.hash(input.password),
    is_active: true,
    is_admin: true,
    created_at: now,
    updated_at: now
  });
};
