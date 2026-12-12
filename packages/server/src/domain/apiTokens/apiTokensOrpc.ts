import { apiTokensContract } from '@hyllahq/api-types/apiTokensContract';
import { authorize } from '@hyllahq/api-types/permissions';
import { implement, ORPCError, os } from '@orpc/server';
import type { AppDependencies } from '../../app';
import type { AuthenticatedEvent } from '../../middleware/auth';
import { enforceAccess } from '../../utils/access';
import { createClientIpResolver } from '../../utils/clientIp';
import { createOrpcHandler } from '../../utils/orpcHandler';
import { found, requireWorkspace } from '../../utils/orpcHelpers';
import { recordSecurityEvent } from '../auth/securityEvents';
import { toAccess } from '../workspace/access';
import { issueApiToken, toApiToken } from './issueApiToken';

type Context = AppDependencies & {
  event: AuthenticatedEvent;
  resolveClientIp: ReturnType<typeof createClientIpResolver>;
};

const base = implement(apiTokensContract).$context<Context>().use(enforceAccess);

const requirePersonalTokenWorkspace = os
  .$context<Context>()
  .middleware(async ({ context, next }, input) => {
    // Let the contract report malformed workspace fields. For a workspace ID, check access
    // before validating the rest of the input.
    if (typeof input !== 'object' || input === null || !('workspace' in input)) return next();
    const { workspace } = input;
    if (typeof workspace !== 'string') return next();

    const { db, event } = context;
    const { user } = event.context;
    const grants = user.is_admin ? [] : await db.workspaces.listUserGrants(user.id, workspace);
    if (!authorize(toAccess(user, grants), 'workspace.view')) {
      throw new ORPCError('NOT_FOUND', { message: 'Workspace not found' });
    }
    await requireWorkspace(db, workspace);
    return next();
  });

// oRPC runs middleware attached to the contract router before input validation.
const createPersonalToken = base.apiTokens.use(requirePersonalTokenWorkspace).create;

const router = base.router({
  apiTokens: {
    list: base.apiTokens.list.handler(async ({ context }) => {
      const { user } = context.event.context;
      return (await context.db.apiTokens.listUserTokens(user.id)).map(toApiToken);
    }),

    create: createPersonalToken.handler(async ({ input, context }) => {
      const { db } = context;
      const { user } = context.event.context;
      const { workspace, ...request } = input;
      const { token, secret } = await issueApiToken(db, {
        owner: user,
        workspace,
        request,
        createdBy: user.id
      });
      await recordSecurityEvent(db, {
        type: 'api_token_created',
        username: user.username,
        user_id: user.id,
        client_ip: context.resolveClientIp(
          context.event.req.ip,
          context.event.req.headers.get('x-forwarded-for')
        )
      });
      return { ...toApiToken(token), token: secret };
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
