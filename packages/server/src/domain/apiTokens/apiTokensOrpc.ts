import { apiTokensContract } from '@hyllahq/api-types/apiTokensContract';
import { implement, ORPCError } from '@orpc/server';
import type { AppDependencies } from '../../app';
import type { AuthenticatedEvent } from '../../middleware/auth';
import { enforceAccess } from '../../utils/access';
import { createClientIpResolver } from '../../utils/clientIp';
import { createOrpcHandler } from '../../utils/orpcHandler';
import { found, requireWorkspace } from '../../utils/orpcHelpers';
import { recordSecurityEvent } from '../auth/securityEvents';
import { issueApiToken, toApiToken } from './issueApiToken';

type Context = AppDependencies & {
  event: AuthenticatedEvent;
  resolveClientIp: ReturnType<typeof createClientIpResolver>;
};

const base = implement(apiTokensContract).$context<Context>().use(enforceAccess);

const router = base.router({
  apiTokens: {
    list: base.apiTokens.list.handler(async ({ context }) => {
      const { user } = context.event.context;
      return (await context.db.apiTokens.listUserTokens(user.id)).map(toApiToken);
    }),

    create: base.apiTokens.create.handler(async ({ input, context }) => {
      const { db } = context;
      const { user } = context.event.context;
      const { workspace, ...request } = input;
      await requireWorkspace(db, workspace);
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
