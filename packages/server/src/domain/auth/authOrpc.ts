import type { TokenPair } from '@hyllahq/api-types/authContract';
import { authProtectedContract } from '@hyllahq/api-types/authContract';
import { formatLocaleSchema, uiLanguageSchema } from '@hyllahq/api-types/preferences';
import { publicContract } from '@hyllahq/api-types/contract';
import { implement, ORPCError } from '@orpc/server';
import { getCookie, type H3Event } from 'h3';
import type { AppDependencies } from '../../app';
import { isDevUserSwitcherEnabled, isEmailAvailable } from '../../config';
import type { DatabaseAdapter } from '../../db/database';
import type { AuthenticatedEvent } from '../../middleware/auth';
import { createClientIpResolver, ipThrottleKey } from '../../utils/clientIp';
import { clearAuthCookies, REFRESH_TOKEN_COOKIE, setAuthCookies } from '../../utils/cookies';
import { enforceAccess } from '../../utils/access';
import { createOrpcHandler } from '../../utils/orpcHandler';
import type { UserDbResult } from './db/authDatabase';
import { acceptInviteAsNewUser, acceptInviteAsUser, declineInvite, openInvite } from './invites';
import { releaseAttempt, reserveAttempt } from './loginProtection';
import { requireAcceptablePassword } from './passwordChecks';
import { completePasswordReset, openPasswordReset, requestPasswordReset } from './passwordReset';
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

/** Signs in the person whose emailed link proved who they are. */
const signIn = async (context: PublicContext, user: UserDbResult) => {
  await context.db.auth.updateUserLastLogin(user.id, new Date());
  const tokens = await issueTokenPair(context.db, context.tokenService, user.id, 'login');
  await recordSecurityEvent(context.db, {
    type: 'login_succeeded',
    username: user.username,
    user_id: user.id,
    client_ip: clientIpOf(context)
  });
  writeCookies(context, tokens);
  return tokens;
};

const requireEmail = ({ config }: PublicContext) => {
  if (!isEmailAvailable(config)) {
    throw new ORPCError('FORBIDDEN', { message: 'Email is not set up on this server' });
  }
};

/** Invite and reset links are for accounts this application owns. */
const requireLocalAccounts = ({ config }: PublicContext) => {
  if (config.authMode !== 'local') {
    throw new ORPCError('FORBIDDEN', { message: 'Users are managed by the identity provider' });
  }
};

const invitationsRouter = publicRouter.invitations.router({
  lookup: publicRouter.invitations.lookup.handler(async ({ input, context }) => {
    requireLocalAccounts(context);
    const { db } = context;
    const found = await openInvite(db, input.token);
    if (found.status !== 'valid') return { status: found.status };
    const { invite, inviter } = found;
    const workspace = await db.workspaces.getWorkspace(invite.workspace_id);
    const roles = await db.workspaces.listRoles(invite.workspace_id);
    const labelOf = (id: string) => roles.find(role => role.id === id)?.label ?? id;
    return {
      status: 'valid' as const,
      email: invite.email,
      workspace_name: workspace?.name ?? invite.workspace_id,
      invited_by: inviter.display_name,
      invited_at: invite.created_at.toISOString(),
      expires_at: invite.expires_at.toISOString(),
      roles: [
        ...invite.roles.map(id => ({ label: labelOf(id), limited: false })),
        ...invite.scoped_roles.map(grant => ({ label: labelOf(grant.role), limited: true }))
      ],
      has_account: (await db.auth.getUserByEmail(invite.email)) !== null
    };
  }),

  accept: publicRouter.invitations.accept.handler(async ({ input, context }) => {
    requireLocalAccounts(context);
    const { user, workspaceId } = await acceptInviteAsNewUser(
      context.db,
      context.passwordHasher,
      input
    );
    return { ...(await signIn(context, user)), workspace_id: workspaceId };
  }),

  decline: publicRouter.invitations.decline.handler(async ({ input, context }) => {
    requireLocalAccounts(context);
    await declineInvite(context.db, input.token);
    return { ok: true };
  })
});

