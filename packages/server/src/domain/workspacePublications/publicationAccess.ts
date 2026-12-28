import { type Access, authorize } from '@hyllahq/api-types/permissions';
import { ORPCError } from '@orpc/server';
import type { DatabaseAdapter } from '../../db/database';
import type { AuthenticatedEvent } from '../../middleware/auth';
import { PermanentJobError } from '../jobs/jobRetry';
import { currentAccess } from '../workspace/currentAccess';

/** Publishing reads, and receiving writes, whatever the records hold, so neither can be partial. */
export const mayPublish = (access: Access) =>
  authorize(access, 'schema.edit') && authorize(access, 'data.view');
export const mayReceive = (access: Access) =>
  authorize(access, 'schema.edit') && authorize(access, 'data.edit');

/** What the owner of something that runs by itself may do now; null when it no longer is enough. */
export const publisherAccess = async (db: DatabaseAdapter, workspaceId: string, userId: string) => {
  const access = await currentAccess(db, { workspaceId, userId, tokenId: null }, new Date());
  return access !== null && mayPublish(access) ? access : null;
};

export const requirePublisher = (access: Access) => {
  if (!mayPublish(access)) {
    throw new ORPCError('FORBIDDEN', {
      message: 'Publishing to a workspace requires workspace-wide record access'
    });
  }
};

export const requireReceiver = (access: Access) => {
  if (!mayReceive(access)) {
    throw new ORPCError('FORBIDDEN', {
      message: 'Receiving from a workspace requires workspace-wide editing access'
    });
  }
};

/** The user a job runs as and what they may do now, refused when that no longer is enough. */
export const jobCaller = async (
  db: DatabaseAdapter,
  caller: { workspaceId: string; userId: string; tokenId: string | null },
  allowed: (access: Access) => boolean
) => {
  const access = await currentAccess(db, caller, new Date());
  const user = await db.auth.getUser(caller.userId);
  if (access === null || user === null || !allowed(access)) {
    throw new PermanentJobError('The user the version runs as no longer has the access it takes');
  }
  return { user, access };
};

/** The caller as the procedures of the API take it, for a job that calls them. */
export const asCaller = ({ user, access }: Awaited<ReturnType<typeof jobCaller>>) =>
  ({ context: { user, access } }) as AuthenticatedEvent;
