import { type Access, narrowToOwner } from '@hyllahq/api-types/permissions';
import type { DatabaseAdapter } from '../../db/database';
import { withProposals } from '../changePolicy/changePolicyService';
import { capabilitiesOf, scopeOf, toAccess } from './access';

/**
 * What the user, or the API token they used, may do in the workspace at a moment after they asked
 * for something. Null when the user is no longer active or the token no longer works.
 */
export const currentAccess = async (
  db: DatabaseAdapter,
  { workspaceId, userId, tokenId }: { workspaceId: string; userId: string; tokenId: string | null },
  at: Date
): Promise<Access | null> => {
  const user = await db.auth.getUser(userId);
  if (!user?.is_active) return null;
  const grants = await db.workspaces.listUserGrants(userId, workspaceId);
  const owned = await withProposals(db, workspaceId, userId, grants, toAccess(user, grants));
  if (tokenId === null) return owned;
  const token = await db.apiTokens.getToken(tokenId);
  if (
    !token ||
    token.user_id !== userId ||
    token.workspace_id !== workspaceId ||
    token.revoked_at !== null ||
    (token.expires_at !== null && token.expires_at <= at)
  ) {
    return null;
  }
  return narrowToOwner(
    { capabilities: capabilitiesOf(token.capabilities), ...scopeOf(token) },
    owned
  );
};
