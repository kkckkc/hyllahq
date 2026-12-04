import type { AuthDatabase } from '../domain/auth/db/authDatabase';
import type { PasswordAuthProvider } from './authProvider';
import type { PasswordHasher } from './passwordHasher';

export const createLocalAuthProvider = (
  db: AuthDatabase,
  passwordHasher: PasswordHasher
): PasswordAuthProvider => {
  const findUser = async (username: string) =>
    (await db.getUserByUsername(username)) ??
    (username.includes('@') ? await db.getUserByEmail(username) : null);

  return {
    kind: 'password',

    describe: () => ({ mode: 'local', kind: 'password' }),

    accountKey: async username => {
      const user = await findUser(username);
      return user
        ? { key: `user:${user.id}`, userId: user.id }
        : { key: `name:${username.toLowerCase()}`, userId: null };
    },

    authenticate: async ({ username, password }) => {
      const user = await findUser(username);

      // Always verify against some hash, so timing does not reveal whether the user exists
      const hash = user?.auth_provider === 'local' ? user.password_hash : null;
      const matches = await passwordHasher.verify(hash ?? passwordHasher.dummyHash, password);

      if (!user || !hash || !matches) return { status: 'invalid' };
      if (!user.is_active) return { status: 'inactive' };
      return { status: 'ok', user };
    }
  };
};
