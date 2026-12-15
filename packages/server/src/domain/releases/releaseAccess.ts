import { type Access, authorize, narrowToOwner } from '@hyllahq/api-types/permissions';
import { ORPCError } from '@orpc/server';
import type { DatabaseAdapter } from '../../db/database';
import { PermanentJobError } from '../jobs/jobRetry';
import { capabilitiesOf, scopeOf, toAccess } from '../workspace/access';
import type { ReleaseRequest } from './db/releasesDatabase';

export const canReadReleases = (access: Access) => authorize(access, 'data.view');

export const requireReleaseAccess = (access: Access) => {
  if (!canReadReleases(access)) {
    throw new ORPCError('FORBIDDEN', { message: 'Releases require workspace-wide record access' });
  }
};

export const captureAccess = async (db: DatabaseAdapter, request: ReleaseRequest, at: Date) => {
  const { workspace_id, created_by, token_id } = request;
  const user = await db.auth.getUser(created_by);
  const denied = () => new PermanentJobError('The release creator no longer has publishing access');
  if (!user?.is_active) throw denied();

  const owned = toAccess(user, await db.workspaces.listUserGrants(created_by, workspace_id));
  let access = owned;
  if (token_id !== null) {
    const token = await db.apiTokens.getToken(token_id);
    if (
      !token ||
      token.user_id !== created_by ||
      token.workspace_id !== workspace_id ||
      token.revoked_at !== null ||
      (token.expires_at !== null && token.expires_at <= at)
    ) {
      throw denied();
    }
    access = narrowToOwner(
      { capabilities: capabilitiesOf(token.capabilities), ...scopeOf(token) },
      owned
    );
  }
  if (!canReadReleases(access) || !authorize(access, 'schema.edit')) throw denied();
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
