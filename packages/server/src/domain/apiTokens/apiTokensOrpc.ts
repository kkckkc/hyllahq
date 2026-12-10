import { randomUUID } from 'node:crypto';
import { type ApiToken, apiTokensContract } from '@hyllahq/api-types/apiTokensContract';
import {
  capabilityProblem,
  type Capability,
  type Grant,
  scopeProblem
} from '@hyllahq/api-types/permissions';
import { implement, ORPCError } from '@orpc/server';
import type { AppDependencies } from '../../app';
import type { AuthenticatedEvent } from '../../middleware/auth';
import { enforceAccess } from '../../utils/access';
import { createClientIpResolver } from '../../utils/clientIp';
import { createOrpcHandler } from '../../utils/orpcHandler';
import { found, requireWorkspace } from '../../utils/orpcHelpers';
import { recordSecurityEvent } from '../auth/securityEvents';
import { capabilitiesOf, toAccess } from '../workspace/access';
import { generateApiToken, narrowToOwner } from './apiTokens';
import type { ApiTokenDb } from './db/apiTokensDatabase';

type Context = AppDependencies & {
  event: AuthenticatedEvent;
  resolveClientIp: ReturnType<typeof createClientIpResolver>;
};

const base = implement(apiTokensContract).$context<Context>().use(enforceAccess);

const badRequest = (message: string) => new ORPCError('BAD_REQUEST', { message });

const toApiToken = (token: ApiTokenDb): ApiToken => ({
  id: token.id,
  name: token.name,
  workspace: token.workspace_id,
  capabilities: capabilitiesOf(token.capabilities),
  catalogs: token.catalogs,
  prefix: token.prefix,
  created_at: token.created_at.toISOString(),
  expires_at: token.expires_at?.toISOString() ?? null,
  last_used_at: token.last_used_at?.toISOString() ?? null,
  last_used_ip: token.last_used_ip,
  revoked_at: token.revoked_at?.toISOString() ?? null
});

/** The capabilities the token asks for that its owner would not give it. */
const beyondOwner = (requested: Grant, owned: ReturnType<typeof narrowToOwner>) =>
  requested.capabilities.filter((capability: Capability) => {
    const holding = owned.grants.filter(grant => grant.capabilities.includes(capability));
    const wanted = requested.scope?.catalogs;
    if (wanted === undefined) return !holding.some(grant => grant.scope === undefined);
    if (holding.some(grant => grant.scope === undefined)) return false;
    const reach = new Set(holding.flatMap(grant => grant.scope?.catalogs ?? []));
    return !wanted.every(catalog => reach.has(catalog));
  });

const router = base.router({
  apiTokens: {
    list: base.apiTokens.list.handler(async ({ context }) => {
      const { user } = context.event.context;
      return (await context.db.apiTokens.listUserTokens(user.id)).map(toApiToken);
    }),

    create: base.apiTokens.create.handler(async ({ input, context }) => {
      const { db } = context;
      const { user } = context.event.context;
      await requireWorkspace(db, input.workspace);

      const capabilities = [...new Set(input.capabilities)];
      const catalogs = [...new Set(input.catalogs)];
      const problem =
        capabilityProblem(capabilities) ??
        (catalogs.length > 0 ? scopeProblem(capabilities) : null);
      if (problem !== null) throw badRequest(problem);
      for (const code of catalogs) {
        if (!(await db.catalogs.getCatalog(input.workspace, code))) {
          throw badRequest(`Catalog '${code}' not found`);
        }
      }

      const expiresAt = input.expires_at === null ? null : new Date(input.expires_at);
      const now = new Date();
      if (expiresAt !== null && expiresAt <= now) throw badRequest('Expiry must be in the future');

      // A token never gets more than its owner has, so the owner must hold all of it now
      const requested: Grant = {
        capabilities,
        ...(catalogs.length > 0 ? { scope: { catalogs } } : {})
      };
      const owned = toAccess(user, await db.workspaces.listUserGrants(user.id, input.workspace));
      const excess = beyondOwner(requested, narrowToOwner(requested, owned));
      if (excess.length > 0) {
        throw new ORPCError('FORBIDDEN', {
          message: `You do not have access to give a token: ${excess.join(', ')}`
        });
      }

      const secret = generateApiToken();
      const token: ApiTokenDb = {
        id: randomUUID(),
        user_id: user.id,
        workspace_id: input.workspace,
        name: input.name,
        token_hash: secret.hash,
        prefix: secret.prefix,
        capabilities,
        catalogs,
        created_at: now,
        expires_at: expiresAt,
        last_used_at: null,
        last_used_ip: null,
        revoked_at: null
      };
      await db.apiTokens.createToken(token);
      await recordSecurityEvent(db, {
        type: 'api_token_created',
        username: user.username,
        user_id: user.id,
        client_ip: context.resolveClientIp(
          context.event.req.ip,
          context.event.req.headers.get('x-forwarded-for')
        )
      });
      return { ...toApiToken(token), token: secret.secret };
    }),

    revoke: base.apiTokens.revoke.handler(async ({ input, context }) => {
      const { db } = context;
      const { user } = context.event.context;
      // Someone else's token is reported as missing, so ids cannot be probed
      const token = found(await db.apiTokens.getToken(input.id), 'Token not found');
      if (token.user_id !== user.id)
        throw new ORPCError('NOT_FOUND', { message: 'Token not found' });
      if (await db.apiTokens.revokeToken(token.id, new Date())) {
        await recordSecurityEvent(db, {
          type: 'api_token_revoked',
          username: user.username,
          user_id: user.id,
          client_ip: context.resolveClientIp(
            context.event.req.ip,
            context.event.req.headers.get('x-forwarded-for')
          )
        });
      }
      return { ok: true };
    })
  }
});

export const createApiTokensHandler = (deps: AppDependencies) => {
  const resolveClientIp = createClientIpResolver(deps.config.trustedProxies);
  return createOrpcHandler(router, event => ({
    ...deps,
    event: event as AuthenticatedEvent,
    resolveClientIp
  }));
};
