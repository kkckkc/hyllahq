import { type Access, authorize } from '@hyllahq/api-types/permissions';
import { ORPCError } from '@orpc/server';
import type { DatabaseAdapter } from '../../db/database';
import { PermanentJobError } from '../jobs/jobRetry';
import { currentAccess } from '../workspace/currentAccess';
import type { ReleaseRequest } from './db/releasesDatabase';

export const canReadReleases = (access: Access) => authorize(access, 'data.view');

export const requireReleaseAccess = (access: Access) => {
  if (!canReadReleases(access)) {
    throw new ORPCError('FORBIDDEN', { message: 'Releases require workspace-wide record access' });
  }
};

export const captureAccess = async (db: DatabaseAdapter, request: ReleaseRequest, at: Date) => {
  const access = await currentAccess(
    db,
    {
      workspaceId: request.workspace_id,
      userId: request.created_by,
      tokenId: request.token_id
    },
    at
  );
  if (access === null || !canReadReleases(access) || !authorize(access, 'schema.edit')) {
    throw new PermanentJobError('The release creator no longer has publishing access');
  }
  return access;
};

export const mayApproveRelease = async (
  db: DatabaseAdapter,
  workspace: string,
  userId: string,
  role: string
) => {
  const user = await db.auth.getUser(userId);
  if (!user?.is_active) return false;
  const grants = await db.workspaces.listUserGrants(userId, workspace);
  return grants.some(
    grant =>
      grant.role_id === role &&
      grant.capabilities.includes('data.view') &&
      grant.capabilities.includes('data.approve') &&
      !grant.catalogs.length &&
      !grant.locales.length &&
      !grant.attribute_groups.length
  );
};
