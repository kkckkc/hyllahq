import { randomUUID } from 'node:crypto';
import type { ApiToken } from '@hyllahq/api-types/apiTokensContract';
import {
  capabilityProblem,
  type Grant,
  scopeProblem,
  beyondOwner,
  narrowToOwner
} from '@hyllahq/api-types/permissions';
import { ORPCError } from '@orpc/server';
import type { DatabaseAdapter } from '../../db/database';
import type { UserDbResult } from '../auth/db/authDatabase';
import { capabilitiesOf, scopeOf, toAccess } from '../workspace/access';
import { unknownLimit } from '../workspace/grantLimits';
import { generateApiToken } from './apiTokens';
import type { ApiTokenDb } from './db/apiTokensDatabase';

export type ApiTokenRequest = {
  name: string;
  capabilities: string[];
  catalogs: string[];
  locales: string[];
  attribute_groups: string[];
  /** ISO 8601, or null for a token that does not expire */
  expires_at: string | null;
};

const badRequest = (message: string) => new ORPCError('BAD_REQUEST', { message });

export const toApiToken = (token: ApiTokenDb): ApiToken => ({
  id: token.id,
  name: token.name,
  workspace: token.workspace_id,
  capabilities: capabilitiesOf(token.capabilities),
  catalogs: token.catalogs,
  locales: token.locales,
  attribute_groups: token.attribute_groups,
  prefix: token.prefix,
  created_at: token.created_at.toISOString(),
  expires_at: token.expires_at?.toISOString() ?? null,
  last_used_at: token.last_used_at?.toISOString() ?? null,
  last_used_ip: token.last_used_ip,
  revoked_at: token.revoked_at?.toISOString() ?? null
});

/**
 * Checks a token request and stores the token for its owner: a user for their own tokens, or a
 * service account for one an administrator issues. The owner must hold all of it now, since a
 * token never gets more than its owner has. Returns the token and its secret, which is not kept.
 */
export const issueApiToken = async (
  db: DatabaseAdapter,
  {
    owner,
    workspace,
    request,
    createdBy
  }: {
    owner: UserDbResult;
    workspace: string;
    request: ApiTokenRequest;
    createdBy: string;
  }
) => {
  const capabilities = capabilitiesOf([...new Set(request.capabilities)]);
  const catalogs = [...new Set(request.catalogs)];
  const locales = [...new Set(request.locales)];
  const attributeGroups = [...new Set(request.attribute_groups)];
  const problem =
    capabilityProblem(capabilities) ??
    (catalogs.length > 0 || locales.length > 0 || attributeGroups.length > 0
      ? scopeProblem(capabilities)
      : null);
  if (problem !== null) throw badRequest(problem);
  const unknown = await unknownLimit(db, workspace, {
    catalogs,
    locales,
    attribute_groups: attributeGroups
  });
  if (unknown !== null) throw badRequest(unknown);

  const expiresAt = request.expires_at === null ? null : new Date(request.expires_at);
  const now = new Date();
  if (expiresAt !== null && expiresAt <= now) throw badRequest('Expiry must be in the future');

  const requested: Grant = {
    capabilities,
    ...scopeOf({ catalogs, locales, attribute_groups: attributeGroups })
  };
  const owned = toAccess(owner, await db.workspaces.listUserGrants(owner.id, workspace));
  const excess = beyondOwner(requested, narrowToOwner(requested, owned));
  if (excess.length > 0) {
    throw new ORPCError('FORBIDDEN', {
      message:
        owner.id === createdBy
          ? `You do not have access to give a token: ${excess.join(', ')}`
          : `The account does not have access to give a token: ${excess.join(', ')}`
    });
  }

  const secret = generateApiToken();
  const token: ApiTokenDb = {
    id: randomUUID(),
    user_id: owner.id,
    workspace_id: workspace,
    name: request.name,
    token_hash: secret.hash,
    prefix: secret.prefix,
    capabilities,
    catalogs,
    locales,
    attribute_groups: attributeGroups,
    created_at: now,
    expires_at: expiresAt,
    last_used_at: null,
    last_used_ip: null,
    revoked_at: null,
    created_by: createdBy
  };
  await db.apiTokens.createToken(token);
  return { token, secret: secret.secret };
};
