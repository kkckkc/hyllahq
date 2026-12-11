import { ORPCError } from '@orpc/server';
import type { DatabaseAdapter } from '../db/database';
import { DatabaseError } from '../db/databaseError';

export const found = <T>(value: T | null, message: string): T => {
  if (value === null) throw new ORPCError('NOT_FOUND', { message });
  return value;
};

export const requireWorkspace = async (db: DatabaseAdapter, id: string) => {
  found(await db.workspaces.getWorkspace(id), 'Workspace not found');
};

/** A code that is already taken is the caller's conflict, not a server error. */
export const orConflict = async <T>(promise: Promise<T>, what: string): Promise<T> => {
  try {
    return await promise;
  } catch (error) {
    if (error instanceof DatabaseError && error.code === 'unique') {
      throw new ORPCError('CONFLICT', {
        message: `${what} code is already in use`
      });
    }
    throw error;
  }
};