const passwordResetRouter = publicRouter.passwordReset.router({
  request: publicRouter.passwordReset.request.handler(async ({ input, context }) => {
    requireEmail(context);
    const result = await requestPasswordReset(
      context.db,
      input.email,
      ipThrottleKey(clientIpOf(context))
    );
    if (result.status === 'blocked') {
      context.event.res.errHeaders.set('Retry-After', String(result.retryAfterSeconds));
      throw new ORPCError('TOO_MANY_REQUESTS', {
        message: 'Too many reset requests. Try again later.'
      });
    }
    return { ok: true };
  }),

  lookup: publicRouter.passwordReset.lookup.handler(async ({ input, context }) => {
    requireLocalAccounts(context);
    const found = await openPasswordReset(context.db, input.token);
    return found?.user.email
      ? { status: 'valid' as const, email: found.user.email }
      : { status: 'unavailable' as const };
  }),

  complete: publicRouter.passwordReset.complete.handler(async ({ input, context }) => {
    requireLocalAccounts(context);
    const user = await completePasswordReset(
      context.db,
      context.passwordHasher,
      input,
      ipThrottleKey(clientIpOf(context))
    );
    return signIn(context, user);
  })
});

const publicAuthRouter = publicRouter.router({
  health: publicRouter.health.handler(() => ({ status: 'ok' as const })),
  auth: {
    config: publicRouter.auth.config.handler(({ context }) => ({
      ...context.authProvider.describe(),
      email_enabled: isEmailAvailable(context.config)
    })),

    login: publicRouter.auth.login.handler(async ({ input, context }) => {
      const { db, authProvider } = context;
      if (authProvider.kind !== 'password') {
        throw new ORPCError('FORBIDDEN', { message: 'Sign in with the identity provider' });
      }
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
  },
  invitations: invitationsRouter,
  passwordReset: passwordResetRouter
});

type ProtectedContext = AppDependencies & { event: AuthenticatedEvent };

const toCurrentUser = async (
  db: DatabaseAdapter,
  user: UserDbResult,
  authMode: AppDependencies['config']['authMode']
) => {
  const local = authMode === 'local';
  const supplierOnly =
    !user.is_admin &&
    (await db.suppliers.listSuppliersOfUser(user.id)).length > 0 &&
    (await db.workspaces.listUserGrants(user.id)).length === 0;
  return {
    id: user.id,
    username: user.username,
    email: user.email,
    display_name: user.display_name,
    auth_provider: user.auth_provider,
    is_admin: user.is_admin,
    can_change_password: local && user.auth_provider === 'local',
    can_manage_users: local && user.is_admin,
    supplier_only: supplierOnly,
    // Only supported values, in case one has been withdrawn since it was chosen
    ui_language: uiLanguageSchema.safeParse(user.ui_language).data ?? null,
    time_zone: user.time_zone,
    format_locale: formatLocaleSchema.safeParse(user.format_locale).data ?? null
  };
};

const protectedRouter = implement(authProtectedContract)
  .$context<ProtectedContext>()
  .use(enforceAccess);

const protectedAuthRouter = protectedRouter.router({
  session: {
    me: protectedRouter.session.me.handler(({ context }) =>
      toCurrentUser(context.db, context.event.context.user, context.config.authMode)
    ),

    updatePreferences: protectedRouter.session.updatePreferences.handler(
      async ({ input, context }) => {
        const user = await context.db.auth.updateUser(
          context.event.context.user.id,
          input,
          new Date()
        );
        if (!user) throw new ORPCError('NOT_FOUND', { message: 'User not found' });
        return toCurrentUser(context.db, user, context.config.authMode);
      }
    ),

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

      requireAcceptablePassword(input.new_password, user);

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
    }),

    acceptInvite: protectedRouter.session.acceptInvite.handler(async ({ input, context }) => {
      const result = await acceptInviteAsUser(context.db, context.event.context.user, input.token);
      return { workspace_id: result.workspaceId };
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
