import type { TokenPair } from '@hyllahq/api-types/authContract';
import { authProtectedContract } from '@hyllahq/api-types/authContract';
import { publicContract } from '@hyllahq/api-types/contract';
import { implement, ORPCError } from '@orpc/server';
import { getCookie, type H3Event } from 'h3';
import type { AppDependencies } from '../../app';
import { isDevUserSwitcherEnabled } from '../../config';
import type { AuthenticatedEvent } from '../../middleware/auth';
import { createClientIpResolver, ipThrottleKey } from '../../utils/clientIp';
import { clearAuthCookies, REFRESH_TOKEN_COOKIE, setAuthCookies } from '../../utils/cookies';
import { enforceAccess } from '../../utils/access';
import { createOrpcHandler } from '../../utils/orpcHandler';
import { releaseAttempt, reserveAttempt } from './loginProtection';
import { issueTokenPair, revokeRefreshToken, rotateRefreshToken } from './refreshSessions';
import { recordSecurityEvent } from './securityEvents';

type PublicContext = AppDependencies & {
  event: H3Event;
  resolveClientIp: ReturnType<typeof createClientIpResolver>;
};

const publicRouter = implement(publicContract).$context<PublicContext>();

const writeCookies = (
  { event, config, tokenService }: Pick<PublicContext, 'event' | 'config' | 'tokenService'>,
  tokens: TokenPair
) => {
  setAuthCookies(
    event,
    config.isProduction,
    { token: tokens.access_token, maxAge: tokens.expires_in },
    {
      token: tokens.refresh_token,
      maxAge: tokenService.expirySeconds('refresh')
    }
  );
};

const clientIpOf = ({ event, resolveClientIp }: PublicContext) =>
  resolveClientIp(event.req.ip, event.req.headers.get('x-forwarded-for'));

const invalidRefreshToken = () =>
  new ORPCError('UNAUTHORIZED', {
    message: 'Invalid or expired refresh token'
  });

const publicAuthRouter = publicRouter.router({
  health: publicRouter.health.handler(() => ({ status: 'ok' as const })),
  auth: {
    config: publicRouter.auth.config.handler(({ context }) => context.authProvider.describe()),

    login: publicRouter.auth.login.handler(async ({ input, context }) => {
      const { db, authProvider } = context;
      const clientIp = clientIpOf(context);
      const account = await authProvider.accountKey(input.username);

      const attempt = await reserveAttempt(db, account.key, ipThrottleKey(clientIp));
      if (attempt.status === 'blocked') {
        // Error responses only get the headers set here
        context.event.res.errHeaders.set('Retry-After', String(attempt.retryAfterSeconds));
        throw new ORPCError('TOO_MANY_REQUESTS', {
          message: 'Too many failed login attempts. Try again later.'
        });
      }

      const result = await authProvider.authenticate(input);
      const securityEvent = {
        username: input.username,
        user_id: account.userId,
        client_ip: clientIp
      };

      if (result.status !== 'invalid') await releaseAttempt(db, attempt.reservation);
      if (result.status !== 'ok') {
        await recordSecurityEvent(db, {
          ...securityEvent,
          type: 'login_failed'
        });
        if (result.status === 'invalid' && attempt.reservation.some(counter => counter.locked)) {
          await recordSecurityEvent(db, {
            ...securityEvent,
            type: 'login_locked'
          });
        }
      }
      if (result.status === 'invalid') {
        throw new ORPCError('UNAUTHORIZED', {
          message: 'Invalid username or password'
        });
      }
      if (result.status === 'inactive') {
        throw new ORPCError('FORBIDDEN', {
          message: 'User account is inactive'
        });
      }

      await context.db.auth.updateUserLastLogin(result.user.id, new Date());
      const tokens = await issueTokenPair(db, context.tokenService, result.user.id, 'login');
      await recordSecurityEvent(db, {
        ...securityEvent,
        type: 'login_succeeded'
      });
      writeCookies(context, tokens);
      return tokens;
    }),

    refresh: publicRouter.auth.refresh.handler(async ({ input, context }) => {
      const token = getCookie(context.event, REFRESH_TOKEN_COOKIE) ?? input?.refresh_token;
      const claims = token ? context.tokenService.verify(token) : null;
      if (!token || claims?.type !== 'refresh') throw invalidRefreshToken();

      const user = await context.db.auth.getUser(claims.sub);
      if (!user?.is_active) throw invalidRefreshToken();

      const rotation = await rotateRefreshToken(
        context.db,
        context.tokenService,
        token,
        user.id,
        isDevUserSwitcherEnabled(context.config)
      );
      if (rotation.status === 'reused') {
        await recordSecurityEvent(context.db, {
          type: 'refresh_token_reused',
          username: user.username,
          user_id: user.id,
          client_ip: clientIpOf(context)
        });
      }
      if (rotation.status !== 'rotated') throw invalidRefreshToken();

      writeCookies(context, rotation.tokens);
      return rotation.tokens;
    }),

    logout: publicRouter.auth.logout.handler(async ({ input, context }) => {
      const token = getCookie(context.event, REFRESH_TOKEN_COOKIE) ?? input?.refresh_token;
      if (token) await revokeRefreshToken(context.db, token);
      clearAuthCookies(context.event, context.config.isProduction);
      return { ok: true };
    })
  }
});

