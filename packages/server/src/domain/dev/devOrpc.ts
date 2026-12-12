import { timingSafeEqual } from 'node:crypto';
import { devContract, DEV_USER_SWITCHER_KEY_HEADER } from '@hyllahq/api-types/devContract';
import { implement, ORPCError } from '@orpc/server';
import type { H3Event } from 'h3';
import type { AppDependencies } from '../../app';
import { isDevUserSwitcherEnabled } from '../../config';
import { createLoopbackAccessCheck } from '../../utils/clientIp';
import { setAuthCookies } from '../../utils/cookies';
import { createOrpcHandler } from '../../utils/orpcHandler';
import { issueTokenPair } from '../auth/refreshSessions';

type DevContext = AppDependencies & { event: H3Event; hasLocalAccess: (event: H3Event) => boolean };

const router = implement(devContract).$context<DevContext>();
const routes = router.use(({ context, next }) => {
  context.event.res.headers.set('cache-control', 'no-store');
  return next();
});

const matchesKey = (expected: string | undefined, supplied: string | null) => {
  if (!expected || !supplied) return false;
  const expectedBytes = Buffer.from(expected);
  const suppliedBytes = Buffer.from(supplied);
  return (
    expectedBytes.length === suppliedBytes.length && timingSafeEqual(expectedBytes, suppliedBytes)
  );
};

const requireUserSwitcher = router.middleware(({ context, next }) => {
  const { config, event, hasLocalAccess } = context;
  if (
    !hasLocalAccess(event) ||
    !matchesKey(config.dev.userSwitcherKey, event.req.headers.get(DEV_USER_SWITCHER_KEY_HEADER))
  ) {
    throw new ORPCError('FORBIDDEN', {
      message: 'The dev user switcher requires local access and a valid developer key'
    });
  }
  return next();
});

const devRouter = routes.router({
  dev: {
    config: routes.dev.config.handler(({ context }) => ({
      userSwitcherEnabled: context.hasLocalAccess(context.event)
    })),

    listUsers: routes.dev.listUsers.use(requireUserSwitcher).handler(async ({ context }) => {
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

    switchUser: routes.dev.switchUser
      .use(requireUserSwitcher)
      .handler(async ({ input, context }) => {
        const { db, config, tokenService, event } = context;

        const user = await db.auth.getUser(input.body.userId);
        if (user?.kind !== 'person')
          throw new ORPCError('NOT_FOUND', { message: 'User not found' });
        if (!user.is_active)
          throw new ORPCError('FORBIDDEN', {
            message: 'User account is inactive'
          });

        const tokens = await issueTokenPair(db, tokenService, user.id, 'dev-switcher');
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

export const createDevHandler = (deps: AppDependencies) => {
  const enabled = isDevUserSwitcherEnabled(deps.config);
  const permitsLoopback = createLoopbackAccessCheck(deps.config.dev.userSwitcherTrustedProxies);
  const hasLocalAccess = (event: H3Event) =>
    enabled && permitsLoopback(event.req.ip, event.req.headers);
  return createOrpcHandler(devRouter, event => ({ ...deps, event, hasLocalAccess }));
};
