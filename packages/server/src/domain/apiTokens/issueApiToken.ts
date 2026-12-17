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
import { recordSecurityEvent } from '../auth/securityEvents';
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
  propose_only: boolean;
  /** ISO 8601, or null for a token that does not expire */
  expires_at: string | null;
};

const badRequest = (message: string) => new ORPCError('BAD_REQUEST', { message });

const PROPOSING_CAPABILITIES = new Set(['workspace.view', 'data.view', 'data.edit']);

/** Proposing takes the right to edit, and nothing beyond that right makes sense for it. */
const proposeOnlyProblem = (capabilities: readonly string[]) => {
  if (!capabilities.includes('data.edit')) {
    return 'A token that proposes changes needs the right to edit records';
  }
  if (capabilities.some(capability => !PROPOSING_CAPABILITIES.has(capability))) {
    return 'A token that only proposes changes can only view and edit records';
  }
  return null;
};

export const toApiToken = (token: ApiTokenDb): ApiToken => ({
  id: token.id,
  name: token.name,
  workspace: token.workspace_id,
  capabilities: capabilitiesOf(token.capabilities),
  catalogs: token.catalogs,
  locales: token.locales,
  attribute_groups: token.attribute_groups,
  propose_only: token.propose_only,
  prefix: token.prefix,
  created_at: token.created_at.toISOString(),
  expires_at: token.expires_at?.toISOString() ?? null,
  last_used_at: token.last_used_at?.toISOString() ?? null,
  last_used_ip: token.last_used_ip,
  revoked_at: token.revoked_at?.toISOString() ?? null
});

/**
 * Validates a token request against its owner's access, then stores the token and its creation
 * event together. Returns the token and its one-time secret after the transaction commits.
 */
export const issueApiToken = async (
  db: DatabaseAdapter,
  {
    owner,
    workspace,
    request,
    createdBy,
    clientIp
  }: {
    owner: UserDbResult;
    workspace: string;
    request: ApiTokenRequest;
    createdBy: string;
    clientIp: string | null;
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
      : null) ??
    (request.propose_only ? proposeOnlyProblem(capabilities) : null);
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
    propose_only: request.propose_only,
    created_at: now,
    expires_at: expiresAt,
    last_used_at: null,
    last_used_ip: null,
    revoked_at: null,
    created_by: createdBy
  };
  await db.core.transaction(async tx => {
    await tx.apiTokens.createToken(token);
    await recordSecurityEvent(tx, {
      workspaceId: token.workspace_id,
      type: 'api_token_created',
      username: owner.username,
      user_id: owner.id,
      client_ip: clientIp
    });
  });
  return { token, secret: secret.secret };
};