type ProtectedContext = AppDependencies & { event: AuthenticatedEvent };

const protectedRouter = implement(authProtectedContract)
  .$context<ProtectedContext>()
  .use(enforceAccess);

const protectedAuthRouter = protectedRouter.router({
  session: {
    me: protectedRouter.session.me.handler(({ context }) => {
      const { user } = context.event.context;
      const local = context.config.authMode === 'local';
      return {
        id: user.id,
        username: user.username,
        email: user.email,
        display_name: user.display_name,
        auth_provider: user.auth_provider,
        is_admin: user.is_admin,
        can_change_password: local && user.auth_provider === 'local',
        can_manage_users: local && user.is_admin
      };
    }),

    changePassword: protectedRouter.session.changePassword.handler(async ({ input, context }) => {
      const { db, passwordHasher, tokenService } = context;
      const { user, principal } = context.event.context;
      if (context.config.authMode !== 'local' || user.auth_provider !== 'local') {
        throw new ORPCError('FORBIDDEN', {
          message: 'The password is managed elsewhere'
        });
      }

      const matches =
        !!user.password_hash &&
        (await passwordHasher.verify(user.password_hash, input.current_password));
      if (!matches)
        throw new ORPCError('BAD_REQUEST', {
          message: 'Current password is incorrect'
        });

      const now = new Date();
      await db.auth.updateUser(
        user.id,
        { password_hash: await passwordHasher.hash(input.new_password) },
        now
      );
      // Every login ends, including this one; the caller continues on a fresh session
      await db.auth.revokeUserRefreshSessions(user.id, now);
      const origin = principal?.kind === 'session' ? principal.origin : 'login';
      const tokens = await issueTokenPair(db, tokenService, user.id, origin);
      await recordSecurityEvent(db, {
        type: 'password_changed',
        username: user.username,
        user_id: user.id,
        client_ip: null
      });
      writeCookies(context, tokens);
      return tokens;
    })
  }
});

export const createPublicHandler = (deps: AppDependencies) => {
  const resolveClientIp = createClientIpResolver(deps.config.trustedProxies);
  return createOrpcHandler(publicAuthRouter, event => ({
    ...deps,
    event,
    resolveClientIp
  }));
};

export const createProtectedAuthHandler = (deps: AppDependencies) =>
  createOrpcHandler(protectedAuthRouter, event => ({
    ...deps,
    event: event as AuthenticatedEvent
  }));
