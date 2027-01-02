import type { DatabaseAdapter } from '../../db/database';

/** The names of the users, by id. */
export const userNames = async (db: DatabaseAdapter, ids: readonly (string | null)[]) => {
  const names = new Map<string, string>();
  for (const id of new Set(ids)) {
    if (id === null) continue;
    const user = await db.auth.getUser(id);
    if (user) names.set(id, user.display_name ?? user.username);
  }
  return names;
};
