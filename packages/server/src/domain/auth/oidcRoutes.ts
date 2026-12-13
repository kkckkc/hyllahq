import { createHmac } from 'node:crypto';
import { safeRedirect } from '@hyllahq/api-types/safeRedirect';
import { defineHandler, getCookie, type H3Event, redirect } from 'h3';
import jwt from 'jsonwebtoken';
import type { AppDependencies } from '../../app';
import type { LoginFlow, RedirectAuthProvider } from '../../auth/authProvider';
import { createClientIpResolver } from '../../utils/clientIp';
import { OIDC_FLOW_COOKIE, setAuthCookies, setOidcFlowCookie } from '../../utils/cookies';
import { createLogger } from '../../utils/logger';
import { issueTokenPair } from './refreshSessions';
import { recordSecurityEvent } from './securityEvents';

const logger = createLogger('oidc');

export const OIDC_LOGIN_PATH = '/api/auth/oidc/login';
export const OIDC_CALLBACK_PATH = '/api/auth/oidc/callback';

/** How long someone has to sign in at the identity provider. */
const FLOW_SECONDS = 600;

type PendingLogin = LoginFlow & { redirect: string };

type LoginError = 'failed' | 'inactive' | 'account_exists';

const toLoginPage = (error: LoginError, target = '/') => {
  const query = new URLSearchParams({ error, ...(target === '/' ? {} : { redirect: target }) });
  return redirect(`/login?${query}`, 302);
};

/** The two browser navigations of a sign-in at an identity provider. */
export const createOidcHandler = (deps: AppDependencies) => {
  const { config, db, authProvider, tokenService } = deps;
  const resolveClientIp = createClientIpResolver(config.trustedProxies);
  // A key of its own, so that the cookie can never pass for a session token
  const flowKey = createHmac('sha256', config.jwt.secret).update('oidc-flow').digest();

  const readFlow = (event: H3Event) => {
    const cookie = getCookie(event, OIDC_FLOW_COOKIE);
    if (!cookie) return null;
    try {
      return jwt.verify(cookie, flowKey, { algorithms: ['HS256'] }) as PendingLogin;
    } catch {
      return null;
    }
  };

  const start = async (event: H3Event, provider: RedirectAuthProvider) => {
    const target = safeRedirect(event.url.searchParams.get('redirect') ?? undefined);
    try {
      const { url, flow } = await provider.startLogin();
      const pending: PendingLogin = { ...flow, redirect: target };
      const cookie = jwt.sign(pending, flowKey, { algorithm: 'HS256', expiresIn: FLOW_SECONDS });
      setOidcFlowCookie(event, config.isProduction, cookie, FLOW_SECONDS);
      return redirect(url, 302);
    } catch (error) {
      logger.error('Could not start the sign-in', error);
      return toLoginPage('failed', target);
    }
  };

  const finish = async (event: H3Event, provider: RedirectAuthProvider) => {
    const pending = readFlow(event);
    // One sign-in per cookie
    setOidcFlowCookie(event, config.isProduction, '', 0);
    if (!pending) return toLoginPage('failed');

    const clientIp = resolveClientIp(event.req.ip, event.req.headers.get('x-forwarded-for'));
    const failed = async (error: LoginError, username: string) => {
      await recordSecurityEvent(db, {
        type: 'login_failed',
        username,
        user_id: null,
        client_ip: clientIp
      });
      return toLoginPage(error, pending.redirect);
    };

    let result: Awaited<ReturnType<RedirectAuthProvider['completeLogin']>>;
    try {
      result = await provider.completeLogin(event.url.searchParams, pending);
    } catch (error) {
      logger.error('Sign-in failed', error);
      return failed('failed', 'oidc');
    }
    if (result.status !== 'ok') return failed(result.status, result.username);

    const { user } = result;
    await db.auth.updateUserLastLogin(user.id, new Date());
    const tokens = await issueTokenPair(db, tokenService, user.id, 'login');
    await recordSecurityEvent(db, {
      type: 'login_succeeded',
      username: user.username,
      user_id: user.id,
      client_ip: clientIp
    });
    setAuthCookies(
      event,
      config.isProduction,
      { token: tokens.access_token, maxAge: tokens.expires_in },
      { token: tokens.refresh_token, maxAge: tokenService.expirySeconds('refresh') }
    );
    return redirect(pending.redirect, 302);
  };

  return defineHandler(event => {
    if (authProvider.kind !== 'redirect' || event.req.method !== 'GET') return undefined;
    if (event.url.pathname === OIDC_LOGIN_PATH) return start(event, authProvider);
    if (event.url.pathname === OIDC_CALLBACK_PATH) return finish(event, authProvider);
    return undefined;
  });
};
