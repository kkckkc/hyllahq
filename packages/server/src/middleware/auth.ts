import type { Access, Grant } from '@hyllahq/api-types/permissions';
import { defineHandler, getCookie, type H3Event, HTTPError } from 'h3';
import type { TokenService } from '../auth/tokenService';
import type { DatabaseAdapter } from '../db/database';
import { hashApiToken, isApiToken } from '../domain/apiTokens/apiTokens';
import { USE_RECORD_INTERVAL_MS } from '../domain/apiTokens/db/apiTokensDatabase';
import type { SessionOrigin, UserDbResult } from '../domain/auth/db/authDatabase';
import { isActiveDevSwitcherSession } from '../domain/auth/refreshSessions';
import { recordSecurityEvent } from '../domain/auth/securityEvents';
import { capabilitiesOf, scopeOf } from '../domain/workspace/access';
import type { createClientIpResolver } from '../utils/clientIp';
import { ACCESS_TOKEN_COOKIE } from '../utils/cookies';

/** Who is calling: a person with a session, or a system with an API token that acts as its owner. */
export type Principal =
  | { kind: 'session'; origin: SessionOrigin }
  | { kind: 'token'; tokenId: string; workspaceId: string; grant: Grant };

export type AuthenticatedEvent = H3Event & {
  context: {
    user: UserDbResult;
    /** Absent means a session */
    principal?: Principal;
    /** What the caller may do in the workspace of the request path, if it has one */
    access?: Access;
  };
};

/** The caller is a system using an API token, which may not do what only a person may. */
export const isTokenCall = (event: AuthenticatedEvent) => event.context.principal?.kind === 'token';

/** The `source` the audit log records for changes made by this caller. */
export const auditSourceOf = (event: AuthenticatedEvent) =>
  isTokenCall(event) ? 'api-token' : 'ui';

/** The API token of this call, or null for a session. */
export const tokenIdOf = (event: AuthenticatedEvent) => {
  const principal = event.context.principal;
  return principal?.kind === 'token' ? principal.tokenId : null;
};

/** Who makes the changes of this call, as the audit log and value provenance record it. */
export const auditContextOf = (event: AuthenticatedEvent, workspaceId: string) => ({
  workspaceId,
  actor: event.context.user.id,
  token: tokenIdOf(event),
  source: auditSourceOf(event)
});

const extractToken = (event: H3Event) => {
  const header = event.req.headers.get('authorization');
  if (header?.startsWith('Bearer ')) return header.substring(7);
  return getCookie(event, ACCESS_TOKEN_COOKIE);
};

/** The writes a token that only proposes changes may call; reads are always let through. */
const PROPOSING_WRITES: readonly [method: string, path: RegExp][] = [
  ['POST', /^\/api\/workspaces\/[^/]+\/mcp$/],
  ['POST', /^\/api\/workspaces\/[^/]+\/records\/lookup$/],
  ['POST', /^\/api\/workspaces\/[^/]+\/entities\/[^/]+\/edit-preview$/],
  ['POST', /^\/api\/workspaces\/[^/]+\/change-requests$/],
  ['PATCH', /^\/api\/workspaces\/[^/]+\/change-requests\/[^/]+$/],
  ['POST', /^\/api\/workspaces\/[^/]+\/change-requests\/[^/]+\/(submit|withdraw|reopen)$/]
];

/** Checked here, before any handler, so that a route added later is refused until listed. */
const refuseDirectWrite = (event: H3Event) => {
  const { method } = event.req;
  if (method === 'GET' || method === 'HEAD') return;
  const { pathname } = event.url;
  if (PROPOSING_WRITES.some(([allowed, path]) => allowed === method && path.test(pathname))) return;
  throw new HTTPError({
    status: 403,
    message: 'This token can only propose changes, which are then approved by a person'
  });
};

const unauthorized = (message: string) => new HTTPError({ status: 401, message });

export const createAuthMiddleware = (
  db: DatabaseAdapter,
  tokenService: TokenService,
  resolveClientIp: ReturnType<typeof createClientIpResolver>,
  devUserSwitcherEnabled: boolean
) => {
  const authenticateApiToken = async (event: H3Event, secret: string) => {
    const clientIp = resolveClientIp(event.req.ip, event.req.headers.get('x-forwarded-for'));
    const token = await db.apiTokens.getTokenByHash(hashApiToken(secret));
    if (!token) throw unauthorized('Invalid API token');

    const user = await db.auth.getUser(token.user_id);
    const now = new Date();
    const problem =
      token.revoked_at !== null
        ? 'revoked'
        : token.expires_at !== null && token.expires_at <= now
          ? 'expired'
          : !user?.is_active
            ? 'owner inactive'
            : null;
    if (problem !== null || !user) {
      await recordSecurityEvent(db, {
        workspaceId: token.workspace_id,
        type: 'api_token_rejected',
        username: user?.username ?? token.user_id,
        user_id: token.user_id,
        client_ip: clientIp
      });
      throw unauthorized('Invalid or expired API token');
    }

    // Checked whenever the address differs from the recorded one, which is not written every time
    if (
      clientIp !== null &&
      clientIp !== token.last_used_ip &&
      (await db.apiTokens.addTokenIp(token.id, clientIp, now)) === 'new'
    ) {
      await recordSecurityEvent(db, {
        workspaceId: token.workspace_id,
        type: 'api_token_new_location',
        tokenName: token.name,
        target_token_id: token.id,
        username: user.username,
        user_id: user.id,
        client_ip: clientIp
      });
    }

    if (
      token.last_used_at === null ||
      now.getTime() - token.last_used_at.getTime() >= USE_RECORD_INTERVAL_MS
    ) {
      await db.apiTokens.recordUse(token.id, now, clientIp);
    }

    event.context['user'] = user;
    event.context['principal'] = {
      kind: 'token',
      tokenId: token.id,
      workspaceId: token.workspace_id,
      grant: {
        capabilities: capabilitiesOf(token.capabilities),
        ...scopeOf(token)
      }
    } satisfies Principal;
    if (token.propose_only) refuseDirectWrite(event);
  };

  return defineHandler(async event => {
    const token = extractToken(event);
    if (!token) throw unauthorized('Missing access token');

    if (isApiToken(token)) return authenticateApiToken(event, token);

    const claims = tokenService.verify(token);
    if (claims?.type !== 'access') throw unauthorized('Invalid or expired token');

    const { devSwitcherFamilyId } = claims;
    if (
      devSwitcherFamilyId !== undefined &&
      (!devUserSwitcherEnabled ||
        !(await isActiveDevSwitcherSession(db, claims.sub, devSwitcherFamilyId)))
    ) {
      throw unauthorized('Invalid or expired token');
    }

    const user = await db.auth.getUser(claims.sub);
    if (!user?.is_active) throw unauthorized('User not found or inactive');

    event.context['user'] = user;
    event.context['principal'] = {
      kind: 'session',
      origin: devSwitcherFamilyId === undefined ? 'login' : 'dev-switcher'
    } satisfies Principal;
  });
};
