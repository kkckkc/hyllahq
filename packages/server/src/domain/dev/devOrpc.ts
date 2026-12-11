import { devContract } from '@hyllahq/api-types/devContract';
import { implement, ORPCError } from '@orpc/server';
import type { H3Event } from 'h3';
import type { AppDependencies } from '../../app';
import { setAuthCookies } from '../../utils/cookies';
import { createOrpcHandler } from '../../utils/orpcHandler';
import { issueTokenPair } from '../auth/refreshSessions';

type DevContext = AppDependencies & { event: H3Event };

const router = implement(devContract).$context<DevContext>();

const requireUserSwitcher = ({ config }: DevContext) => {
  if (!config.dev.userSwitcherEnabled) {
    throw new ORPCError('FORBIDDEN', {
      message: 'The dev user switcher is disabled'
    });
  }
};

const devRouter = router.router({
  dev: {
    config: router.dev.config.handler(({ context }) => ({
      userSwitcherEnabled: context.config.dev.userSwitcherEnabled
    })),

    listUsers: router.dev.listUsers.handler(async ({ context }) => {
      requireUserSwitcher(context);
      const users = await context.db.auth.listUsers();
      // Service accounts cannot sign in, not even here
      return users
        .filter(user => user.kind === 'person')
        .map(user => ({
          id: user.id,
          username: user.username,
          display_name: user.display_name,
          email: user.email,
          is_admin: user.is_admin,
          is_active: user.is_active
        }));
    }),

    switchUser: router.dev.switchUser.handler(async ({ input, context }) => {
      requireUserSwitcher(context);
      const { db, config, tokenService, event } = context;

      const user = await db.auth.getUser(input.userId);
      if (user?.kind !== 'person') throw new ORPCError('NOT_FOUND', { message: 'User not found' });
      if (!user.is_active)
        throw new ORPCError('FORBIDDEN', {
          message: 'User account is inactive'
        });

      const tokens = await issueTokenPair(db, tokenService, user.id);
      setAuthCookies(
        event,
        config.isProduction,
        { token: tokens.access_token, maxAge: tokens.expires_in },
        {
          token: tokens.refresh_token,
          maxAge: tokenService.expirySeconds('refresh')
        }
      );
      return { ok: true };
    })
  }
});

export const createDevHandler = (deps: AppDependencies) =>
  createOrpcHandler(devRouter, event => ({ ...deps, event }));
